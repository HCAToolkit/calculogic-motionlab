import type { FrameInfo } from "../capture/capturedFrame";

/**
 * One diagnostic session's measurement window and raw samples (issue #15,
 * docs/ARCHITECTURE.md "Perception benchmark diagnostics"). It owns no
 * measurement: frame timing comes from the source, handling timings from the
 * pipeline, recorder counts from the recorder. It decides which frames belong
 * to the window and keeps their samples, for one session only.
 */

/** Warm-up excluded from the window: a wall-clock interval (live) or a number of frames (replay, so every case measures the same frames). */
export type WarmUp = { readonly kind: "duration"; readonly ms: number } | { readonly kind: "frames"; readonly count: number };

export interface SessionPlan {
  readonly warmUp: WarmUp;
  /** Session length from its first frame, warm-up included. Null: until the source ends. */
  readonly durationMs: number | null;
}

export const LIVE_SESSION_PLAN: SessionPlan = { warmUp: { kind: "duration", ms: 5_000 }, durationMs: 60_000 };
export const REPLAY_SESSION_PLAN: SessionPlan = { warmUp: { kind: "frames", count: 30 }, durationMs: null };

/** The pipeline's timings for a processed frame (see FrameHandling). */
export interface FrameProcessingTimes {
  readonly inferenceMs: number;
  readonly perceptionMs: number;
  readonly measurementMs: number;
  readonly responsibilitiesMs: Readonly<Record<string, number>>;
  readonly handlingMs: number;
}

/** The recorder's counts after a frame was handled (structurally RecorderProgress). */
export interface RecorderCounts {
  readonly clipName: string;
  /** Accepted into the clip so far, committed or not. */
  readonly framesCaptured: number;
  readonly framesSkipped: number;
  readonly pendingWrites: number;
}

export interface SessionFrame {
  readonly frame: FrameInfo;
  /** Absent when the frame was delivered but not processed (the camera-delivery page). */
  readonly processing?: FrameProcessingTimes;
  /** The recorder's counts after this frame; null when nothing was recording. */
  readonly recorder?: RecorderCounts | null;
}

export type SessionPhase = "waiting" | "warm-up" | "measuring" | "complete";
export type SessionEnd = "duration" | "source-ended" | "cancelled";

export interface RecordingFinalization {
  readonly status: string;
  readonly framesCommitted: number;
  readonly framesSkipped: number;
  /** From the end of the window's source to the clip being finished. */
  readonly durationMs: number;
}

/** Everything a report needs, image-free. */
export interface SessionRecord {
  readonly plan: SessionPlan;
  readonly phase: SessionPhase;
  readonly endedBy: SessionEnd | null;
  readonly firstFrameIndex: number | null;
  readonly warmUpFrames: number;
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
  readonly delivered: number;
  readonly processed: number;
  readonly missed: number;
  readonly frameSizes: Readonly<Record<string, number>>;
  readonly samples: {
    readonly deliveryIntervalMs: readonly number[];
    /** Intervals between consecutive delivered frames with no missed frame between them. */
    readonly cadenceIntervalMs: readonly number[];
    readonly inferenceMs: readonly number[];
    readonly perceptionMs: readonly number[];
    readonly measurementMs: readonly number[];
    readonly responsibilitiesMs: Readonly<Record<string, readonly number[]>>;
    readonly handlingMs: readonly number[];
  };
  /** Recorder counts before the window's first frame and after its last; undefined when unknown. */
  readonly recorderBefore: RecorderCounts | null | undefined;
  readonly recorderAfter: RecorderCounts | null | undefined;
  readonly finalization: RecordingFinalization | null;
  readonly pageHiddenDuringWindow: boolean;
  readonly visibilityChanges: number;
}

export class BenchmarkSession {
  private currentPhase: SessionPhase = "waiting";
  private ended: SessionEnd | null = null;
  private startMs: number | null = null;
  private firstIndex: number | null = null;
  private seen = 0;
  private warmUpCount = 0;
  private windowStart: number | null = null;
  private windowEnd: number | null = null;
  private previousTimestampMs: number | null = null;
  private delivered = 0;
  private processed = 0;
  private missed = 0;
  private readonly sizes: Record<string, number> = {};
  private readonly deliveryIntervalMs: number[] = [];
  private readonly cadenceIntervalMs: number[] = [];
  private readonly inferenceMs: number[] = [];
  private readonly perceptionMs: number[] = [];
  private readonly measurementMs: number[] = [];
  private readonly responsibilitiesMs: Record<string, number[]> = {};
  private readonly handlingMs: number[] = [];
  private recorderBefore: RecorderCounts | null | undefined = undefined;
  private recorderAfter: RecorderCounts | null | undefined = undefined;
  private finalization: RecordingFinalization | null = null;
  private hidden = false;
  private hiddenDuringWindow = false;
  private visibilityChanges = 0;

