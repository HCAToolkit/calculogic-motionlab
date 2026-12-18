import {
  parseMonitorMessage,
  X5_MONITOR_PROTOCOL,
  x5MonitorUrl,
  type MonitorRecord,
  type PageMessage,
  type TimerCondition,
} from "./background-timer-protocol.contracts";
import {
  BackgroundTimerTrial,
  type LifecycleEventType,
  type PageVisibility,
  type TimerTrialEnd,
  type TimerTrialRecord,
} from "./background-timer-trial.logic";
import type { SessionTimer } from "./perception-benchmark.logic";

/**
 * One trial of experiment X5 from start to release (docs/ARCHITECTURE.md,
 * "X5 experiment page"). The run owns the trial: it opens the connection to
 * the monitor (socket conditions), runs the 250 ms tick chain, sequences the
 * phases and releases. Development-only; no camera, no VMC output.
 *
 * Release is immediate when the trial ends: the tick chain and phase timers
 * stop, and nothing is recorded after the end time. Only then, and only for a
 * completed trial, is the monitor's record requested, for a bounded time;
 * the connection is closed whatever happens.
 */

/** Durations. Protocol settings, not acceptance thresholds. */
export interface TimerTrialPlan {
  /** The requested delay of each tick. */
  readonly tickIntervalMs: number;
  /** From the first tick's scheduling; excluded from every phase. */
  readonly warmUpMs: number;
  readonly beforeMs: number;
  /** The hidden span the operator is asked to hold; the condition ends when they return. */
  readonly plannedHiddenMs: number;
  readonly afterMs: number;
  /** Socket conditions: how long the monitor has to accept the connection. */
  readonly connectTimeoutMs: number;
  /** How long the monitor has to send its record after the measured span. */
  readonly recordTimeoutMs: number;
}

export const X5_TRIAL_PLAN: TimerTrialPlan = {
  tickIntervalMs: 250,
  warmUpMs: 5_000,
  beforeMs: 30_000,
  plannedHiddenMs: 8 * 60_000,
  afterMs: 30_000,
  connectTimeoutMs: 5_000,
  recordTimeoutMs: 3_000,
};

export interface MonitorConnectionHandlers {
  onOpen(): void;
  onMessage(text: string): void;
  onClose(code: number, wasClean: boolean): void;
  onError(): void;
}

/** The part of a WebSocket a run uses. */
export interface MonitorConnection {
  readonly isOpen: boolean;
  readonly bufferedAmount: number;
  send(text: string): void;
  close(code: number, reason: string): void;
}

/** The browser services a run uses, injectable for tests. */
export interface BackgroundTimerMedia {
  timer: SessionTimer;
  visibility(): PageVisibility;
  connect(url: string, handlers: MonitorConnectionHandlers): MonitorConnection;
  /** The monitor's address; the default port unless a test says otherwise. */
  readonly monitorUrl?: string;
}

/** A browser WebSocket behind the run's interface. Text messages only. */
export function browserMonitorConnection(url: string, handlers: MonitorConnectionHandlers): MonitorConnection {
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => handlers.onOpen());
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") handlers.onMessage(event.data);
  });
  socket.addEventListener("close", (event) => handlers.onClose(event.code, event.wasClean));
  socket.addEventListener("error", () => handlers.onError());
  return {
    get isOpen() {
      return socket.readyState === WebSocket.OPEN;
    },
    get bufferedAmount() {
      return socket.bufferedAmount;
    },
    send: (text) => socket.send(text),
    close: (code, reason) => socket.close(code, reason),
  };
}

const TRIAL_CLOSE_CODE = 1000;

/** `atMs` is when the trial ended, not when the run resumed to record it. */
type Ending = { atMs: number; by: TimerTrialEnd; error?: string };

export class BackgroundTimerRun {
  readonly trial: BackgroundTimerTrial;
  private connection: MonitorConnection | null = null;
  private closingByTrial = false;
  private opened = false;
  private seq = 0;
  private tickHandle: unknown = null;
  private timers: unknown[] = [];
  private started = false;
  private finish: ((end: Ending) => void) | null = null;
  private pendingEnd: Ending | null = null;
  private recordWaiter: ((outcome: { status: "received"; record: MonitorRecord } | { status: "timed-out" | "interrupted" | "connection-closed" }) => void) | null = null;

  constructor(
    readonly condition: TimerCondition,
    private readonly media: BackgroundTimerMedia,
    readonly plan: TimerTrialPlan = X5_TRIAL_PLAN,
    private readonly onChange: () => void = () => undefined,
  ) {
    this.trial = new BackgroundTimerTrial(condition, media.timer.now(), media.visibility());
  }

  get monitorUrl(): string {
    return this.media.monitorUrl ?? x5MonitorUrl();
  }

  /** Whether the operator can report the return now: during the condition phase. */
  get awaitingReturn(): boolean {
    return !this.trial.ended && this.trial.phase === "condition";
  }

  /** True between the end of the measured span and the release of the connection. */
  get finalizing(): boolean {
    return this.trial.ended && this.recordWaiter !== null;
  }

  /**
   * Runs the trial and resolves with its record once the connection is
   * closed. Never rejects: an unreachable monitor ends the trial as "failed".
   */
  async run(): Promise<TimerTrialRecord> {
    if (this.started) throw new Error("A BackgroundTimerRun can only run once.");
    this.started = true;
    const ended = new Promise<Ending>((resolve) => {
      this.finish = resolve;
    });
    if (this.pendingEnd) this.finish?.(this.pendingEnd);
    else if (this.condition === "no-socket") this.startTimer();
    else this.connect();

    const end = await ended;
    this.trial.end(end.atMs, end.by, end.error);
    this.onChange();
    await this.collectMonitorRecord(end.by);
    this.closeConnection();
    this.onChange();
    return this.trial.record;
  }

