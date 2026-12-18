import type { MonitorRecord, TimerCondition } from "./background-timer-protocol.contracts";

/**
 * One trial of experiment X5 (docs/ARCHITECTURE.md, "X5 experiment page"):
 * the operator's condition, the phases, the timer's ticks, the page's
 * visibility and lifecycle events, the connection's events, the
 * acknowledgements and the monitor's record. It owns no measurement and makes
 * no judgment: the run reports what happened, and the results module
 * summarizes it.
 *
 * All times are on one clock, the trial's `now` (performance.now in the
 * browser), except the monitor's record, which keeps the monitor's own clock.
 */

/** "connecting" exists only in the socket conditions; it and "warm-up" are excluded from every summary. */
export type TimerPhaseName = "connecting" | "warm-up" | "before" | "condition" | "after";

export type PageVisibility = "visible" | "hidden";

/** Page Lifecycle events. A frozen page runs no timer at all. */
export type LifecycleEventType = "freeze" | "resume";

/**
 * How a trial ended:
 * - "completed": its after phase elapsed;
 * - "stopped": the operator stopped it, or the page was closed;
 * - "failed": the monitor couldn't be reached.
 * A connection that drops during the trial doesn't end it: the drop is recorded as a result.
 */
export type TimerTrialEnd = "completed" | "stopped" | "failed";

export interface TimerPhaseSpan {
  readonly name: TimerPhaseName;
  readonly startMs: number;
  /** Null while the phase runs. */
  readonly endMs: number | null;
}

export interface Tick {
  /** 1 for the first tick of the trial. */
  readonly seq: number;
  readonly atMs: number;
}

export interface ConnectionClose {
  readonly atMs: number;
  readonly code: number;
  readonly wasClean: boolean;
  /** True when the trial itself had closed the connection. Its own close at the end is usually observed only after the record is taken. */
  readonly byTrial: boolean;
}

export interface ConnectionRecord {
  /** Null when the connection never opened. */
  readonly openedAtMs: number | null;
  readonly closes: readonly ConnectionClose[];
  readonly errorsAtMs: readonly number[];
  /** The largest `bufferedAmount` seen at a tick, in bytes. */
  readonly bufferedAmountMax: number;
}

/**
 * What became of the monitor's record:
 * - "received": it arrived after the measured span;
 * - "timed-out": it was requested and didn't arrive in time;
 * - "interrupted": the trial was stopped while waiting for it;
 * - "connection-closed": the connection closed while waiting for it;
 * - "not-requested": no socket, a trial that didn't complete, or a connection already closed.
 */
export type MonitorRecordStatus = "received" | "timed-out" | "interrupted" | "connection-closed" | "not-requested";

export interface TimerTrialRecord {
  readonly condition: TimerCondition;
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  readonly endedBy: TimerTrialEnd | null;
  readonly error: string | null;
  readonly phases: readonly TimerPhaseSpan[];
  readonly ticks: readonly Tick[];
  readonly initialVisibility: PageVisibility;
  readonly visibilityChanges: readonly { readonly atMs: number; readonly state: PageVisibility }[];
  readonly lifecycleEvents: readonly { readonly atMs: number; readonly type: LifecycleEventType }[];
  readonly operatorReturnMs: number | null;
  /** Null in the no-socket condition. */
  readonly connection: ConnectionRecord | null;
  /** Acknowledgements received, by tick sequence number (messages condition). */
  readonly acks: readonly Tick[];
  readonly monitor: { readonly status: MonitorRecordStatus; readonly record: MonitorRecord | null };
}

export class BackgroundTimerTrial {
  private readonly phases: TimerPhaseSpan[] = [];
  private readonly ticks: Tick[] = [];
  private readonly visibilityChanges: { atMs: number; state: PageVisibility }[] = [];
  private readonly lifecycleEvents: { atMs: number; type: LifecycleEventType }[] = [];
  private readonly acks: Tick[] = [];
  private lastVisibility: PageVisibility;
  private operatorReturnMs: number | null = null;
  private endedAtMs: number | null = null;
  private endedBy: TimerTrialEnd | null = null;
  private error: string | null = null;
  private connection: { openedAtMs: number | null; closes: ConnectionClose[]; errorsAtMs: number[]; bufferedAmountMax: number } | null;
  private monitor: TimerTrialRecord["monitor"] = { status: "not-requested", record: null };