  constructor(
    readonly plan: SessionPlan,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get phase(): SessionPhase {
    return this.currentPhase;
  }

  /** Time since the session's first frame, or 0 before it. */
  get elapsedMs(): number {
    if (this.startMs === null) return 0;
    return (this.windowEnd ?? this.now()) - this.startMs;
  }

  /** Frames counted in the window so far. */
  get framesInWindow(): number {
    return this.delivered;
  }

  /** Adds one delivered frame. Frames after the session completed are ignored. */
  addFrame({ frame, processing, recorder }: SessionFrame): void {
    if (this.currentPhase === "complete") return;
    const arrival = frame.timing.arrivalMs;
    if (this.startMs === null) {
      this.startMs = arrival;
      this.firstIndex = frame.index;
      this.currentPhase = "warm-up";
      if (this.plan.warmUp.kind === "duration") this.windowStart = arrival + this.plan.warmUp.ms;
    }

    const plannedEnd = this.plan.durationMs === null ? null : this.startMs + this.plan.durationMs;
    if (plannedEnd !== null && arrival >= plannedEnd) {
      this.complete("duration", plannedEnd);
      return;
    }

    const inWarmUp =
      this.plan.warmUp.kind === "duration" ? arrival < (this.windowStart as number) : this.seen < this.plan.warmUp.count;
    this.seen++;
    const interval = this.previousTimestampMs === null ? null : frame.timestampMs - this.previousTimestampMs;
    this.previousTimestampMs = frame.timestampMs;

    if (inWarmUp) {
      this.warmUpCount++;
      this.recorderBefore = recorder;
      return;
    }

    if (this.currentPhase === "warm-up") {
      this.currentPhase = "measuring";
      this.windowStart ??= arrival;
      if (this.hidden) this.hiddenDuringWindow = true;
    }

    this.delivered++;
    this.missed += frame.missedSincePrevious;
    const size = `${frame.width}x${frame.height}`;
    this.sizes[size] = (this.sizes[size] ?? 0) + 1;
    if (interval !== null) {
      this.deliveryIntervalMs.push(interval);
      if (frame.missedSincePrevious === 0) this.cadenceIntervalMs.push(interval);
    }
    if (processing) {
      this.processed++;
      this.inferenceMs.push(processing.inferenceMs);
      this.perceptionMs.push(processing.perceptionMs);
      this.measurementMs.push(processing.measurementMs);
      this.handlingMs.push(processing.handlingMs);
      for (const [name, ms] of Object.entries(processing.responsibilitiesMs)) {
        (this.responsibilitiesMs[name] ??= []).push(ms);
      }
    }
    this.recorderAfter = recorder;
  }

  /** Records the page's visibility; a hidden page is throttled by the browser. */
  noteVisibility(hidden: boolean): void {
    if (hidden !== this.hidden && this.currentPhase !== "waiting" && this.currentPhase !== "complete") this.visibilityChanges++;
    this.hidden = hidden;
    if (hidden && this.currentPhase === "measuring") this.hiddenDuringWindow = true;
  }

  /** Ends the session now (the source ended or it was cancelled). The planned end is never exceeded. */
  end(reason: Exclude<SessionEnd, "duration">): void {
    if (this.currentPhase === "complete") return;
    const plannedEnd = this.startMs === null || this.plan.durationMs === null ? null : this.startMs + this.plan.durationMs;
    const at = this.now();
    this.complete(plannedEnd !== null && at >= plannedEnd ? "duration" : reason, plannedEnd === null ? at : Math.min(at, plannedEnd));
  }

  /** Records how the clip being recorded during the session was finished, after the window. */
  noteRecordingFinished(finalization: RecordingFinalization): void {
    this.finalization = finalization;
  }

  get record(): SessionRecord {
    const responsibilitiesMs: Record<string, readonly number[]> = { ...this.responsibilitiesMs };
    return {
      plan: this.plan,
      phase: this.currentPhase,
      endedBy: this.ended,
      firstFrameIndex: this.firstIndex,
      warmUpFrames: this.warmUpCount,
      windowStartMs: this.windowStart,
      windowEndMs: this.windowEnd,
      delivered: this.delivered,
      processed: this.processed,
      missed: this.missed,
      frameSizes: { ...this.sizes },
      samples: {
        deliveryIntervalMs: [...this.deliveryIntervalMs],
        cadenceIntervalMs: [...this.cadenceIntervalMs],
        inferenceMs: [...this.inferenceMs],
        perceptionMs: [...this.perceptionMs],
        measurementMs: [...this.measurementMs],
        responsibilitiesMs,
        handlingMs: [...this.handlingMs],
      },
      recorderBefore: this.recorderBefore,
      recorderAfter: this.recorderAfter,
      finalization: this.finalization,
      pageHiddenDuringWindow: this.hiddenDuringWindow,
      visibilityChanges: this.visibilityChanges,
    };
  }

  private complete(reason: SessionEnd, at: number): void {
    this.currentPhase = "complete";
    this.ended = reason;
    this.windowEnd = at;
  }
}
