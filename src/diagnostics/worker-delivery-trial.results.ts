import type { NegotiatedVideoSettings } from "../capture/capturedFrame";
import { summarizeWindow, type PathWindowSummary, type WindowArrival } from "./arrival-window.results";
import { silencesOf } from "./delivery-silences.logic";
import type { ProcessorCounters } from "./track-frame-probe.logic";
import type { WorkerCounterSample, WorkerPath, WorkerPathEnd } from "./worker-delivery-protocol.contracts";
import type { WorkerTrialPlan } from "./worker-delivery-run.logic";
import type {
  LifecycleEventType,
  PageVisibility,
  PathDetection,
  PathSelection,
  PathStatus,
  PathTrialRecord,
  UnavailableReason,
  WorkerTrialCondition,
  WorkerTrialEnd,
  WorkerTrialPhaseName,
  WorkerTrialRecord,
} from "./worker-delivery-trial.logic";

/**
 * Experiment X2's summaries and report (docs/ARCHITECTURE.md, "X2 experiment
 * page"). Descriptive only: no threshold, no pass or fail. Offsets are from
 * the trial's start (camera start), on the page's clock, in ms. Worker times
 * are converted to the page's clock with the two contexts' time origins; the
 * clock checks say how far that conversion can be trusted. Nothing measured
 * after the trial's end is used.
 */

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Where each hidden span is cut, by time since hiding: 1, 5 and 15 minutes.
 * Ways to report, not thresholds: where X5 saw minute-long timer gaps begin,
 * where MDN places intensive throttling, and where X5's page froze.
 */
export const HIDDEN_WINDOW_BOUNDS_MS: readonly number[] = [60_000, 300_000, 900_000];

/** The worker's heartbeat in one window: did the worker's own code run? */
export interface HeartbeatSummary {
  readonly beats: number;
  /** The longest stretch without a beat, the window's edges included; the whole window when there was none. */
  readonly longestGapMs: number;
}

/** One window of a path, as the worker measured it. */
export interface WorkerWindowSummary {
  readonly frames: PathWindowSummary;
  readonly heartbeat: HeartbeatSummary;
}

/** A path's worker measurements on the page's clock, cut at the trial's end. */
interface PathTimeline {
  readonly arrivals: readonly WindowArrival[];
  readonly heartbeats: readonly number[];
  readonly counters: readonly WorkerCounterSample[];
}

/** Worker time → page time: add the worker's origin minus the page's. */
function offsetOf(record: WorkerTrialRecord, path: PathTrialRecord): number | null {
  return path.workerTimeOriginMs === null ? null : path.workerTimeOriginMs - record.pageTimeOriginMs;
}

/** The path's worker record on the page's clock, without anything measured after the trial's end; null without a record. */
export function pathTimeline(record: WorkerTrialRecord, path: PathTrialRecord): PathTimeline | null {
  const offset = offsetOf(record, path);
  const endMs = record.endedAtMs;
  if (!path.workerRecord || offset === null || endMs === null) return null;
  const before = (ms: number) => ms < endMs;
  return {
    arrivals: path.workerRecord.arrivals.map((a) => ({ arrivalMs: a.arrivalMs + offset, sourceMs: a.sourceMs })).filter((a) => before(a.arrivalMs)),
    heartbeats: path.workerRecord.heartbeats.map((ms) => ms + offset).filter(before),
    counters: path.workerRecord.counters.map((c) => ({ ...c, atMs: c.atMs + offset })).filter((c) => before(c.atMs)),
  };
}

export function heartbeatIn(heartbeats: readonly number[], startMs: number, endMs: number): HeartbeatSummary {
  const beats = heartbeats.filter((ms) => ms >= startMs && ms < endMs);
  const gaps = silencesOf(beats, startMs, endMs, 0);
  return { beats: beats.length, longestGapMs: Math.max(...gaps.map((g) => g.durationMs)) };
}

function windowOf(timeline: PathTimeline, startMs: number, endMs: number, originMs: number): WorkerWindowSummary {
  return { frames: summarizeWindow(timeline.arrivals, startMs, endMs, originMs), heartbeat: heartbeatIn(timeline.heartbeats, startMs, endMs) };
}

/** A page-to-worker round trip and how far the converted worker time lies from its midpoint. */
export interface ClockCheckReport {
  readonly at: "start" | "end";
  /** Null when the worker didn't answer in time. */
  readonly roundTripMs: number | null;
  /** Converted worker time minus the round trip's midpoint. Much larger than the round trip means the conversion can't be trusted. */
  readonly residualMs: number | null;
}

