import {
  parsePageMessage,
  type MonitorMessage,
  type MonitorRecord,
  type MonitorTick,
  type TimerCondition,
} from "../src/diagnostics/background-timer-protocol.contracts";

/**
 * Experiment X5's independent monitor, one connection's record
 * (docs/ARCHITECTURE.md, "X5 experiment page"). It timestamps on the
 * monitor process's own clock: when the connection opened, and when each
 * tick message arrived. It never receives the page's clock. It writes terminal
 * lines as things happen, so the evidence survives even if the page's report
 * is lost. Development-only; separate from the VMC bridge.
 */

/** Gaps between tick messages longer than this are printed as they end. A display setting, not a threshold. */
export const GAP_LOG_MS = 2_000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export class MonitorSession {
  private readonly openedAtMs: number;
  private readonly ticks: MonitorTick[] = [];
  private condition: TimerCondition | null = null;
  private unreadable = 0;
  private longestGapMs = 0;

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
      this.condition = message.condition;
      this.line(`condition ${message.condition}`);
      return null;
    }
    if (message.type === "tick") {
      const atMs = this.elapsed();
      const previous = this.ticks.at(-1);
      if (previous) {
        const gap = atMs - previous.atMs;
        this.longestGapMs = Math.max(this.longestGapMs, gap);
        if (gap > GAP_LOG_MS) this.line(`gap of ${seconds(gap)} before tick ${message.seq}`);
      }
      this.ticks.push({ seq: message.seq, atMs });
      return { type: "ack", seq: message.seq };
    }
    this.line(`record sent: ${this.summary()}`);
    return { type: "record", record: this.record };
  }

  closed(code: number): void {
    this.line(`closed (code ${code}) after ${seconds(this.elapsed())}: ${this.summary()}`);
  }

  get record(): MonitorRecord {
    return { clock: "monitor-process", condition: this.condition, openForMs: this.elapsed(), ticks: [...this.ticks], unreadableMessages: this.unreadable };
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
