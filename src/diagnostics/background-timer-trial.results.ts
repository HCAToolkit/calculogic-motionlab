import type { MonitorRecord, TimerCondition } from "./background-timer-protocol.contracts";
import type { TimerTrialPlan } from "./background-timer-run.logic";
import type {
  LifecycleEventType,
  MonitorRecordStatus,
  PageVisibility,
  Tick,
  TimerPhaseName,
  TimerTrialEnd,
  TimerTrialRecord,
} from "./background-timer-trial.logic";
import { intervals, silencesOf, type Silence } from "./delivery-silences.logic";
import { distribution, type Distribution } from "./distribution.logic";

/**
 * Experiment X5's summaries and report (docs/ARCHITECTURE.md, "X5 experiment
 * page"). Descriptive only: no threshold, no pass or fail. Offsets are from
 * the trial's start, in ms, on the page's clock. The monitor's times stay on
 * the monitor's clock: they are compared with the page's only as intervals
 * between the same two ticks, matched by sequence number.
 */

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Where hidden spans are split for reporting: MDN describes Chrome's
 * intensive throttling as applying after a page has been hidden for more than
 * 5 minutes [MDN setTimeout]. A way to report, not a threshold.
 */
export const INTENSIVE_THROTTLING_AFTER_MS = 5 * 60_000;

type MeasuredPhase = Extract<TimerPhaseName, "before" | "condition" | "after">;
const MEASURED_PHASES: readonly TimerPhaseName[] = ["before", "condition", "after"];

export interface TickWindowSummary {
  readonly ticks: number;
  /** Ticks per second over the window; null for a window of no length. */
  readonly ratePerS: number | null;
  /** True when the window has no tick: an absence, not sparse ticking. */
  readonly absent: boolean;
  /** Intervals between consecutive ticks inside the window. */
  readonly intervalMs: Distribution | null;
  readonly leadingSilenceMs: number;
  readonly trailingSilenceMs: number;
  readonly longestSilenceMs: number;
  /** The five longest silences, longest first. */
  readonly longestSilences: readonly Silence[];
}

const inWindow = (ticks: readonly Tick[], startMs: number, endMs: number) => ticks.filter((t) => t.atMs >= startMs && t.atMs < endMs);

export function summarizeTicks(ticks: readonly Tick[], startMs: number, endMs: number, originMs: number): TickWindowSummary {
  const times = inWindow(ticks, startMs, endMs).map((t) => t.atMs);
  const silences = silencesOf(times, startMs, endMs, originMs);
  const longest = [...silences].sort((a, b) => b.durationMs - a.durationMs);
  const durationMs = endMs - startMs;
  return {
    ticks: times.length,
    ratePerS: durationMs > 0 ? round((times.length * 1000) / durationMs) : null,
    absent: times.length === 0,
    intervalMs: distribution(intervals(times)),
    leadingSilenceMs: silences[0]!.durationMs,
    trailingSilenceMs: silences.at(-1)!.durationMs,
    longestSilenceMs: longest[0]!.durationMs,
    longestSilences: longest.slice(0, 5),
  };
}

/** Messages condition: each tick's round trip to its acknowledgement. */
export interface AckSummary {
  readonly roundTripMs: Distribution | null;
  /** Ticks in the window whose acknowledgement never arrived before the trial's end. */
  readonly missing: number;
}

function acksOf(record: TimerTrialRecord, startMs: number, endMs: number): AckSummary | null {
  if (record.condition !== "socket-messages") return null;
  const ackAt = new Map(record.acks.map((a) => [a.seq, a.atMs]));
  const roundTrips: number[] = [];
  let missing = 0;
  for (const tick of inWindow(record.ticks, startMs, endMs)) {
    const at = ackAt.get(tick.seq);
    if (at === undefined) missing++;
    else roundTrips.push(at - tick.atMs);
  }
  return { roundTripMs: distribution(roundTrips), missing };
}

/** What the monitor received for the ticks of one window, on its own clock. */
export interface MonitorWindowSummary {
  readonly ticksReceived: number;
  /** Monitor-clock intervals between consecutive ticks of the window that it received. */
  readonly intervalMs: Distribution | null;
  /** For each such pair: the monitor's interval minus the page's interval between the same two ticks. */
  readonly monitorMinusPageIntervalMs: Distribution | null;
}