export function clockChecksOf(record: WorkerTrialRecord, path: PathTrialRecord): ClockCheckReport[] {
  const offset = offsetOf(record, path);
  return path.clockChecks.map((check) => {
    if (check.receivedMs === null || check.workerMs === null || offset === null) return { at: check.at, roundTripMs: null, residualMs: null };
    const midpoint = (check.sentMs + check.receivedMs) / 2;
    return { at: check.at, roundTripMs: round(check.receivedMs - check.sentMs), residualMs: round(check.workerMs + offset - midpoint) };
  });
}

export interface PhaseReport {
  readonly name: Exclude<WorkerTrialPhaseName, "warm-up">;
  readonly startOffsetMs: number;
  readonly durationMs: number;
  /** False when the trial ended during the phase. */
  readonly complete: boolean;
}

/** A span during which the page reported itself hidden. */
export interface HiddenSpan {
  readonly startMs: number;
  readonly endMs: number;
  /** True when the page was still hidden at the trial's end. */
  readonly openAtEnd: boolean;
}

export function hiddenSpansOf(record: WorkerTrialRecord): HiddenSpan[] {
  const endMs = record.endedAtMs;
  if (endMs === null) return [];
  const spans: HiddenSpan[] = [];
  let hiddenSince: number | null = record.initialVisibility === "hidden" ? record.startedAtMs : null;
  for (const change of record.visibilityChanges) {
    if (change.state === "hidden" && hiddenSince === null) hiddenSince = change.atMs;
    if (change.state === "visible" && hiddenSince !== null) {
      spans.push({ startMs: hiddenSince, endMs: change.atMs, openAtEnd: false });
      hiddenSince = null;
    }
  }
  if (hiddenSince !== null) spans.push({ startMs: hiddenSince, endMs, openAtEnd: true });
  return spans;
}

/** One window of a hidden span, by time since hiding. */
export interface SinceHidingWindow {
  /** From hiding, in ms. */
  readonly fromMs: number;
  /** Where the window ends, from hiding: its planned bound, or the span's end when that comes first. */
  readonly toMs: number;
  /** True when the span ended before the window's planned bound (always true for the last, unbounded window). */
  readonly cutBySpanEnd: boolean;
  readonly summary: WorkerWindowSummary;
}

/** The windows of [0, 1 min), [1, 5 min), [5, 15 min), [15 min, end) that the span reaches. */
export function sinceHidingWindows(timeline: PathTimeline, span: HiddenSpan, originMs: number): SinceHidingWindow[] {
  const lengthMs = span.endMs - span.startMs;
  const starts = [0, ...HIDDEN_WINDOW_BOUNDS_MS];
  return starts
    .filter((from) => from < lengthMs)
    .map((from, i) => {
      const planned = HIDDEN_WINDOW_BOUNDS_MS[i];
      const to = planned === undefined ? lengthMs : Math.min(planned, lengthMs);
      return {
        fromMs: from,
        toMs: round(to),
        cutBySpanEnd: planned === undefined || planned > lengthMs,
        summary: windowOf(timeline, span.startMs + from, span.startMs + to, originMs),
      };
    });
}

export interface HiddenSpanPathReport {
  readonly whole: WorkerWindowSummary;
  readonly sinceHiding: readonly SinceHidingWindow[];
}

export interface RecoveryReport {
  /**
   * What the return is measured from: the condition's last change to visible
   * ("visibility"), else the operator's "I'm back" ("operator"); "none" when
   * there was neither.
   */
  readonly basis: "visibility" | "operator" | "none";
  readonly returnOffsetMs: number | null;
}

export function recoveryOf(record: WorkerTrialRecord): RecoveryReport & { readonly returnMs: number | null } {
  const none = { basis: "none" as const, returnOffsetMs: null, returnMs: null };
  const condition = record.phases.find((p) => p.name === "condition");
  const endMs = record.endedAtMs;
  if (!condition || endMs === null) return none;
  const conditionEnd = condition.endMs ?? endMs;
  const toVisible = record.visibilityChanges.filter((c) => c.state === "visible" && c.atMs >= condition.startMs && c.atMs <= conditionEnd).at(-1);
  const returnMs = toVisible?.atMs ?? record.operatorReturnMs;
  if (returnMs === null) return none;
  return { basis: toVisible ? "visibility" : "operator", returnOffsetMs: round(returnMs - record.startedAtMs), returnMs };
}

