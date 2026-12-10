import type { SourceConditions } from "../capture/capturedFrame";
import type { SessionRecord } from "./perception-benchmark.logic";

/** Summary of a set of samples in milliseconds. Percentiles use the nearest rank. */
export interface Distribution {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
}

/** What the session ran on and with, as the app saw it at the session's first frame. */
export interface RunConfiguration {
  /** "camera-delivery-only" is case A0: frames delivered, nothing processed or previewed. */
  readonly source: "camera" | "replay" | "camera-delivery-only";
  readonly sourceConditions: SourceConditions | null;
  readonly delegate: string | null;
  readonly faceBlendshapes: boolean | null;
  readonly recording: boolean;
  readonly vmcOutput: string;
  /** The viewer's display options; null where there is no viewer (case A0). */
  readonly viewer: { readonly privacyMode: string; readonly faceMesh: boolean } | null;
  /** The pipeline listeners subscribed at the first frame, by responsibility. */
  readonly responsibilities: readonly string[];
  readonly provider: {
    readonly model: string;
    readonly runtimeVersion: string | null;
    readonly modelSha256: string | null;
    readonly modelVerification: string | null;
  } | null;
}

/** Free text the owner enters; kept apart from the measured run conditions. */
export interface ReportAnnotation {
  readonly label: string;
  readonly note: string;
}

export interface ReportContext {
  readonly createdAt: string;
  readonly userAgent: string;
  readonly annotation: ReportAnnotation;
  readonly run: RunConfiguration;
}

/**
 * The recorder's activity during the window. Counts are differences of the
 * recorder's counters between the window's edges: admission to the
 * persistence queue, not final retention (see the report's finalization).
 */
export type RecorderWindow =
  | { readonly coverage: "not-recording" }
  /** Recording started, stopped or changed clips during the window, or wasn't offered every window frame: its counts don't describe the window. */
  | { readonly coverage: "partial" }
  | {
      readonly coverage: "whole-window";
      readonly clipName: string;
      /** Window frames offered to the recorder (measured at submission). */
      readonly submitted: number;
      /** Admitted to the persistence queue during the window. */
      readonly accepted: number;
      /** Not admitted during the window (the backlog was full). */
      readonly skipped: number;
      /** Whether accepted + skipped equals submitted. */
      readonly reconciled: boolean;
      /**
       * The recorder's pending writes after the window's last frame. Recorder-wide:
       * it may include frames accepted before the window. They commit or are
       * abandoned while the clip finishes.
       */
      readonly recorderPendingAfterWindow: number;
    };

/**
 * - "completed": the planned measurement finished, with window frames (live:
 *   the duration elapsed; replay: every frame of the clip was seen, from its first);
 * - "ended-early": the source stopped normally before that (the camera stopped
 *   before the duration; a replay stopped before its last frame);
 * - "insufficient-measurement": the session ended by its duration or its
 *   source with no frame after warm-up, so nothing was measured;
 * - "cancelled", "source-failed", "source-mismatch": as the session ended;
 * - "in-progress": the session hasn't ended.
 */
export type SessionOutcome =
  | "completed"
  | "ended-early"
  | "insufficient-measurement"
  | "cancelled"
  | "source-failed"
  | "source-mismatch"
  | "in-progress";

export interface PerceptionBenchmarkReport {
  readonly kind: "motionlab-perception-benchmark";
  readonly version: 1;
  /** "preliminary" while the session is running or its clip is still being finished: copy again once final. */
  readonly status: "final" | "preliminary";
  readonly createdAt: string;
  readonly annotation: ReportAnnotation;
  readonly userAgent: string;
  readonly run: RunConfiguration;
  /** Run settings that changed after the first frame. Empty for a comparable run. */
  readonly configurationChanges: SessionRecord["configurationChanges"];
  readonly window: {
    readonly plan: SessionRecord["plan"];
    readonly outcome: SessionOutcome;
    readonly endedBy: SessionRecord["endedBy"];
    readonly firstFrameIndex: number | null;
    readonly sourceFramesSeen: number;
    readonly expectedSourceFrames: number | null;
    readonly warmUpFrames: number;
    readonly measuredDurationMs: number;
    readonly pageHiddenDuringWindow: boolean;
    readonly visibilityChanges: number;
  };
  readonly frames: {
    readonly delivered: number;
    readonly processed: number;
    readonly missed: number;
    /** Delivered plus the misses the browser reported: what the source presented, as far as it reports. Not a count of camera exposures. */
    readonly accountedSource: number;
    readonly deliveredPerSecond: number | null;
    readonly processedPerSecond: number | null;
    readonly accountedSourcePerSecond: number | null;
    readonly processedShareOfAccounted: number | null;
    /** Delivered frame dimensions ("WxH") and how many frames had each. */
    readonly sizes: Readonly<Record<string, number>>;
  };
  readonly timings: {
    /** Between source timestamps: the source's timeline (for replay, the recorded timeline, whatever the pacing). */
    readonly sourceIntervalMs: Distribution | null;
    /** Between arrivals in the app: actual camera callback or replay delivery. */
    readonly arrivalIntervalMs: Distribution | null;
    /** Source intervals with no missed frame between. */
    readonly cadenceIntervalMs: Distribution | null;
    readonly inferenceMs: Distribution | null;
    readonly perceptionMs: Distribution | null;
    readonly measurementMs: Distribution | null;
    readonly responsibilitiesMs: Readonly<Record<string, Distribution | null>>;
    readonly handlingMs: Distribution | null;
  };
  readonly recorder: RecorderWindow;
  /**
   * How each clip recorded during the window was finished, one entry per
   * clip. Whole-clip scope, not the window. Empty when nothing was recording
   * during the window. "pending" makes the report preliminary; "unavailable"
   * means no result could be attributed.
   */
  readonly recordingFinalizations: SessionRecord["finalizations"];
}

