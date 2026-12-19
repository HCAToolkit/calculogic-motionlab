import type { TimerCondition } from "./background-timer-protocol.contracts";

/**
 * One trial of experiment X5 (docs/ARCHITECTURE.md, "X5 experiment page"):
 * the operator's condition, the phases, the timer's ticks, the page's
 * visibility and lifecycle events, the connection's events and the
 * acknowledgements. It owns no measurement and makes no judgment: the run
 * reports what happened, and the results module summarizes it. The monitor's
 * record isn't part of it: the report reads it from the monitor separately
 * and finds it by `trialId`.
 *
 * All times are on one clock, the trial's `now` (performance.now in the browser).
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
  /**
   * Messages condition only: whether this tick's message was handed to the
   * socket. False when the connection wasn't open at the tick, so a message
   * that couldn't be sent isn't counted as lost.
   */
  readonly sent?: boolean;
}

/** An acknowledgement received for a tick. */
export interface Ack {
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

export interface TimerTrialRecord {
  /** Sent to the monitor in the greeting, so the report can find this trial's connection record. */
  readonly trialId: string;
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
  readonly acks: readonly Ack[];
}

export class BackgroundTimerTrial {
  private readonly phases: TimerPhaseSpan[] = [];
  private readonly ticks: Tick[] = [];
  private readonly visibilityChanges: { atMs: number; state: PageVisibility }[] = [];
  private readonly lifecycleEvents: { atMs: number; type: LifecycleEventType }[] = [];
  private readonly acks: Ack[] = [];
  private lastVisibility: PageVisibility;
  private operatorReturnMs: number | null = null;
  private endedAtMs: number | null = null;
  private endedBy: TimerTrialEnd | null = null;
  private error: string | null = null;
  private connection: { openedAtMs: number | null; closes: ConnectionClose[]; errorsAtMs: number[]; bufferedAmountMax: number } | null;

  constructor(
    readonly trialId: string,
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

  addAck(ack: Ack): void {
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

  /** Recorded also after the trial's end, when the record is still being read. */
  noteClosed(close: ConnectionClose): void {
    this.connection?.closes.push(close);
  }

  noteSocketError(atMs: number): void {
    this.connection?.errorsAtMs.push(atMs);
  }

  noteBufferedAmount(bytes: number): void {
    if (this.connection && !this.ended) this.connection.bufferedAmountMax = Math.max(this.connection.bufferedAmountMax, bytes);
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
      trialId: this.trialId,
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
    };
  }

  private closePhase(atMs: number): void {
    const current = this.phases.at(-1);
    if (current && current.endMs === null) this.phases[this.phases.length - 1] = { ...current, endMs: atMs };
  }
}