const firstAfter = (times: readonly number[], atMs: number) => {
  const next = times.find((t) => t >= atMs);
  return next === undefined ? null : round(next - atMs);
};

/** Processor counters at each phase's end, labelled with where they were read. */
export interface CountersReport {
  /** "worker": O2a, read in the worker with each heartbeat (the last reading at or before the phase's end). "page": O2b, read on the page at the phase's end. */
  readonly readIn: "worker" | "page";
  readonly atPhaseEnds: readonly ({ readonly phase: WorkerTrialPhaseName } & ProcessorCounters)[];
}

function countersOf(record: WorkerTrialRecord, path: PathTrialRecord, timeline: PathTimeline | null): CountersReport | null {
  const ended = record.phases.filter((p) => p.endMs !== null);
  if (path.path === "o2b") {
    const atPhaseEnds = ended.flatMap((p) => (p.o2bPageCountersAtEnd ? [{ phase: p.name, ...p.o2bPageCountersAtEnd }] : []));
    return atPhaseEnds.length ? { readIn: "page", atPhaseEnds } : null;
  }
  if (!timeline || timeline.counters.length === 0) return null;
  const atPhaseEnds = ended.flatMap((p) => {
    const last = timeline.counters.filter((c) => c.atMs <= p.endMs!).at(-1);
    return last ? [{ phase: p.name, discardedFrames: last.discardedFrames, totalFrames: last.totalFrames }] : [];
  });
  return { readIn: "worker", atPhaseEnds };
}

export interface PathReport {
  readonly path: WorkerPath;
  readonly detection: PathDetection;
  /** Null while reading, or when the path read until the end. */
  readonly unavailableReason: UnavailableReason | null;
  readonly statusChanges: readonly { readonly offsetMs: number; readonly status: PathStatus; readonly reason?: UnavailableReason; readonly error?: string }[];
  /** The status the path had when the record was final. */
  readonly finalStatus: PathStatus | null;
  /** True when the worker was asked for its record and none arrived in time. */
  readonly recordUnavailable: boolean;
  /** How the worker said its reading ended, and its error, from its record. */
  readonly workerEnd: WorkerPathEnd | null;
  readonly workerError: string | null;
  readonly clockChecks: readonly ClockCheckReport[];
  /** From the before phase's start to the trial's end (warm-up excluded); null without a worker record. */
  readonly measured: WorkerWindowSummary | null;
  readonly phases: readonly ({ readonly name: PhaseReport["name"] } & WorkerWindowSummary)[];
  /** One per page hidden span, in the same order as the trial's. */
  readonly hiddenSpans: readonly HiddenSpanPathReport[];
  /** From the return to the path's first frame and first heartbeat after it; null when none followed before the end. */
  readonly recovery: { readonly framesMs: number | null; readonly heartbeatMs: number | null };
  readonly counters: CountersReport | null;
}

function pathReport(record: WorkerTrialRecord, path: PathTrialRecord): PathReport {
  const timeline = pathTimeline(record, path);
  const endMs = record.endedAtMs ?? record.startedAtMs;
  const origin = record.startedAtMs;
  const measuredPhases = record.phases.filter((p) => p.name !== "warm-up");
  const recovery = recoveryOf(record);
  const returnMs = recovery.returnMs;
  return {
    path: path.path,
    detection: path.detection,
    unavailableReason: path.detection.reason,
    statusChanges: path.statusChanges.map(({ atMs, ...change }) => ({ offsetMs: round(atMs - origin), ...change })),
    finalStatus: path.statusChanges.at(-1)?.status ?? null,
    recordUnavailable: path.recordUnavailable,
    workerEnd: path.workerRecord?.end ?? null,
    workerError: path.workerRecord?.error ?? null,
    clockChecks: clockChecksOf(record, path),
    measured: timeline && measuredPhases[0] ? windowOf(timeline, measuredPhases[0].startMs, endMs, origin) : null,
    phases: timeline
      ? measuredPhases.map((p) => ({ name: p.name as PhaseReport["name"], ...windowOf(timeline, p.startMs, p.endMs ?? endMs, origin) }))
      : [],
    hiddenSpans: timeline
      ? hiddenSpansOf(record).map((span) => ({
          whole: windowOf(timeline, span.startMs, span.endMs, origin),
          sinceHiding: sinceHidingWindows(timeline, span, origin),
        }))
      : [],
    recovery: {
      framesMs: timeline && returnMs !== null ? firstAfter(timeline.arrivals.map((a) => a.arrivalMs), returnMs) : null,
      heartbeatMs: timeline && returnMs !== null ? firstAfter(timeline.heartbeats, returnMs) : null,
    },
    counters: countersOf(record, path, timeline),
  };
}

