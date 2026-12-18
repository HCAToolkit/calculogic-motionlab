import type { NegotiatedVideoSettings } from "../capture/capturedFrame";
import { distribution, type Distribution } from "./distribution.logic";
import type { TrialPlan } from "./track-delivery-run.logic";
import type { ProcessorCounters } from "./track-frame-probe.logic";
import type {
  DeliveryPath,
  PageVisibility,
  PathArrival,
  TrialCondition,
  TrialEnd,
  TrialPaths,
  TrialPhaseName,
  TrialRecord,
  TrialTermination,
} from "./track-delivery-trial.logic";

/**
 * Experiment X1's summaries and report (docs/ARCHITECTURE.md, "X1 experiment
 * page"). Descriptive only: no threshold, no pass or fail. Offsets are from
 * the trial's start (camera start), in ms.
 */

const round = (value: number) => Math.round(value * 10) / 10;

/** A stretch without a frame on one path, inside one window. */
export interface Silence {
  /** "whole-window": no frame at all, an absence rather than sparse delivery. */
  readonly kind: "leading" | "between" | "trailing" | "whole-window";
  readonly startOffsetMs: number;
  readonly durationMs: number;
}

/** A silence of the continuous measured span, with every phase it overlaps, so a gap across a phase boundary stays one gap. */
export interface SpanningSilence extends Silence {
  readonly phases: readonly TrialPhaseName[];
}

export interface PathWindowSummary {
  readonly frames: number;
  /** Frames per second over the window; null for a window of no length. */
  readonly ratePerS: number | null;
  /** True when the window has no frame: an absence, not sparse delivery. */
  readonly absent: boolean;
  readonly arrivalIntervalMs: Distribution | null;
  /**
   * Intervals between the frames' own source times, only between consecutive
   * frames that both have one. Never computed from a synthesized timeline.
   */
  readonly sourceIntervalMs: Distribution | null;
  /** Frames with and without their own source time, so source intervals can be read against coverage. */
  readonly framesWithSourceTime: number;
  readonly framesWithoutSourceTime: number;
  /** From the window's start to its first frame (the whole window when absent). */
  readonly leadingSilenceMs: number;
  /** From the window's last frame to its end (the whole window when absent). */
  readonly trailingSilenceMs: number;
  readonly longestSilenceMs: number;
  /** The five longest silences, longest first. */
  readonly longestSilences: readonly Silence[];
}

/** The arrivals of [startMs, endMs). */
function within(arrivals: readonly PathArrival[], startMs: number, endMs: number): PathArrival[] {
  return arrivals.filter((a) => a.arrivalMs >= startMs && a.arrivalMs < endMs);
}

/** Every silence of a window, in time order. `originMs` is the trial start, for offsets. */
export function silencesOf(arrivalTimes: readonly number[], startMs: number, endMs: number, originMs: number): Silence[] {
  const offset = (ms: number) => round(ms - originMs);
  if (arrivalTimes.length === 0) return [{ kind: "whole-window", startOffsetMs: offset(startMs), durationMs: round(endMs - startMs) }];
  const silences: Silence[] = [{ kind: "leading", startOffsetMs: offset(startMs), durationMs: round(arrivalTimes[0]! - startMs) }];
  for (let i = 1; i < arrivalTimes.length; i++) {
    silences.push({ kind: "between", startOffsetMs: offset(arrivalTimes[i - 1]!), durationMs: round(arrivalTimes[i]! - arrivalTimes[i - 1]!) });
  }
  silences.push({ kind: "trailing", startOffsetMs: offset(arrivalTimes.at(-1)!), durationMs: round(endMs - arrivalTimes.at(-1)!) });
  return silences;
}

function intervals(values: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < values.length; i++) out.push(values[i]! - values[i - 1]!);
  return out;
}

/** Source intervals between consecutive frames that both have a source time. */
function sourceIntervals(arrivals: readonly PathArrival[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < arrivals.length; i++) {
    const previous = arrivals[i - 1]!.sourceMs;
    const current = arrivals[i]!.sourceMs;
    if (previous !== null && current !== null) out.push(current - previous);
  }
  return out;
}