  /** The operator pressed "I'm back". Ignored outside the condition phase. */
  operatorReturned(): void {
    if (!this.awaitingReturn) return;
    this.trial.noteOperatorReturn(this.now());
    this.enter("after");
  }

  noteVisibility(state: PageVisibility): void {
    this.trial.noteVisibility(state, this.now());
  }

  noteLifecycle(type: LifecycleEventType): void {
    this.trial.noteLifecycle(type, this.now());
  }

  /** Safe at any time. While the monitor's record is awaited, stops waiting and closes the connection at once. */
  stop(): void {
    if (this.recordWaiter) {
      this.recordWaiter({ status: "interrupted" });
      return;
    }
    this.end("stopped");
  }

  private connect(): void {
    this.trial.beginPhase("connecting", this.now());
    const url = this.monitorUrl;
    const unreachable = `Couldn't connect to the X5 monitor at ${url}. Is "npm run x5:monitor" running?`;
    this.after(this.plan.connectTimeoutMs, () => this.end("failed", unreachable));
    try {
      this.connection = this.media.connect(url, {
        onOpen: () => {
          if (this.pendingEnd) return;
          this.opened = true;
          this.trial.noteOpened(this.now());
          this.send({ type: "hello", protocol: X5_MONITOR_PROTOCOL, version: 1, condition: this.condition });
          this.clearTimers();
          this.startTimer();
        },
        onMessage: (text) => this.received(text),
        onClose: (code, wasClean) => {
          this.trial.noteClosed({ atMs: this.now(), code, wasClean, byTrial: this.closingByTrial });
          this.recordWaiter?.({ status: "connection-closed" });
          if (!this.opened) this.end("failed", unreachable);
          this.onChange();
        },
        onError: () => this.trial.noteSocketError(this.now()),
      });
    } catch (error) {
      this.end("failed", error instanceof Error ? error.message : String(error));
    }
  }

  private received(text: string): void {
    const message = parseMonitorMessage(text);
    if (message?.type === "ack") this.trial.addAck({ seq: message.seq, atMs: this.now() });
    if (message?.type === "record") this.recordWaiter?.({ status: "received", record: message.record });
  }

  private startTimer(): void {
    this.trial.beginPhase("warm-up", this.now());
    this.scheduleTick();
    this.after(this.plan.warmUpMs, () => this.enter("before"));
    this.onChange();
  }

  /** A chained timer: each tick schedules the next from its own callback, with no drift correction. */
  private scheduleTick(): void {
    this.tickHandle = this.media.timer.setTimeout(() => this.tick(), this.plan.tickIntervalMs);
  }

  private tick(): void {
    this.tickHandle = null;
    if (this.pendingEnd) return;
    const atMs = this.now();
    this.seq += 1;
    this.trial.addTick({ seq: this.seq, atMs });
    if (this.connection?.isOpen) {
      if (this.condition === "socket-messages") this.send({ type: "tick", seq: this.seq });
      this.trial.noteBufferedAmount(this.connection.bufferedAmount);
    }
    this.scheduleTick();
  }

  private enter(phase: "before" | "condition" | "after"): void {
    if (this.pendingEnd) return;
    this.trial.beginPhase(phase, this.now());
    if (phase === "before") this.after(this.plan.beforeMs, () => this.enter("condition"));
    if (phase === "after") this.after(this.plan.afterMs, () => this.end("completed"));
    this.onChange();
  }

  private after(ms: number, callback: () => void): void {
    this.timers.push(this.media.timer.setTimeout(callback, ms));
  }

  private send(message: PageMessage): void {
    if (this.connection?.isOpen) this.connection.send(JSON.stringify(message));
  }

  private end(by: TimerTrialEnd, error?: string): void {
    if (this.pendingEnd) return;
    this.pendingEnd = { atMs: this.now(), by, ...(error !== undefined ? { error } : {}) };
    // Stop measuring at once; the connection is handled after the trial's end is recorded.
    this.clearTimers();
    if (this.tickHandle !== null) this.media.timer.clearTimeout(this.tickHandle);
    this.tickHandle = null;
    this.finish?.(this.pendingEnd);
  }

  /** Only a completed trial on an open connection asks for the record; the wait is bounded. */
  private async collectMonitorRecord(by: TimerTrialEnd): Promise<void> {
    if (by !== "completed" || !this.connection?.isOpen) return;
    const outcome = await new Promise<{ status: "received"; record: MonitorRecord } | { status: "timed-out" | "interrupted" | "connection-closed" }>((resolve) => {
      const handle = this.media.timer.setTimeout(() => resolve({ status: "timed-out" }), this.plan.recordTimeoutMs);
      this.recordWaiter = (result) => {
        this.media.timer.clearTimeout(handle);
        resolve(result);
      };
      this.onChange();
      this.send({ type: "record-request" });
    });
    this.recordWaiter = null;
    this.trial.setMonitor(outcome.status, outcome.status === "received" ? outcome.record : null);
  }

  private closeConnection(): void {
    if (!this.connection) return;
    this.closingByTrial = true;
    this.connection.close(TRIAL_CLOSE_CODE, "trial ended");
  }

  private clearTimers(): void {
    this.timers.forEach((handle) => this.media.timer.clearTimeout(handle));
    this.timers = [];
  }

  private now(): number {
    return this.media.timer.now();
  }
}