function monitorWindow(record: TimerTrialRecord, monitor: MonitorRecord, startMs: number, endMs: number): MonitorWindowSummary {
  const pageAt = new Map(inWindow(record.ticks, startMs, endMs).map((t) => [t.seq, t.atMs]));
  const received = monitor.ticks.filter((t) => pageAt.has(t.seq)).sort((a, b) => a.seq - b.seq);
  const monitorIntervals: number[] = [];
  const differences: number[] = [];
  for (let i = 1; i < received.length; i++) {
    const previous = received[i - 1]!;
    const current = received[i]!;
    if (current.seq !== previous.seq + 1) continue;
    const monitorInterval = current.atMs - previous.atMs;
    monitorIntervals.push(monitorInterval);
    differences.push(monitorInterval - (pageAt.get(current.seq)! - pageAt.get(previous.seq)!));
  }
  return { ticksReceived: received.length, intervalMs: distribution(monitorIntervals), monitorMinusPageIntervalMs: distribution(differences) };
}

export interface PhaseReport {
  readonly name: MeasuredPhase;
  readonly startOffsetMs: number;
  readonly durationMs: number;
  /** The condition is complete when the operator returned; the others when they lasted as planned. */
  readonly complete: boolean;
  readonly ticks: TickWindowSummary;
  readonly acks: AckSummary | null;
}

/** A silence of the continuous measured span, with every phase it overlaps. */
export interface SpanningSilence extends Silence {
  readonly phases: readonly TimerPhaseName[];
}

export interface MeasuredSpanReport {
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly ticks: Omit<TickWindowSummary, "longestSilences"> & { readonly longestSilences: readonly SpanningSilence[] };
  readonly acks: AckSummary | null;
}

export interface HiddenWindowReport {
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly ticks: TickWindowSummary;
  readonly acks: AckSummary | null;
  /** Null without a monitor record. */
  readonly monitor: MonitorWindowSummary | null;
}

/** A span during which the page reported itself hidden, split at INTENSIVE_THROTTLING_AFTER_MS. */
export interface HiddenSpanReport {
  readonly startOffsetMs: number;
  readonly durationMs: number;
  /** True when the page was still hidden at the trial's end. */
  readonly openAtEnd: boolean;
  readonly firstFiveMinutes: HiddenWindowReport;
  /** Null when the span lasted 5 minutes or less. */
  readonly afterFiveMinutes: HiddenWindowReport | null;
}

export interface RecoveryReport {
  /** The condition's last change to visible ("visibility"), else "I'm back" ("operator"); "none" when there was neither. */
  readonly basis: "visibility" | "operator" | "none";
  readonly returnOffsetMs: number | null;
  /** From the return to the first tick after it; null when none followed before the trial ended. */
  readonly tickMs: number | null;
}

export interface ConnectionReport {
  readonly openedOffsetMs: number | null;
  /** Open before the measured span began, and not closed before the trial ended. */
  readonly openThroughMeasuredSpan: boolean;
  readonly closes: readonly { readonly offsetMs: number; readonly code: number; readonly wasClean: boolean; readonly byTrial: boolean }[];
  readonly errorOffsetsMs: readonly number[];
  readonly bufferedAmountMaxBytes: number;
}

export interface MonitorReport {
  readonly status: MonitorRecordStatus;
  /** Null unless the record was received. */
  readonly condition: TimerCondition | null;
  readonly openForMs: number | null;
  readonly unreadableMessages: number | null;
  /** Over the measured span. Null unless the record was received. */
  readonly measured: (MonitorWindowSummary & { readonly ticksNotReceived: number }) | null;
}

export interface TrialReport {
  readonly condition: TimerCondition;
  readonly endedBy: TimerTrialEnd | null;
  readonly error: string | null;
  readonly durationMs: number | null;
  /** From the before phase's start to the trial's end, as one continuous span. */
  readonly measured: MeasuredSpanReport | null;
  readonly phases: readonly PhaseReport[];
  readonly visibility: {
    readonly initial: PageVisibility;
    readonly changes: readonly { readonly offsetMs: number; readonly state: PageVisibility }[];
  };
  readonly lifecycle: readonly { readonly offsetMs: number; readonly type: LifecycleEventType }[];
  readonly hiddenSpans: readonly HiddenSpanReport[];
  readonly operatorReturnOffsetMs: number | null;
  readonly recovery: RecoveryReport;
  /** Null in the no-socket condition. */
  readonly connection: ConnectionReport | null;
  /** Null in the no-socket condition. */
  readonly monitor: MonitorReport | null;
}

const measuredStart = (record: TimerTrialRecord) => record.phases.find((p) => p.name === "before")?.startMs ?? null;

function phasesOverlapping(record: TimerTrialRecord, startMs: number, endMs: number, trialEndMs: number): TimerPhaseName[] {
  return record.phases
    .filter((p) => MEASURED_PHASES.includes(p.name))
    .filter((p) => startMs < (p.endMs ?? trialEndMs) && endMs > p.startMs)
    .map((p) => p.name);
}