export function summarizeWindow(arrivals: readonly PathArrival[], startMs: number, endMs: number, originMs: number): PathWindowSummary {
  const inWindow = within(arrivals, startMs, endMs);
  const times = inWindow.map((a) => a.arrivalMs);
  const silences = silencesOf(times, startMs, endMs, originMs);
  const durationMs = endMs - startMs;
  const longest = [...silences].sort((a, b) => b.durationMs - a.durationMs);
  return {
    frames: inWindow.length,
    ratePerS: durationMs > 0 ? round((inWindow.length * 1000) / durationMs) : null,
    absent: inWindow.length === 0,
    arrivalIntervalMs: distribution(intervals(times)),
    sourceIntervalMs: distribution(sourceIntervals(inWindow)),
    framesWithSourceTime: inWindow.filter((a) => a.sourceMs !== null).length,
    framesWithoutSourceTime: inWindow.filter((a) => a.sourceMs === null).length,
    leadingSilenceMs: silences[0]!.durationMs,
    trailingSilenceMs: silences.at(-1)!.durationMs,
    longestSilenceMs: longest[0]!.durationMs,
    longestSilences: longest.slice(0, 5),
  };
}

export interface PhaseReport {
  readonly name: Exclude<TrialPhaseName, "warm-up">;
  readonly startOffsetMs: number;
  readonly durationMs: number;
  /** False when the trial ended before the phase's planned end. */
  readonly complete: boolean;
  readonly presentation: PathWindowSummary;
  /** Null when the track path is unavailable. */
  readonly track: PathWindowSummary | null;
  readonly trackCountersAtEnd: ProcessorCounters | null;
}

/** A span during which the page reported itself hidden. */
export interface HiddenSpanReport {
  readonly startOffsetMs: number;
  readonly durationMs: number;
  /** True when the page was still hidden at the trial's end. */
  readonly openAtEnd: boolean;
  readonly presentation: { readonly frames: number; readonly longestSilenceMs: number };
  readonly track: { readonly frames: number; readonly longestSilenceMs: number } | null;
}

export interface RecoveryReport {
  /**
   * What the return is measured from: the condition's last change to visible
   * ("visibility"), else the operator's "I'm back" ("operator"); "none" when
   * there was neither (the visible condition, or a trial that ended first).
   */
  readonly basis: "visibility" | "operator" | "none";
  readonly returnOffsetMs: number | null;
  /** From the return to each path's first frame after it; null when no frame followed before the trial ended. */
  readonly presentationMs: number | null;
  readonly trackMs: number | null;
}

/**
 * Which basis the production source's timeline had on the measured
 * presentation frames. Only provenance: intervals use capture times
 * directly, so arrival fallback never stands in for a capture interval.
 */
export interface PresentationTimelineReport {
  readonly captureBasisFrames: number;
  readonly arrivalFallbackFrames: number;
  readonly provenance: "capture-only" | "arrival-fallback-only" | "mixed" | "no-frames";
}

export interface ContinuousPathSummary extends Omit<PathWindowSummary, "longestSilences"> {
  readonly longestSilences: readonly SpanningSilence[];
}

export interface MeasuredSpanReport {
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly presentation: ContinuousPathSummary;
  readonly track: ContinuousPathSummary | null;
}

export interface TrialReport {
  readonly condition: TrialCondition;
  readonly endedBy: TrialEnd | null;
  readonly error: string | null;
  /** What was observed for "camera-ended" or "path-ended" (the trial ended then); null otherwise. */
  readonly termination: TrialTermination | null;
  readonly durationMs: number | null;
  readonly paths: TrialPaths;
  readonly trackPath: TrialRecord["trackPath"];
  readonly trackProcessorBufferSize: "default";
  readonly presentationTimeline: PresentationTimelineReport;
  /** From the before phase's start to the trial's end (warm-up excluded), as one continuous span. */
  readonly measured: MeasuredSpanReport | null;
  readonly requested: TrialRecord["requested"];
  readonly negotiated: NegotiatedVideoSettings | null;
  readonly phases: readonly PhaseReport[];
  readonly visibility: {
    readonly initial: PageVisibility;
    readonly changes: readonly { readonly offsetMs: number; readonly state: PageVisibility }[];
  };
  readonly hiddenSpans: readonly HiddenSpanReport[];
  readonly operatorReturnOffsetMs: number | null;
  readonly recovery: RecoveryReport;
}