const round = (value: number) => Math.round(value * 100) / 100;

export function distribution(samples: readonly number[]): Distribution | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
  return {
    count: sorted.length,
    min: round(sorted[0]!),
    p50: round(rank(0.5)),
    p95: round(rank(0.95)),
    max: round(sorted[sorted.length - 1]!),
    mean: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
  };
}

/** The window's duration: never negative, zero when it never opened. */
export function measuredDurationMs(record: SessionRecord): number {
  if (record.windowStartMs === null || record.windowEndMs === null) return 0;
  return Math.max(0, record.windowEndMs - record.windowStartMs);
}

export function recorderWindow(record: SessionRecord): RecorderWindow {
  const { before, after, submitted, framesByClip } = record.recorder;
  const clips = Object.keys(framesByClip);
  if (!before && !after && clips.length === 0) return { coverage: "not-recording" };
  if (!before || !after || before.clipName !== after.clipName) return { coverage: "partial" };
  // Every window frame was handled with this clip's recorder and offered to it.
  const whole = clips.length === 1 && framesByClip[after.clipName] === record.delivered && submitted === record.delivered;
  if (!whole) return { coverage: "partial" };
  const accepted = after.framesCaptured - before.framesCaptured;
  const skipped = after.framesSkipped - before.framesSkipped;
  return {
    coverage: "whole-window",
    clipName: after.clipName,
    submitted,
    accepted,
    skipped,
    reconciled: accepted + skipped === submitted,
    recorderPendingAfterWindow: after.pendingWrites,
  };
}

/** Whether the session saw its source's whole expected frame sequence, from the first frame. */
function exhaustedSource(record: SessionRecord): boolean {
  return (
    record.expectedSourceFrames !== null &&
    record.firstFrameIndex === 0 &&
    record.sourceFramesSeen === record.expectedSourceFrames
  );
}

export function sessionOutcome(record: SessionRecord): SessionOutcome {
  switch (record.endedBy) {
    case null:
      return "in-progress";
    case "duration":
      return record.delivered === 0 ? "insufficient-measurement" : "completed";
    case "source-ended":
      if (record.delivered === 0) return "insufficient-measurement";
      // A replay ends normally both when it runs out and when it is stopped; only the first completes it.
      return record.plan.durationMs === null && exhaustedSource(record) ? "completed" : "ended-early";
    default:
      return record.endedBy;
  }
}

export function perceptionBenchmarkReport(record: SessionRecord, context: ReportContext): PerceptionBenchmarkReport {
  const durationMs = measuredDurationMs(record);
  const perSecond = (count: number) => (durationMs > 0 ? round(count / (durationMs / 1000)) : null);
  const accountedSource = record.delivered + record.missed;
  const responsibilitiesMs: Record<string, Distribution | null> = {};
  for (const [name, samples] of Object.entries(record.samples.responsibilitiesMs)) responsibilitiesMs[name] = distribution(samples);
  const preliminary = record.phase !== "complete" || record.finalizations.some((f) => f.state === "pending");

  return {
    kind: "motionlab-perception-benchmark",
    version: 1,
    status: preliminary ? "preliminary" : "final",
    createdAt: context.createdAt,
    annotation: context.annotation,
    userAgent: context.userAgent,
    run: context.run,
    configurationChanges: record.configurationChanges,
    window: {
      plan: record.plan,
      outcome: sessionOutcome(record),
      endedBy: record.endedBy,
      firstFrameIndex: record.firstFrameIndex,
      sourceFramesSeen: record.sourceFramesSeen,
      expectedSourceFrames: record.expectedSourceFrames,
      warmUpFrames: record.warmUpFrames,
      measuredDurationMs: round(durationMs),
      pageHiddenDuringWindow: record.pageHiddenDuringWindow,
      visibilityChanges: record.visibilityChanges,
    },
    frames: {
      delivered: record.delivered,
      processed: record.processed,
      missed: record.missed,
      accountedSource,
      deliveredPerSecond: perSecond(record.delivered),
      processedPerSecond: perSecond(record.processed),
      accountedSourcePerSecond: perSecond(accountedSource),
      processedShareOfAccounted: accountedSource > 0 ? round(record.processed / accountedSource) : null,
      sizes: record.frameSizes,
    },
    timings: {
      sourceIntervalMs: distribution(record.samples.sourceIntervalMs),
      arrivalIntervalMs: distribution(record.samples.arrivalIntervalMs),
      cadenceIntervalMs: distribution(record.samples.cadenceIntervalMs),
      inferenceMs: distribution(record.samples.inferenceMs),
      perceptionMs: distribution(record.samples.perceptionMs),
      measurementMs: distribution(record.samples.measurementMs),
      responsibilitiesMs,
      handlingMs: distribution(record.samples.handlingMs),
    },
    recorder: recorderWindow(record),
    recordingFinalizations: record.finalizations,
  };
}