  constructor(
    readonly condition: TimerCondition,
    private readonly startedAtMs: number,
    private readonly initialVisibility: PageVisibility,
  ) {
    this.lastVisibility = initialVisibility;
    this.connection = condition === "no-socket" ? null : { openedAtMs: null, closes: [], errorsAtMs: [], bufferedAmountMax: 0 };
  }

  get ended(): boolean {
    return this.endedAtMs !== null;
  }

  /** The current phase, or null before the first. */
  get phase(): TimerPhaseName | null {
    return this.phases.at(-1)?.name ?? null;
  }

  get tickCount(): number {
    return this.ticks.length;
  }

  beginPhase(name: TimerPhaseName, atMs: number): void {
    if (this.ended) return;
    this.closePhase(atMs);
    this.phases.push({ name, startMs: atMs, endMs: null });
  }

  /** Ignored after the trial's end: nothing is measured outside the trial. */
  addTick(tick: Tick): void {
    if (!this.ended) this.ticks.push(tick);
  }

  addAck(ack: Tick): void {
    if (!this.ended) this.acks.push(ack);
  }

  /** Recorded only when the state changes. */
  noteVisibility(state: PageVisibility, atMs: number): void {
    if (this.ended || state === this.lastVisibility) return;
    this.lastVisibility = state;
    this.visibilityChanges.push({ atMs, state });
  }

  noteLifecycle(type: LifecycleEventType, atMs: number): void {
    if (!this.ended) this.lifecycleEvents.push({ atMs, type });
  }

  noteOperatorReturn(atMs: number): void {
    if (!this.ended && this.operatorReturnMs === null) this.operatorReturnMs = atMs;
  }

  noteOpened(atMs: number): void {
    if (this.connection && this.connection.openedAtMs === null) this.connection.openedAtMs = atMs;
  }

  /** Recorded also after the trial's end: the trial's own close comes then. */
  noteClosed(close: ConnectionClose): void {
    this.connection?.closes.push(close);
  }

  noteSocketError(atMs: number): void {
    this.connection?.errorsAtMs.push(atMs);
  }

  noteBufferedAmount(bytes: number): void {
    if (this.connection && !this.ended) this.connection.bufferedAmountMax = Math.max(this.connection.bufferedAmountMax, bytes);
  }

  setMonitor(status: MonitorRecordStatus, record: MonitorRecord | null = null): void {
    this.monitor = { status, record };
  }

  end(atMs: number, by: TimerTrialEnd, error?: string): void {
    if (this.ended) return;
    this.closePhase(atMs);
    this.endedAtMs = atMs;
    this.endedBy = by;
    this.error = error ?? null;
  }

  get record(): TimerTrialRecord {
    return {
      condition: this.condition,
      startedAtMs: this.startedAtMs,
      endedAtMs: this.endedAtMs,
      endedBy: this.endedBy,
      error: this.error,
      phases: this.phases.map((p) => ({ ...p })),
      ticks: [...this.ticks],
      initialVisibility: this.initialVisibility,
      visibilityChanges: [...this.visibilityChanges],
      lifecycleEvents: [...this.lifecycleEvents],
      operatorReturnMs: this.operatorReturnMs,
      connection: this.connection ? { ...this.connection, closes: [...this.connection.closes], errorsAtMs: [...this.connection.errorsAtMs] } : null,
      acks: [...this.acks],
      monitor: this.monitor,
    };
  }

  private closePhase(atMs: number): void {
    const current = this.phases.at(-1);
    if (current && current.endMs === null) this.phases[this.phases.length - 1] = { ...current, endMs: atMs };
  }
}