function firstAfter(arrivals: readonly PathArrival[], atMs: number, endMs: number): number | null {
  const next = arrivals.find((a) => a.arrivalMs >= atMs && a.arrivalMs < endMs);
  return next ? round(next.arrivalMs - atMs) : null;
}

export function recoveryOf(record: TrialRecord): RecoveryReport {
  const none: RecoveryReport = { basis: "none", returnOffsetMs: null, presentationMs: null, trackMs: null };
  const condition = record.phases.find((p) => p.name === "condition");
  const endMs = record.endedAtMs;
  if (!condition || endMs === null) return none;
  const conditionEnd = condition.endMs ?? endMs;
  const toVisible = record.visibilityChanges.filter((c) => c.state === "visible" && c.atMs >= condition.startMs && c.atMs <= conditionEnd).at(-1);
  const basis = toVisible ? "visibility" : record.operatorReturnMs !== null ? "operator" : "none";
  const returnMs = toVisible?.atMs ?? record.operatorReturnMs;
  if (basis === "none" || returnMs === null) return none;
  return {
    basis,
    returnOffsetMs: round(returnMs - record.startedAtMs),
    presentationMs: firstAfter(record.arrivals.presentation, returnMs, endMs),
    trackMs: record.trackPath === "available" ? firstAfter(record.arrivals.track, returnMs, endMs) : null,
  };
}

export function hiddenSpansOf(record: TrialRecord): HiddenSpanReport[] {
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
  const onPath = (arrivals: readonly PathArrival[], start: number, end: number) => {
    const summary = summarizeWindow(arrivals, start, end, record.startedAtMs);
    return { frames: summary.frames, longestSilenceMs: summary.longestSilenceMs };
  };
  return spans.map(({ start, end, open }) => ({
    startOffsetMs: round(start - record.startedAtMs),
    durationMs: round(end - start),
    openAtEnd: open,
    presentation: onPath(record.arrivals.presentation, start, end),
    track: record.trackPath === "available" ? onPath(record.arrivals.track, start, end) : null,
  }));
}

/** The phases a stretch [startMs, endMs] overlaps, warm-up excluded. */
function phasesOverlapping(record: TrialRecord, startMs: number, endMs: number, trialEndMs: number): TrialPhaseName[] {
  return record.phases
    .filter((p) => p.name !== "warm-up")
    .filter((p) => {
      const phaseEnd = p.endMs ?? trialEndMs;
      return startMs < phaseEnd && endMs > p.startMs;
    })
    .map((p) => p.name);
}

export function presentationTimelineOf(record: TrialRecord, startMs: number, endMs: number): PresentationTimelineReport {
  const frames = within(record.arrivals.presentation, startMs, endMs);
  const captureBasisFrames = frames.filter((a) => a.timelineBasis === "source-capture").length;
  const arrivalFallbackFrames = frames.filter((a) => a.timelineBasis === "callback-arrival").length;
  const provenance =
    frames.length === 0
      ? "no-frames"
      : arrivalFallbackFrames === 0
        ? "capture-only"
        : captureBasisFrames === 0
          ? "arrival-fallback-only"
          : "mixed";
  return { captureBasisFrames, arrivalFallbackFrames, provenance };
}

/**
 * The whole measured span as one window. Its silences are the same as the
 * phases' except that a gap crossing a phase boundary is one silence, with
 * the phases it spans.
 */
