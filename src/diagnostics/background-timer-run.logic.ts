import {
  parseMonitorMessage,
  parseMonitorRecords,
  X5_MONITOR_PROTOCOL,
  x5MonitorUrl,
  type MonitorRecords,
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
 * stop, nothing is recorded after the end time, and the connection is
 * closed. The monitor's record of the connection isn't fetched through it:
 * the report reads every record from the monitor separately, afterwards.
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
}

export const X5_TRIAL_PLAN: TimerTrialPlan = {
  tickIntervalMs: 250,
  warmUpMs: 5_000,
  beforeMs: 30_000,
  plannedHiddenMs: 8 * 60_000,
  afterMs: 30_000,
  connectTimeoutMs: 5_000,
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

/**
 * Reads the monitor's records over plain HTTP, separately from any trial's
 * WebSocket, so a connection that was frozen, discarded or dropped still has
 * its evidence. Null when the monitor can't be reached in time or answers
 * with something that isn't its records.
 */
export async function browserMonitorRecords(url: string, timeoutMs: number): Promise<MonitorRecords | null> {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: abort.signal, cache: "no-store" });
    return response.ok ? parseMonitorRecords(await response.text()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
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

  /** `trialId`: letters, digits and hyphens; sent to the monitor so the report can find this trial's record. */
  constructor(
    trialId: string,
    readonly condition: TimerCondition,
    private readonly media: BackgroundTimerMedia,
    readonly plan: TimerTrialPlan = X5_TRIAL_PLAN,
    private readonly onChange: () => void = () => undefined,
  ) {
    this.trial = new BackgroundTimerTrial(trialId, condition, media.timer.now(), media.visibility());
  }

  get monitorUrl(): string {
    return this.media.monitorUrl ?? x5MonitorUrl();
  }

  /** Whether the operator can report the return now: during the condition phase. */
  get awaitingReturn(): boolean {
    return !this.trial.ended && this.trial.phase === "condition";
  }

  /** Runs the trial and resolves with its record once released. Never rejects: an unreachable monitor ends the trial as "failed". */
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

  /** Safe at any time. */
  stop(): void {
    this.end("stopped");
  }

  private connect(): void {
    this.trial.beginPhase("connecting", this.now());
    const url = this.monitorUrl;
    const unreachable = `Couldn't connect to the X5 monitor at ${url}. Is "npm run x5:monitor" running, and is this page served by "npm run x5:serve"?`;
    this.after(this.plan.connectTimeoutMs, () => this.end("failed", unreachable));
    try {
      this.connection = this.media.connect(url, {
        onOpen: () => {
          if (this.pendingEnd) return;
          this.opened = true;
          this.trial.noteOpened(this.now());
          this.send({ type: "hello", protocol: X5_MONITOR_PROTOCOL, version: 2, condition: this.condition, trialId: this.trial.trialId });
          this.clearTimers();
          this.startTimer();
        },
        onMessage: (text) => {
          const message = parseMonitorMessage(text);
          if (message) this.trial.addAck({ seq: message.seq, atMs: this.now() });
        },
        onClose: (code, wasClean) => {
          this.trial.noteClosed({ atMs: this.now(), code, wasClean, byTrial: this.closingByTrial });
          if (!this.opened) this.end("failed", unreachable);
          this.onChange();
        },
        onError: () => this.trial.noteSocketError(this.now()),
      });
    } catch (error) {
      this.end("failed", error instanceof Error ? error.message : String(error));
    }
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
    const open = this.connection?.isOpen === true;
    if (this.condition === "socket-messages") {
      if (open) this.send({ type: "tick", seq: this.seq });
      this.trial.addTick({ seq: this.seq, atMs, sent: open });
    } else {
      this.trial.addTick({ seq: this.seq, atMs });
    }
    if (open) this.trial.noteBufferedAmount(this.connection!.bufferedAmount);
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

  /** Stops measuring and releases everything at once, the connection included. */
  private end(by: TimerTrialEnd, error?: string): void {
    if (this.pendingEnd) return;
    this.pendingEnd = { atMs: this.now(), by, ...(error !== undefined ? { error } : {}) };
    this.clearTimers();
    if (this.tickHandle !== null) this.media.timer.clearTimeout(this.tickHandle);
    this.tickHandle = null;
    if (this.connection) {
      this.closingByTrial = true;
      this.connection.close(TRIAL_CLOSE_CODE, "trial ended");
    }
    this.finish?.(this.pendingEnd);
  }

  private clearTimers(): void {
    this.timers.forEach((handle) => this.media.timer.clearTimeout(handle));
    this.timers = [];
  }

  private now(): number {
    return this.media.timer.now();
  }
}
