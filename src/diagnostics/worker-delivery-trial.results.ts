import type { NegotiatedVideoSettings } from "../capture/capturedFrame";
import { summarizeWindow, type PathWindowSummary, type WindowArrival } from "./arrival-window.results";
import type { ProcessorCounters } from "./track-frame-probe.logic";
import type { WorkerCounterSample, WorkerPath, WorkerPathEnd } from "./worker-delivery-protocol.contracts";
import type { WorkerTrialPlan } from "./worker-delivery-run.logic";
import type {
  LifecycleEventType,
  PageVisibility,
  PathCleanup,
  PathDetection,
  PathSelection,
  PathStatus,
  PathStatusChange,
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

/** How many of the longest gaps are listed with what happened inside them. */
const LISTED_GAPS = 5;

/** The phases that are measured: "starting" and "warm-up" are not. */
const isMeasured = (name: WorkerTrialPhaseName) => name !== "starting" && name !== "warm-up";

/**
 * The worker's heartbeat in one window. A beat shows that the worker's timer
 * callback ran; a missing beat shows only that no callback was recorded. The
 * heartbeat is itself a timer, and timers can be throttled (X5), so a gap
 * doesn't establish that the worker was suspended.
 */
export interface HeartbeatSummary {
  readonly beats: number;
  /** The longest stretch without a beat, the window's edges included; the whole window when there was none. */
  readonly longestGapMs: number;
}

/** A gap between frames, with the heartbeats recorded strictly inside it. */
export interface FrameGapReport {
  readonly kind: "leading" | "between" | "trailing" | "whole-window";
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly heartbeatsWithin: number;
  /** The longest stretch without a beat inside the gap, its edges included. */
  readonly longestHeartbeatGapWithinMs: number;
}

/** A gap between heartbeats, with the frames recorded strictly inside it. */
export interface HeartbeatGapReport {
  readonly kind: "leading" | "between" | "trailing" | "whole-window";
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly framesWithin: number;
}

/**
 * One window of a path, as the worker measured it, limited to the path's
 * reading interval. The two gap lists say whether frame gaps and heartbeat
 * gaps overlap; the report draws no conclusion from them.
 */
export interface WorkerWindowSummary {
  /** "partial": the path read during only part of the window; the summary covers that part. */
  readonly coverage: "full" | "partial";
  readonly fromOffsetMs: number;
  readonly toOffsetMs: number;
  readonly frames: PathWindowSummary;
  readonly heartbeat: HeartbeatSummary;
  /** The longest frame gaps, longest first, with the heartbeats inside each. */
  readonly longestFrameGaps: readonly FrameGapReport[];
  /** The longest heartbeat gaps, longest first, with the frames inside each. */
  readonly longestHeartbeatGaps: readonly HeartbeatGapReport[];
}

/** A path's worker measurements on the page's clock, cut at the trial's end, with the interval during which it read. */
export interface PathTimeline {
  readonly arrivals: readonly WindowArrival[];
  readonly heartbeats: readonly number[];
  readonly counters: readonly WorkerCounterSample[];
  readonly readingStartMs: number;
  /** When the worker stopped reading, or the trial's end, whichever came first. */
  readonly readingEndMs: number;
}

/** Worker time → page time: add the worker's origin minus the page's. */
function offsetOf(record: WorkerTrialRecord, path: PathTrialRecord): number | null {
  return path.workerTimeOriginMs === null ? null : path.workerTimeOriginMs - record.pageTimeOriginMs;
}

/** Whether the page ever saw the path reading. A path that never read has no delivery to summarize. */
const everRead = (path: PathTrialRecord) => path.statusChanges.some((c) => c.status === "reading");

/**
 * The path's worker record on the page's clock, without anything measured
 * after the trial's end; null without a record, or when the path never read.
 */
export function pathTimeline(record: WorkerTrialRecord, path: PathTrialRecord): PathTimeline | null {
  const offset = offsetOf(record, path);
  const endMs = record.endedAtMs;
  const worker = path.workerRecord;
  if (!worker || offset === null || endMs === null || worker.readStartedMs === null || !everRead(path)) return null;
  const before = (ms: number) => ms < endMs;
  return {
    arrivals: worker.arrivals.map((a) => ({ arrivalMs: a.arrivalMs + offset, sourceMs: a.sourceMs })).filter((a) => before(a.arrivalMs)),
    heartbeats: worker.heartbeats.map((ms) => ms + offset).filter(before),
    counters: worker.counters.map((c) => ({ ...c, atMs: c.atMs + offset })).filter((c) => before(c.atMs)),
    readingStartMs: worker.readStartedMs + offset,
    readingEndMs: Math.min(worker.readEndedMs === null ? endMs : worker.readEndedMs + offset, endMs),
  };
}

interface RawGap {
  readonly kind: FrameGapReport["kind"];
  readonly startMs: number;
  readonly endMs: number;
}

/** The gaps of [startMs, endMs] around ascending times inside it, edges included. */
function gapsOf(times: readonly number[], startMs: number, endMs: number): RawGap[] {
  if (times.length === 0) return [{ kind: "whole-window", startMs, endMs }];
  const gaps: RawGap[] = [{ kind: "leading", startMs, endMs: times[0]! }];
  for (let i = 1; i < times.length; i++) gaps.push({ kind: "between", startMs: times[i - 1]!, endMs: times[i]! });
  gaps.push({ kind: "trailing", startMs: times.at(-1)!, endMs });
  return gaps;
}

const inside = (times: readonly number[], startMs: number, endMs: number) => times.filter((t) => t > startMs && t < endMs);
const inWindow = (times: readonly number[], startMs: number, endMs: number) => times.filter((t) => t >= startMs && t < endMs);
const longestOf = (gaps: readonly RawGap[]) => Math.max(...gaps.map((g) => g.endMs - g.startMs));
const longestFirst = (gaps: readonly RawGap[]) => [...gaps].sort((x, y) => y.endMs - y.startMs - (x.endMs - x.startMs)).slice(0, LISTED_GAPS);

export function heartbeatIn(heartbeats: readonly number[], startMs: number, endMs: number): HeartbeatSummary {
  const beats = inWindow(heartbeats, startMs, endMs);
  return { beats: beats.length, longestGapMs: round(longestOf(gapsOf(beats, startMs, endMs))) };
}

/** The longest frame gaps with the heartbeats inside them, and the longest heartbeat gaps with the frames inside them. */
export function gapOverlap(
  frameTimes: readonly number[],
  heartbeats: readonly number[],
  startMs: number,
  endMs: number,
  originMs: number,
): Pick<WorkerWindowSummary, "longestFrameGaps" | "longestHeartbeatGaps"> {
  const frames = inWindow(frameTimes, startMs, endMs);
  const beats = inWindow(heartbeats, startMs, endMs);
  return {
    longestFrameGaps: longestFirst(gapsOf(frames, startMs, endMs)).map((gap) => {
      const within = inside(beats, gap.startMs, gap.endMs);
      return {
        kind: gap.kind,
        startOffsetMs: round(gap.startMs - originMs),
        durationMs: round(gap.endMs - gap.startMs),
        heartbeatsWithin: within.length,
        longestHeartbeatGapWithinMs: round(longestOf(gapsOf(within, gap.startMs, gap.endMs))),
      };
    }),
    longestHeartbeatGaps: longestFirst(gapsOf(beats, startMs, endMs)).map((gap) => ({
      kind: gap.kind,
      startOffsetMs: round(gap.startMs - originMs),
      durationMs: round(gap.endMs - gap.startMs),
      framesWithin: inside(frames, gap.startMs, gap.endMs).length,
    })),
  };
}

/** The window limited to the path's reading interval; null when the path didn't read during it. */
function windowOf(timeline: PathTimeline, startMs: number, endMs: number, originMs: number): WorkerWindowSummary | null {
  const from = Math.max(startMs, timeline.readingStartMs);
  const to = Math.min(endMs, timeline.readingEndMs);
  if (to <= from) return null;
  return {
    coverage: from === startMs && to === endMs ? "full" : "partial",
    fromOffsetMs: round(from - originMs),
    toOffsetMs: round(to - originMs),
    frames: summarizeWindow(timeline.arrivals, from, to, originMs),
    heartbeat: heartbeatIn(timeline.heartbeats, from, to),
    ...gapOverlap(
      timeline.arrivals.map((a) => a.arrivalMs),
      timeline.heartbeats,
      from,
      to,
      originMs,
    ),
  };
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
  readonly name: Exclude<WorkerTrialPhaseName, "starting" | "warm-up">;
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
  /** Null when the path wasn't reading during the window. */
  readonly summary: WorkerWindowSummary | null;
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
  /** Null when the path wasn't reading during the span. */
  readonly whole: WorkerWindowSummary | null;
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

/**
 * What happened to the path's frame reading within the trial (the outcome),
 * apart from when the page learned it, how its worker was released and
 * whether its record was retrieved:
 * - "read-until-end": the worker's record shows it was still reading at the trial's end;
 * - "stream-ended", "failed", "unavailable": a final status the page received,
 *   or, for a path the page last saw reading, the worker's record showing its
 *   reading ended that way before the trial's end;
 * - "reading-unconfirmed": the page last saw it reading and no record confirms what followed;
 * - "detecting-at-end": the trial ended during the path's startup.
 */
export type PathOutcome = "read-until-end" | "stream-ended" | "failed" | "unavailable" | "reading-unconfirmed" | "detecting-at-end";

/** Where the outcome comes from: the page's live status, or the worker's retrieved record. */
export type OutcomeEvidence = "page-status" | "worker-record";

/** A status change. `offsetMs` is when the page learned it; `workerOffsetMs`, for a worker's report, when it happened in the worker. */
export interface StatusChangeReport {
  readonly offsetMs: number;
  /** The worker's own time, converted to the page's clock with the time origins; absent for what the page established itself. */
  readonly workerOffsetMs?: number;
  readonly status: PathStatus;
  readonly reason?: UnavailableReason;
  readonly error?: string;
}

export interface PathReport {
  readonly path: WorkerPath;
  readonly outcome: PathOutcome;
  readonly outcomeEvidence: OutcomeEvidence;
  /** The live status the page had learned when the trial ended; a worker's report may have been on its way. */
  readonly pageStatusAtEnd: PathStatus;
  readonly detection: PathDetection;
  /** The failed startup step; null when startup succeeded or hadn't settled. */
  readonly unavailableReason: UnavailableReason | null;
  readonly statusChanges: readonly StatusChangeReport[];
  /** Reports that arrived after the outcome was final (for example a late "reading"), never applied. */
  readonly ignoredStatusReports: readonly StatusChangeReport[];
  /**
   * When the worker's reader started and stopped, from its record, on the
   * worker's clock converted to the page's; null without a record or when it
   * never read. `endedOffsetMs` is null when it read until the trial's end.
   */
  readonly reading: { readonly startedOffsetMs: number; readonly endedOffsetMs: number | null; readonly clock: "worker, converted with the time origins" } | null;
  /** How the worker was released; null only for a record still being collected. */
  readonly cleanup: PathCleanup | null;
  /** Whether the worker's record was retrieved. Retrieval says nothing about the outcome. */
  readonly record: "received" | "not-received" | "not-requested";
  /** How the worker said its reading ended, and its error, from its record. */
  readonly workerEnd: WorkerPathEnd | null;
  readonly workerError: string | null;
  readonly clockChecks: readonly ClockCheckReport[];
  /**
   * From the before phase's start to the trial's end. This and the summaries
   * below exist only for a path that read and whose record was retrieved,
   * and cover only its reading interval: a path that never read has no
   * delivery to summarize, not a delivery stall. Null otherwise.
   */
  readonly measured: WorkerWindowSummary | null;
  readonly phases: readonly { readonly name: PhaseReport["name"]; readonly summary: WorkerWindowSummary | null }[];
  /** One per page hidden span, in the same order as the trial's. */
  readonly hiddenSpans: readonly HiddenSpanPathReport[];
  /** From the return to the path's first frame and first heartbeat after it; null when none followed before the end. */
  readonly recovery: { readonly framesMs: number | null; readonly heartbeatMs: number | null };
  readonly counters: CountersReport | null;
}

/**
 * The outcome from the evidence. A final status the page received stands. For
 * a path the page last saw reading, the worker's record decides: a stream end
 * or failure before the trial's end (converted to the page's clock) is the
 * outcome, even if its report reached the page only afterwards. Without the
 * record, or without the worker's clock, nothing confirms what followed.
 */
function outcomeOf(path: PathTrialRecord, offset: number | null, endMs: number): { outcome: PathOutcome; evidence: OutcomeEvidence } {
  const status = path.statusChanges.at(-1)!.status;
  if (status === "detecting") return { outcome: "detecting-at-end", evidence: "page-status" };
  if (status !== "reading") return { outcome: status, evidence: "page-status" };
  const worker = path.workerRecord;
  if (!worker || offset === null) return { outcome: "reading-unconfirmed", evidence: "page-status" };
  const endedEarly = worker.end !== null && worker.end !== "finished" && worker.readEndedMs !== null && worker.readEndedMs + offset < endMs;
  return { outcome: endedEarly ? worker.end! : "read-until-end", evidence: "worker-record" };
}

function pathReport(record: WorkerTrialRecord, path: PathTrialRecord): PathReport {
  const timeline = pathTimeline(record, path);
  const offset = offsetOf(record, path);
  const endMs = record.endedAtMs ?? record.startedAtMs;
  const origin = record.startedAtMs;
  const measuredPhases = record.phases.filter((p) => isMeasured(p.name));
  const { returnMs } = recoveryOf(record);
  const statusReport = ({ atMs, workerAtMs, ...change }: PathStatusChange): StatusChangeReport => ({
    offsetMs: round(atMs - origin),
    ...(workerAtMs !== undefined && offset !== null ? { workerOffsetMs: round(workerAtMs + offset - origin) } : {}),
    ...change,
  });
  const worker = path.workerRecord;
  const outcome = outcomeOf(path, offset, endMs);
  const asked = path.cleanup === "acknowledged" || path.cleanup === "forced-after-timeout";
  const firstAfterReturn = (times: readonly number[]) =>
    returnMs !== null && returnMs >= timeline!.readingStartMs && returnMs < timeline!.readingEndMs ? firstAfter(times, returnMs) : null;
  return {
    path: path.path,
    outcome: outcome.outcome,
    outcomeEvidence: outcome.evidence,
    pageStatusAtEnd: path.statusChanges.at(-1)!.status,
    detection: path.detection,
    unavailableReason: path.detection.reason,
    statusChanges: path.statusChanges.map(statusReport),
    ignoredStatusReports: path.ignoredStatusReports.map(statusReport),
    reading:
      worker && worker.readStartedMs !== null && offset !== null
        ? {
            startedOffsetMs: round(worker.readStartedMs + offset - origin),
            endedOffsetMs: worker.readEndedMs === null || worker.readEndedMs + offset >= endMs ? null : round(worker.readEndedMs + offset - origin),
            clock: "worker, converted with the time origins",
          }
        : null,
    cleanup: path.cleanup,
    record: worker ? "received" : asked ? "not-received" : "not-requested",
    workerEnd: worker?.end ?? null,
    workerError: worker?.error ?? null,
    clockChecks: clockChecksOf(record, path),
    measured: timeline && measuredPhases[0] ? windowOf(timeline, measuredPhases[0].startMs, endMs, origin) : null,
    phases: timeline ? measuredPhases.map((p) => ({ name: p.name as PhaseReport["name"], summary: windowOf(timeline, p.startMs, p.endMs ?? endMs, origin) })) : [],
    hiddenSpans: timeline
      ? hiddenSpansOf(record).map((span) => ({
          whole: windowOf(timeline, span.startMs, span.endMs, origin),
          sinceHiding: sinceHidingWindows(timeline, span, origin),
        }))
      : [],
    recovery: {
      framesMs: timeline ? firstAfterReturn(timeline.arrivals.map((a) => a.arrivalMs)) : null,
      heartbeatMs: timeline ? firstAfterReturn(timeline.heartbeats) : null,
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
  const measured = record.phases.filter((p) => isMeasured(p.name));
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