export function measuredSpanOf(record: TrialRecord): MeasuredSpanReport | null {
  const first = record.phases.find((p) => p.name === "before");
  const endMs = record.endedAtMs;
  if (!first || endMs === null) return null;
  const onPath = (arrivals: readonly PathArrival[]): ContinuousPathSummary => {
    const summary = summarizeWindow(arrivals, first.startMs, endMs, record.startedAtMs);
    return {
      ...summary,
      longestSilences: summary.longestSilences.map((silence) => {
        const startMs = record.startedAtMs + silence.startOffsetMs;
        return { ...silence, phases: phasesOverlapping(record, startMs, startMs + silence.durationMs, endMs) };
      }),
    };
  };
  return {
    startOffsetMs: round(first.startMs - record.startedAtMs),
    durationMs: round(endMs - first.startMs),
    presentation: onPath(record.arrivals.presentation),
    track: record.trackPath === "available" ? onPath(record.arrivals.track) : null,
  };
}

export function trialReport(record: TrialRecord, plan: TrialPlan): TrialReport {
  const endMs = record.endedAtMs ?? record.startedAtMs;
  const planned: Partial<Record<TrialPhaseName, number>> = {
    before: plan.beforeMs,
    after: plan.afterMs,
    ...(record.condition === "visible" ? { condition: plan.visibleConditionMs } : {}),
  };
  const phases: PhaseReport[] = [];
  for (const phase of record.phases) {
    if (phase.name === "warm-up") continue;
    const end = phase.endMs ?? endMs;
    const plannedMs = planned[phase.name];
    // A hidden condition ends when the operator returns; it is complete when they did.
    const complete =
      phase.name === "condition" && record.condition !== "visible"
        ? record.operatorReturnMs !== null
        : plannedMs !== undefined && end - phase.startMs >= plannedMs - 1;
    phases.push({
      name: phase.name,
      startOffsetMs: round(phase.startMs - record.startedAtMs),
      durationMs: round(end - phase.startMs),
      complete,
      presentation: summarizeWindow(record.arrivals.presentation, phase.startMs, end, record.startedAtMs),
      track: record.trackPath === "available" ? summarizeWindow(record.arrivals.track, phase.startMs, end, record.startedAtMs) : null,
      trackCountersAtEnd: phase.trackCountersAtEnd,
    });
  }
  return {
    condition: record.condition,
    endedBy: record.endedBy,
    error: record.error,
    termination: record.termination,
    durationMs: record.endedAtMs === null ? null : round(record.endedAtMs - record.startedAtMs),
    paths: record.paths,
    trackPath: record.trackPath,
    trackProcessorBufferSize: "default",
    presentationTimeline: presentationTimelineOf(record, record.phases.find((p) => p.name === "before")?.startMs ?? endMs, endMs),
    measured: measuredSpanOf(record),
    requested: record.requested,
    negotiated: record.negotiated,
    phases,
    visibility: {
      initial: record.initialVisibility,
      changes: record.visibilityChanges.map((c) => ({ offsetMs: round(c.atMs - record.startedAtMs), state: c.state })),
    },
    hiddenSpans: hiddenSpansOf(record),
    operatorReturnOffsetMs: record.operatorReturnMs === null ? null : round(record.operatorReturnMs - record.startedAtMs),
    recovery: recoveryOf(record),
  };
}

export const X1_REPORT_FORMAT = "motionlab.x1-track-delivery";

export interface X1Report {
  readonly format: typeof X1_REPORT_FORMAT;
  readonly version: 1;
  readonly createdAt: string;
  readonly userAgent: string;
  /** The operator's free-text note (revision, running applications). */
  readonly note: string;
  readonly plan: TrialPlan;
  readonly paths: Readonly<Record<DeliveryPath, string>>;
  readonly trials: readonly TrialReport[];
}

/** One self-contained report for every trial on the page. Derived values only: no images, landmarks or device identifiers. */
export function x1Report(records: readonly TrialRecord[], plan: TrialPlan, meta: { createdAt: string; userAgent: string; note: string }): X1Report {
  return {
    format: X1_REPORT_FORMAT,
    version: 1,
    createdAt: meta.createdAt,
    userAgent: meta.userAgent,
    note: meta.note,
    plan,
    paths: {
      presentation: "requestVideoFrameCallback on a video element (the production CameraFrameSource); source times are the callback's captureTime only",
      track: "MediaStreamTrackProcessor on the page, default buffer size, each frame closed at once",
    },
    trials: records.map((record) => trialReport(record, plan)),
  };
}