export function measuredSpanOf(record: TimerTrialRecord): MeasuredSpanReport | null {
  const startMs = measuredStart(record);
  const endMs = record.endedAtMs;
  if (startMs === null || endMs === null) return null;
  const summary = summarizeTicks(record.ticks, startMs, endMs, record.startedAtMs);
  return {
    startOffsetMs: round(startMs - record.startedAtMs),
    durationMs: round(endMs - startMs),
    ticks: {
      ...summary,
      longestSilences: summary.longestSilences.map((silence) => {
        const from = record.startedAtMs + silence.startOffsetMs;
        return { ...silence, phases: phasesOverlapping(record, from, from + silence.durationMs, endMs) };
      }),
    },
    acks: acksOf(record, startMs, endMs),
  };
}

function hiddenWindow(record: TimerTrialRecord, startMs: number, endMs: number): HiddenWindowReport {
  const monitor = record.monitor.record;
  return {
    startOffsetMs: round(startMs - record.startedAtMs),
    durationMs: round(endMs - startMs),
    ticks: summarizeTicks(record.ticks, startMs, endMs, record.startedAtMs),
    acks: acksOf(record, startMs, endMs),
    monitor: monitor ? monitorWindow(record, monitor, startMs, endMs) : null,
  };
}

export function hiddenSpansOf(record: TimerTrialRecord): HiddenSpanReport[] {
  const endMs = record.endedAtMs;
  if (endMs === null) return [];
  const spans: { start: number; end: number; open: boolean }[] = [];
  let hiddenSince: number | null = record.initialVisibility === "hidden" ? record.startedAtMs : null;
  for (const change of record.visibilityChanges) {
    if (change.state === "hidden" && hiddenSince === null) hiddenSince = change.atMs;
    if (change.state === "visible" && hiddenSince !== null) {
      spans.push({ start: hiddenSince, end: change.atMs, open: false });
      hiddenSince = null;
    }
  }
  if (hiddenSince !== null) spans.push({ start: hiddenSince, end: endMs, open: true });
  return spans.map(({ start, end, open }) => {
    const split = start + INTENSIVE_THROTTLING_AFTER_MS;
    return {
      startOffsetMs: round(start - record.startedAtMs),
      durationMs: round(end - start),
      openAtEnd: open,
      firstFiveMinutes: hiddenWindow(record, start, Math.min(end, split)),
      afterFiveMinutes: end > split ? hiddenWindow(record, split, end) : null,
    };
  });
}

export function recoveryOf(record: TimerTrialRecord): RecoveryReport {
  const none: RecoveryReport = { basis: "none", returnOffsetMs: null, tickMs: null };
  const condition = record.phases.find((p) => p.name === "condition");
  const endMs = record.endedAtMs;
  if (!condition || endMs === null) return none;
  const conditionEnd = condition.endMs ?? endMs;
  const toVisible = record.visibilityChanges.filter((c) => c.state === "visible" && c.atMs >= condition.startMs && c.atMs <= conditionEnd).at(-1);
  const returnMs = toVisible?.atMs ?? record.operatorReturnMs;
  if (returnMs === null) return none;
  const next = record.ticks.find((t) => t.atMs >= returnMs && t.atMs < endMs);
  return {
    basis: toVisible ? "visibility" : "operator",
    returnOffsetMs: round(returnMs - record.startedAtMs),
    tickMs: next ? round(next.atMs - returnMs) : null,
  };
}

export function connectionOf(record: TimerTrialRecord): ConnectionReport | null {
  const connection = record.connection;
  if (!connection) return null;
  const offset = (ms: number) => round(ms - record.startedAtMs);
  const startMs = measuredStart(record);
  const endMs = record.endedAtMs;
  const openThroughMeasuredSpan =
    connection.openedAtMs !== null &&
    startMs !== null &&
    endMs !== null &&
    connection.openedAtMs <= startMs &&
    !connection.closes.some((c) => c.atMs < endMs);
  return {
    openedOffsetMs: connection.openedAtMs === null ? null : offset(connection.openedAtMs),
    openThroughMeasuredSpan,
    closes: connection.closes.map((c) => ({ offsetMs: offset(c.atMs), code: c.code, wasClean: c.wasClean, byTrial: c.byTrial })),
    errorOffsetsMs: connection.errorsAtMs.map(offset),
    bufferedAmountMaxBytes: connection.bufferedAmountMax,
  };
}

export function monitorOf(record: TimerTrialRecord): MonitorReport | null {
  if (record.condition === "no-socket") return null;
  const monitor = record.monitor.record;
  const startMs = measuredStart(record);
  const endMs = record.endedAtMs;
  if (!monitor || startMs === null || endMs === null) {
    return { status: record.monitor.status, condition: null, openForMs: null, unreadableMessages: null, measured: null };
  }
  const window = monitorWindow(record, monitor, startMs, endMs);
  const sent = record.condition === "socket-messages" ? inWindow(record.ticks, startMs, endMs).length : 0;
  return {
    status: record.monitor.status,
    condition: monitor.condition,
    openForMs: round(monitor.openForMs),
    unreadableMessages: monitor.unreadableMessages,
    measured: { ...window, ticksNotReceived: sent - window.ticksReceived },
  };
}

