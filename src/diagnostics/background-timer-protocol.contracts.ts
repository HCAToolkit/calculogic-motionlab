/**
 * Experiment X5's messages between the development page and the monitor
 * process, and the monitor's records (docs/ARCHITECTURE.md, "X5 experiment
 * page"). JSON text messages on a loopback WebSocket; the records are read
 * separately, over plain HTTP from the monitor, so they don't depend on the
 * connection being measured. Separate from the VMC bridge's protocol: the
 * monitor is not the bridge, and no pose is sent.
 *
 * The page never sends its clock. The monitor timestamps on its own clock,
 * and the two are aligned only by the trial's id and the ticks' sequence
 * numbers.
 */

/** The operator's condition: what the page does with a WebSocket during the trial. */
export type TimerCondition = "no-socket" | "socket-idle" | "socket-messages";

export const TIMER_CONDITIONS: readonly TimerCondition[] = ["no-socket", "socket-idle", "socket-messages"];

export const X5_MONITOR_HOST = "127.0.0.1";
export const X5_MONITOR_PORT = 39610;
export const X5_MONITOR_PROTOCOL = "motionlab.x5-monitor";
export const X5_MONITOR_RECORDS_FORMAT = "motionlab.x5-monitor-records";
/** The page's messages are tiny; anything larger is refused by the monitor's server. */
export const MAX_PAGE_MESSAGE_BYTES = 256;

export const x5MonitorUrl = (port: number = X5_MONITOR_PORT) => `ws://${X5_MONITOR_HOST}:${port}`;
/** Where the monitor serves every connection record it holds, read over HTTP, not over the measured connection. */
export const x5MonitorRecordsUrl = (port: number = X5_MONITOR_PORT) => `http://${X5_MONITOR_HOST}:${port}/records`;

/** Page → monitor. The monitor replies to a tick with an acknowledgement and to nothing else. */
export type PageMessage =
  /** Sent once on opening, before the measured span. `trialId` lets the report find this connection's record. */
  | { readonly type: "hello"; readonly protocol: typeof X5_MONITOR_PROTOCOL; readonly version: 2; readonly condition: TimerCondition; readonly trialId: string }
  /** One per tick, in the messages condition only. */
  | { readonly type: "tick"; readonly seq: number };

/** Monitor → page. */
export type MonitorMessage = { readonly type: "ack"; readonly seq: number };

/** A tick message as the monitor received it. */
export interface MonitorTick {
  readonly seq: number;
  /** On the monitor's clock, ms from the connection's opening. */
  readonly atMs: number;
}

/** The monitor's record of one connection, on its own clock. Kept for completed and interrupted connections alike. */
export interface MonitorConnectionRecord {
  /** The monitor's own numbering, in order of opening. */
  readonly connection: number;
  /** From the page's greeting; null when no greeting arrived. */
  readonly trialId: string | null;
  readonly condition: TimerCondition | null;
  /** On the monitor's clock, ms from the monitor's start. */
  readonly openedAtMs: number;
  /** From the opening to the close; null while the connection is still open. */
  readonly closedAfterMs: number | null;
  readonly closeCode: number | null;
  /** From the opening to when the records were read. */
  readonly readAfterMs: number;
  readonly ticks: readonly MonitorTick[];
  /** Messages the monitor couldn't read as a page message. */
  readonly unreadableMessages: number;
}

/** Everything the monitor holds, as served at its records address. */
export interface MonitorRecords {
  readonly format: typeof X5_MONITOR_RECORDS_FORMAT;
  readonly version: 1;
  readonly clock: "monitor-process";
  readonly connections: readonly MonitorConnectionRecord[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isSeq = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isCondition = (value: unknown): value is TimerCondition => TIMER_CONDITIONS.includes(value as TimerCondition);
/** A trial id: short, and letters, digits and hyphens only, so nothing else can travel in it. */
const isTrialId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9-]{1,40}$/.test(value);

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
  if (value.type === "hello" && value.protocol === X5_MONITOR_PROTOCOL && value.version === 2 && isCondition(value.condition) && isTrialId(value.trialId)) {
    return { type: "hello", protocol: X5_MONITOR_PROTOCOL, version: 2, condition: value.condition, trialId: value.trialId };
  }
  return null;
}

/** Null for anything that isn't a well-formed monitor message. */
export function parseMonitorMessage(text: string): MonitorMessage | null {
  const value = parseJson(text);
  return isObject(value) && value.type === "ack" && isSeq(value.seq) ? { type: "ack", seq: value.seq } : null;
}

function parseConnection(value: unknown): MonitorConnectionRecord | null {
  if (!isObject(value) || !isSeq(value.connection) || !isTime(value.openedAtMs) || !isTime(value.readAfterMs) || !isSeq(value.unreadableMessages)) return null;
  if (!(value.trialId === null || isTrialId(value.trialId)) || !(value.condition === null || isCondition(value.condition))) return null;
  if (!(value.closedAfterMs === null || isTime(value.closedAfterMs)) || !(value.closeCode === null || isSeq(value.closeCode))) return null;
  if (!Array.isArray(value.ticks)) return null;
  const ticks: MonitorTick[] = [];
  for (const tick of value.ticks) {
    if (!isObject(tick) || !isSeq(tick.seq) || !isTime(tick.atMs)) return null;
    ticks.push({ seq: tick.seq, atMs: tick.atMs });
  }
  return {
    connection: value.connection,
    trialId: value.trialId,
    condition: value.condition,
    openedAtMs: value.openedAtMs,
    closedAfterMs: value.closedAfterMs,
    closeCode: value.closeCode,
    readAfterMs: value.readAfterMs,
    ticks,
    unreadableMessages: value.unreadableMessages,
  };
}

/** Null unless the whole document is well formed. */
export function parseMonitorRecords(text: string): MonitorRecords | null {
  const value = parseJson(text);
  if (!isObject(value) || value.format !== X5_MONITOR_RECORDS_FORMAT || value.version !== 1 || value.clock !== "monitor-process" || !Array.isArray(value.connections)) {
    return null;
  }
  const connections: MonitorConnectionRecord[] = [];
  for (const entry of value.connections) {
    const connection = parseConnection(entry);
    if (!connection) return null;
    connections.push(connection);
  }
  return { format: X5_MONITOR_RECORDS_FORMAT, version: 1, clock: "monitor-process", connections };
}
