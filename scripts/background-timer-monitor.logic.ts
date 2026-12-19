import {
  parsePageMessage,
  X5_MONITOR_RECORDS_FORMAT,
  type MonitorConnectionRecord,
  type MonitorMessage,
  type MonitorRecords,
  type MonitorTick,
  type TimerCondition,
} from "../src/diagnostics/background-timer-protocol.contracts";

/**
 * Experiment X5's independent monitor (docs/ARCHITECTURE.md, "X5 experiment
 * page"). It timestamps on the monitor process's own clock: when each
 * connection opened and closed, and when each tick message arrived. It never
 * receives the page's clock.
 *
 * It keeps the record of every connection, completed or interrupted, for as
 * long as the process runs, and serves them over HTTP apart from the measured
 * connection, so the evidence survives a page that froze, was discarded or
 * lost its connection. Nothing is written to disk. It also prints terminal
 * lines; a gap line is printed when the gap ends, at the next tick message,
 * not while the silence lasts. Development-only; separate from the VMC bridge.
 */

/** Gaps between tick messages longer than this are printed when they end. A display setting, not a threshold. */
export const GAP_LOG_MS = 2_000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export class MonitorSession {
  private readonly openedAtMs: number;
  private readonly ticks: MonitorTick[] = [];
  private trialId: string | null = null;
  private condition: TimerCondition | null = null;
  private unreadable = 0;
  private longestGapMs = 0;
  private closedAfterMs: number | null = null;
  private closeCode: number | null = null;

  /** `now` is the monitor's clock, ms from the monitor's start. */
  constructor(
    readonly id: number,
    private readonly now: () => number,
    private readonly log: (line: string) => void,
  ) {
    this.openedAtMs = now();
    this.line("opened");
  }

  /** Handles one text message from the page and returns the reply to send, if any. */
  handle(text: string): MonitorMessage | null {
    const message = parsePageMessage(text);
    if (!message) {
      this.unreadable++;
      return null;
    }
    if (message.type === "hello") {
      this.trialId = message.trialId;
      this.condition = message.condition;
      this.line(`trial ${message.trialId}, condition ${message.condition}`);
      return null;
    }
    const atMs = this.elapsed();
    const previous = this.ticks.at(-1);
    if (previous) {
      const gap = atMs - previous.atMs;
      this.longestGapMs = Math.max(this.longestGapMs, gap);
      if (gap > GAP_LOG_MS) this.line(`a gap of ${seconds(gap)} ended with tick ${message.seq}`);
    }
    this.ticks.push({ seq: message.seq, atMs });
    return { type: "ack", seq: message.seq };
  }

  closed(code: number): void {
    if (this.closedAfterMs !== null) return;
    this.closedAfterMs = this.elapsed();
    this.closeCode = code;
    this.line(`closed (code ${code}): ${this.summary()}`);
  }

  record(): MonitorConnectionRecord {
    return {
      connection: this.id,
      trialId: this.trialId,
      condition: this.condition,
      openedAtMs: this.openedAtMs,
      closedAfterMs: this.closedAfterMs,
      closeCode: this.closeCode,
      readAfterMs: this.elapsed(),
      ticks: [...this.ticks],
      unreadableMessages: this.unreadable,
    };
  }

  private summary(): string {
    const ticks = `${this.ticks.length} tick messages received`;
    const gap = this.ticks.length > 1 ? `, longest gap ${seconds(this.longestGapMs)}` : "";
    const unreadable = this.unreadable > 0 ? `, ${this.unreadable} unreadable` : "";
    return ticks + gap + unreadable;
  }

  private elapsed(): number {
    return this.now() - this.openedAtMs;
  }

  private line(text: string): void {
    this.log(`[connection ${this.id}] +${seconds(this.elapsed())} ${text}`);
  }
}

/** Every connection the monitor has seen since it started, open or closed. */
export class MonitorLedger {
  private readonly sessions: MonitorSession[] = [];

  constructor(
    private readonly now: () => number,
    private readonly log: (line: string) => void,
  ) {}

  open(): MonitorSession {
    const session = new MonitorSession(this.sessions.length + 1, this.now, this.log);
    this.sessions.push(session);
    return session;
  }

  records(): MonitorRecords {
    return { format: X5_MONITOR_RECORDS_FORMAT, version: 1, clock: "monitor-process", connections: this.sessions.map((s) => s.record()) };
  }
}
