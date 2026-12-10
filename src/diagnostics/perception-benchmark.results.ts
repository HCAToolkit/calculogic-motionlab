import type { SourceConditions } from "../capture/capturedFrame";
import type { RecorderCounts, RecordingFinalization, SessionRecord } from "./perception-benchmark.logic";

/** Summary of a set of samples in milliseconds. Percentiles use the nearest rank. */
export interface Distribution {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
}

/** What the session ran on and with, as the app saw it when the session started. */
export interface RunConfiguration {
  /** "camera-delivery-only" is case A0: frames delivered, nothing processed. */
  readonly source: "camera" | "replay" | "camera-delivery-only";
  readonly sourceConditions: SourceConditions | null;
  readonly delegate: string | null;
  readonly faceBlendshapes: boolean | null;
  readonly recording: boolean;
  readonly vmcOutput: string;
  /** The pipeline listeners subscribed when the session started, by responsibility. */
  readonly responsibilities: readonly string[];
  readonly provider: {
    readonly model: string;
    readonly runtimeVersion: string | null;
    readonly modelSha256: string | null;
    readonly modelVerification: string | null;
  } | null;
}

export interface ReportContext {
  readonly createdAt: string;
  readonly userAgent: string;
  readonly label: string;
  readonly note: string;
  readonly run: RunConfiguration;
}

export type RecorderWindow =
  | { readonly coverage: "not-recording" }
  /** Recording started, stopped or changed clips during the window: its counts don't describe the window. */
  | { readonly coverage: "partial" }
  | {
      readonly coverage: "whole-window";
      readonly clipName: string;
      /** Frames submitted to the recorder in the window: accepted plus skipped. */
      readonly submitted: number;
      readonly accepted: number;
      readonly skipped: number;
      /** Accepted but not yet committed when the window ended. Not skipped: they commit while the clip finishes. */
      readonly pendingAtWindowEnd: number;
    };

export interface PerceptionBenchmarkReport {
  readonly kind: "motionlab-perception-benchmark";
  readonly version: 1;
  readonly createdAt: string;
  readonly label: string;
  readonly note: string;
  readonly userAgent: string;
  readonly run: RunConfiguration;
  readonly window: {
    readonly plan: SessionRecord["plan"];
    readonly complete: boolean;
    readonly endedBy: SessionRecord["endedBy"];
    readonly firstFrameIndex: number | null;
    readonly warmUpFrames: number;
    readonly measuredDurationMs: number;
    readonly pageHiddenDuringWindow: boolean;
    readonly visibilityChanges: number;
  };
  readonly frames: {
    readonly delivered: number;
    readonly processed: number;
    readonly missed: number;
    /** Delivered plus missed: what the source presented, as far as it reports. */
    readonly accountedSource: number;
    readonly deliveredPerSecond: number | null;
    readonly processedPerSecond: number | null;
    readonly accountedSourcePerSecond: number | null;
    readonly processedShareOfAccounted: number | null;
    /** Delivered frame dimensions ("WxH") and how many frames had each. */
    readonly sizes: Readonly<Record<string, number>>;
  };
  readonly timings: {
    readonly deliveryIntervalMs: Distribution | null;
    readonly cadenceIntervalMs: Distribution | null;
    readonly inferenceMs: Distribution | null;
    readonly perceptionMs: Distribution | null;
    readonly measurementMs: Distribution | null;
    readonly responsibilitiesMs: Readonly<Record<string, Distribution | null>>;
    readonly handlingMs: Distribution | null;
  };
  readonly recorder: RecorderWindow;
  readonly recordingFinalization: RecordingFinalization | null;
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

export function recorderWindow(before: RecorderCounts | null | undefined, after: RecorderCounts | null | undefined): RecorderWindow {
  if (!before && !after) return { coverage: "not-recording" };
  if (!before || !after || before.clipName !== after.clipName) return { coverage: "partial" };
  const accepted = after.framesCaptured - before.framesCaptured;
  const skipped = after.framesSkipped - before.framesSkipped;
  return {
    coverage: "whole-window",
    clipName: after.clipName,
    submitted: accepted + skipped,
    accepted,
    skipped,
    pendingAtWindowEnd: after.pendingWrites,
  };
}

export function perceptionBenchmarkReport(record: SessionRecord, context: ReportContext): PerceptionBenchmarkReport {
  const durationMs = measuredDurationMs(record);
  const perSecond = (count: number) => (durationMs > 0 ? round(count / (durationMs / 1000)) : null);
  const accountedSource = record.delivered + record.missed;
  const responsibilitiesMs: Record<string, Distribution | null> = {};
  for (const [name, samples] of Object.entries(record.samples.responsibilitiesMs)) responsibilitiesMs[name] = distribution(samples);

  return {
    kind: "motionlab-perception-benchmark",
    version: 1,
    createdAt: context.createdAt,
    label: context.label,
    note: context.note,
    userAgent: context.userAgent,
    run: context.run,
    window: {
      plan: record.plan,
      complete: record.phase === "complete",
      endedBy: record.endedBy,
      firstFrameIndex: record.firstFrameIndex,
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
      deliveryIntervalMs: distribution(record.samples.deliveryIntervalMs),
      cadenceIntervalMs: distribution(record.samples.cadenceIntervalMs),
      inferenceMs: distribution(record.samples.inferenceMs),
      perceptionMs: distribution(record.samples.perceptionMs),
      measurementMs: distribution(record.samples.measurementMs),
      responsibilitiesMs,
      handlingMs: distribution(record.samples.handlingMs),
    },
    recorder: recorderWindow(record.recorderBefore, record.recorderAfter),
    recordingFinalization: record.finalization,
  };
}