export interface TrialReport {
  readonly condition: WorkerTrialCondition;
  readonly selection: PathSelection;
  readonly endedBy: WorkerTrialEnd | null;
  readonly error: string | null;
  readonly durationMs: number | null;
  readonly requested: WorkerTrialRecord["requested"];
  readonly negotiated: NegotiatedVideoSettings | null;
  readonly phases: readonly PhaseReport[];
  readonly visibility: {
    readonly initial: PageVisibility;
    readonly changes: readonly { readonly offsetMs: number; readonly state: PageVisibility }[];
  };
  readonly lifecycleEvents: readonly { readonly offsetMs: number; readonly type: LifecycleEventType }[];
  readonly hiddenSpans: readonly { readonly startOffsetMs: number; readonly durationMs: number; readonly openAtEnd: boolean }[];
  readonly operatorReturnOffsetMs: number | null;
  readonly recovery: RecoveryReport;
  readonly paths: readonly PathReport[];
}

export function trialReport(record: WorkerTrialRecord): TrialReport {
  const origin = record.startedAtMs;
  const endMs = record.endedAtMs;
  const measured = record.phases.filter((p) => p.name !== "warm-up");
  const { basis, returnOffsetMs } = recoveryOf(record);
  return {
    condition: record.condition,
    selection: record.selection,
    endedBy: record.endedBy,
    error: record.error,
    durationMs: endMs === null ? null : round(endMs - origin),
    requested: record.requested,
    negotiated: record.negotiated,
    phases: measured.map((p, i) => ({
      name: p.name as PhaseReport["name"],
      startOffsetMs: round(p.startMs - origin),
      durationMs: round((p.endMs ?? endMs ?? p.startMs) - p.startMs),
      complete: i < measured.length - 1 || record.endedBy === "completed",
    })),
    visibility: {
      initial: record.initialVisibility,
      changes: record.visibilityChanges.map((c) => ({ offsetMs: round(c.atMs - origin), state: c.state })),
    },
    lifecycleEvents: record.lifecycleEvents.map((e) => ({ offsetMs: round(e.atMs - origin), type: e.type })),
    hiddenSpans: hiddenSpansOf(record).map((s) => ({ startOffsetMs: round(s.startMs - origin), durationMs: round(s.endMs - s.startMs), openAtEnd: s.openAtEnd })),
    operatorReturnOffsetMs: record.operatorReturnMs === null ? null : round(record.operatorReturnMs - origin),
    recovery: { basis, returnOffsetMs },
    paths: record.paths.map((path) => pathReport(record, path)),
  };
}

export const X2_REPORT_FORMAT = "motionlab.x2-worker-delivery";

/** How the page was served: "static-build" is the isolated X2 build; "development-server" adds Vite's client and its WebSocket. */
export type X2ServingMode = "static-build" | "development-server";

export interface X2Report {
  readonly format: typeof X2_REPORT_FORMAT;
  readonly version: 1;
  readonly createdAt: string;
  readonly userAgent: string;
  /** The operator's free-text note (revision, power settings, running applications). */
  readonly note: string;
  readonly serving: X2ServingMode;
  readonly plan: WorkerTrialPlan;
  readonly heartbeat: string;
  readonly hiddenWindowBoundsMs: readonly number[];
  readonly trackProcessorBufferSize: "default";
  readonly trials: readonly TrialReport[];
}

/** One self-contained report for every trial on the page. Offsets and counts only: no identifiers, no frames. */
export function x2Report(
  records: readonly WorkerTrialRecord[],
  plan: WorkerTrialPlan,
  meta: { createdAt: string; userAgent: string; note: string; serving: X2ServingMode; heartbeatMs: number },
): X2Report {
  return {
    format: X2_REPORT_FORMAT,
    version: 1,
    createdAt: meta.createdAt,
    userAgent: meta.userAgent,
    note: meta.note,
    serving: meta.serving,
    plan,
    heartbeat: `chained setTimeout of ${meta.heartbeatMs} ms in each worker: each beat schedules the next from its own callback, without drift correction`,
    hiddenWindowBoundsMs: HIDDEN_WINDOW_BOUNDS_MS,
    trackProcessorBufferSize: "default",
    trials: records.map(trialReport),
  };
}
