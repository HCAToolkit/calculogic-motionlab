/**
 * Experiment X5's messages between the development page and the monitor
 * process (docs/ARCHITECTURE.md, "X5 experiment page"). JSON text messages
 * on a loopback WebSocket. Separate from the VMC bridge's protocol: the
 * monitor is not the bridge, and no pose is sent.
 *
 * The page never sends its clock. The monitor timestamps on its own clock,
 * and the two are aligned only by the ticks' sequence numbers.
 */

/** The operator's condition: what the page does with a WebSocket during the trial. */
export type TimerCondition = "no-socket" | "socket-idle" | "socket-messages";

export const TIMER_CONDITIONS: readonly TimerCondition[] = ["no-socket", "socket-idle", "socket-messages"];

export const X5_MONITOR_HOST = "127.0.0.1";
export const X5_MONITOR_PORT = 39610;
export const X5_MONITOR_PROTOCOL = "motionlab.x5-monitor";
/** The page's messages are tiny; anything larger is refused by the monitor's server. */
export const MAX_PAGE_MESSAGE_BYTES = 256;

export const x5MonitorUrl = (port: number = X5_MONITOR_PORT) => `ws://${X5_MONITOR_HOST}:${port}`;

/** Page → monitor. */
export type PageMessage =
  /** Sent once on opening, before the measured span. */
  | { readonly type: "hello"; readonly protocol: typeof X5_MONITOR_PROTOCOL; readonly version: 1; readonly condition: TimerCondition }
  /** One per tick, in the messages condition only. */
  | { readonly type: "tick"; readonly seq: number }
  /** After the measured span: asks for the monitor's record of this connection. */
  | { readonly type: "record-request" };

/** A tick message as the monitor received it. */
export interface MonitorTick {
  readonly seq: number;
  /** On the monitor's clock, ms from the connection's opening. */
  readonly atMs: number;
}

/** The monitor's record of one connection, on its own clock. */
export interface MonitorRecord {
  readonly clock: "monitor-process";
  /** The condition the page announced; null when no greeting arrived. */
  readonly condition: TimerCondition | null;
  /** From the connection's opening to the record request, on the monitor's clock. The record travels on the same connection, so it was open throughout. */
  readonly openForMs: number;
  readonly ticks: readonly MonitorTick[];
  /** Messages the monitor couldn't read as a page message. */
  readonly unreadableMessages: number;
}

/** Monitor → page. */
export type MonitorMessage =
  | { readonly type: "ack"; readonly seq: number }
  | { readonly type: "record"; readonly record: MonitorRecord };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isSeq = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isCondition = (value: unknown): value is TimerCondition => TIMER_CONDITIONS.includes(value as TimerCondition);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Null for anything that isn't a well-formed page message. */
export function parsePageMessage(text: string): PageMessage | null {
  const value = parseJson(text);
  if (!isObject(value)) return null;
  if (value.type === "tick" && isSeq(value.seq)) return { type: "tick", seq: value.seq };
  if (value.type === "record-request") return { type: "record-request" };
  if (value.type === "hello" && value.protocol === X5_MONITOR_PROTOCOL && value.version === 1 && isCondition(value.condition)) {
    return { type: "hello", protocol: X5_MONITOR_PROTOCOL, version: 1, condition: value.condition };
  }
  return null;
}

function parseRecord(value: unknown): MonitorRecord | null {
  if (!isObject(value) || value.clock !== "monitor-process") return null;
  if (!(value.condition === null || isCondition(value.condition))) return null;
  if (!isTime(value.openForMs) || !isSeq(value.unreadableMessages) || !Array.isArray(value.ticks)) return null;
  const ticks: MonitorTick[] = [];
  for (const tick of value.ticks) {
    if (!isObject(tick) || !isSeq(tick.seq) || !isTime(tick.atMs)) return null;
    ticks.push({ seq: tick.seq, atMs: tick.atMs });
  }
  return { clock: "monitor-process", condition: value.condition, openForMs: value.openForMs, ticks, unreadableMessages: value.unreadableMessages };
}

/** Null for anything that isn't a well-formed monitor message. */
export function parseMonitorMessage(text: string): MonitorMessage | null {
  const value = parseJson(text);
  if (!isObject(value)) return null;
  if (value.type === "ack" && isSeq(value.seq)) return { type: "ack", seq: value.seq };
  if (value.type === "record") {
    const record = parseRecord(value.record);
    return record ? { type: "record", record } : null;
  }
  return null;
}