export function trialReport(record: TimerTrialRecord, plan: TimerTrialPlan): TrialReport {
  const endMs = record.endedAtMs ?? record.startedAtMs;
  const planned: Partial<Record<TimerPhaseName, number>> = { before: plan.beforeMs, after: plan.afterMs };
  const phases: PhaseReport[] = [];
  for (const phase of record.phases) {
    if (!MEASURED_PHASES.includes(phase.name)) continue;
    const end = phase.endMs ?? endMs;
    const plannedMs = planned[phase.name];
    phases.push({
      name: phase.name as MeasuredPhase,
      startOffsetMs: round(phase.startMs - record.startedAtMs),
      durationMs: round(end - phase.startMs),
      complete: phase.name === "condition" ? record.operatorReturnMs !== null : plannedMs !== undefined && end - phase.startMs >= plannedMs - 1,
      ticks: summarizeTicks(record.ticks, phase.startMs, end, record.startedAtMs),
      acks: acksOf(record, phase.startMs, end),
    });
  }
  const offset = (ms: number) => round(ms - record.startedAtMs);
  return {
    condition: record.condition,
    endedBy: record.endedBy,
    error: record.error,
    durationMs: record.endedAtMs === null ? null : offset(record.endedAtMs),
    measured: measuredSpanOf(record),
    phases,
    visibility: {
      initial: record.initialVisibility,
      changes: record.visibilityChanges.map((c) => ({ offsetMs: offset(c.atMs), state: c.state })),
    },
    lifecycle: record.lifecycleEvents.map((e) => ({ offsetMs: offset(e.atMs), type: e.type })),
    hiddenSpans: hiddenSpansOf(record),
    operatorReturnOffsetMs: record.operatorReturnMs === null ? null : offset(record.operatorReturnMs),
    recovery: recoveryOf(record),
    connection: connectionOf(record),
    monitor: monitorOf(record),
  };
}

/** The condition's hidden span: the longest hidden span that overlaps the condition phase; null when there is none. */
export function conditionHiddenMs(report: TrialReport): number | null {
  const condition = report.phases.find((p) => p.name === "condition");
  if (!condition) return null;
  const end = condition.startOffsetMs + condition.durationMs;
  const overlapping = report.hiddenSpans.filter((s) => s.startOffsetMs < end && s.startOffsetMs + s.durationMs > condition.startOffsetMs);
  return overlapping.length === 0 ? null : Math.max(...overlapping.map((s) => s.durationMs));
}

export const X5_REPORT_FORMAT = "motionlab.x5-background-timers";

export interface X5Report {
  readonly format: typeof X5_REPORT_FORMAT;
  readonly version: 1;
  readonly createdAt: string;
  readonly userAgent: string;
  /** The operator's free-text note (revision, running applications). */
  readonly note: string;
  readonly plan: TimerTrialPlan;
  readonly timer: string;
  readonly monitorUrl: string;
  /** Whether the hidden spans were comparable: each trial's condition hidden span, and the spread across them. */
  readonly hiddenDurations: {
    readonly plannedMs: number;
    readonly trials: readonly { readonly condition: TimerCondition; readonly hiddenMs: number | null }[];
    /** Longest minus shortest of the trials that have one; null with fewer than two. */
    readonly spreadMs: number | null;
  };
  readonly trials: readonly TrialReport[];
}

/** One self-contained report for every trial on the page. Offsets and counts only: no identifiers. */
export function x5Report(
  records: readonly TimerTrialRecord[],
  plan: TimerTrialPlan,
  meta: { createdAt: string; userAgent: string; note: string; monitorUrl: string },
): X5Report {
  const trials = records.map((record) => trialReport(record, plan));
  const hidden = trials.map((t) => ({ condition: t.condition, hiddenMs: conditionHiddenMs(t) }));
  const known = hidden.map((h) => h.hiddenMs).filter((ms): ms is number => ms !== null);
  return {
    format: X5_REPORT_FORMAT,
    version: 1,
    createdAt: meta.createdAt,
    userAgent: meta.userAgent,
    note: meta.note,
    plan,
    timer: `chained setTimeout of ${plan.tickIntervalMs} ms: each tick schedules the next from its own callback, without drift correction`,
    monitorUrl: meta.monitorUrl,
    hiddenDurations: {
      plannedMs: plan.plannedHiddenMs,
      trials: hidden,
      spreadMs: known.length < 2 ? null : round(Math.max(...known) - Math.min(...known)),
    },
    trials,
  };
}
