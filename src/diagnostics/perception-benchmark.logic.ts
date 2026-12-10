import type { FrameInfo } from "../capture/capturedFrame";

/**
 * One diagnostic session's measurement window and raw samples (issue #15,
 * docs/ARCHITECTURE.md "Perception benchmark diagnostics"). It owns no
 * measurement: frame timing comes from the source, handling timings from the
 * pipeline, recorder counts from the recorder. It decides which frames belong
 * to the window and keeps their samples, for one session only.
 *
 * All times are on one clock: the session's `now`, which must be the clock of
 * the sources' `timing.arrivalMs` (performance.now() in the browser).
 */

/** Warm-up excluded from the window: a wall-clock interval (live) or a number of frames (replay, so every case measures the same frames). */
export type WarmUp = { readonly kind: "duration"; readonly ms: number } | { readonly kind: "frames"; readonly count: number };

export interface SessionPlan {
  /** Which kind of source the plan measures; a session given another kind ends as "source-mismatch". */
  readonly source: "camera" | "replay";
  readonly warmUp: WarmUp;
  /** Session length from its first frame, warm-up included, enforced by a deadline. Null: until the source ends. */
  readonly durationMs: number | null;
}

export const LIVE_SESSION_PLAN: SessionPlan = { source: "camera", warmUp: { kind: "duration", ms: 5_000 }, durationMs: 60_000 };
export const REPLAY_SESSION_PLAN: SessionPlan = { source: "replay", warmUp: { kind: "frames", count: 30 }, durationMs: null };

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
  /** Accepted into the persistence queue so far, committed or not. */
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
  /** Whether this frame was offered to the recorder (its submission listener ran). */
  readonly submittedToRecorder?: boolean;
}

export type SessionPhase = "waiting" | "warm-up" | "measuring" | "complete";

/**
 * Why a session ended:
 * - "duration": its planned duration elapsed (by its deadline or a later frame);
 * - "source-ended": the source stopped normally (a replay reaching its end, or the user stopping the camera);
 * - "source-failed": the source stopped with an error;
 * - "source-mismatch": the source that ran is not the kind the plan measures;
 * - "cancelled": the user cancelled it.
 */
export type SessionEnd = "duration" | "source-ended" | "source-failed" | "source-mismatch" | "cancelled";

/**
 * How a clip recorded during the window was finished. Describes the whole
 * clip, not the window. "unavailable": the session holds no result for the
 * clip and it was no longer recording or finishing when the session ended, so
 * its result can't be attributed; never presented as finished.
 */
export type RecordingFinalization =
  | { readonly state: "pending"; readonly clipName: string }
  | { readonly state: "unavailable"; readonly clipName: string }
  | {
      readonly state: "finished";
      readonly clipName: string;
      readonly status: string;
      /** Frames in the saved clip, with their observations. */
      readonly framesCommitted: number;
      /** Frames never admitted (the backlog was full). */
      readonly framesSkipped: number;
      /** Frames admitted but not in the saved clip (after a write failure). */
      readonly framesAbandoned: number;
      /** From the recording being stopped to the clip being finished. */
      readonly durationMs: number;
    }
  | { readonly state: "failed"; readonly clipName: string; readonly error: string; readonly durationMs: number };

/** A run setting that changed after the session's first frame, and the phase it changed in. */
export interface ConfigurationChange {
  readonly setting: string;
  readonly phase: SessionPhase;
}

/** Everything a report needs, image-free. */
export interface SessionRecord {
  readonly plan: SessionPlan;
  readonly phase: SessionPhase;
  readonly endedBy: SessionEnd | null;
  readonly firstFrameIndex: number | null;
  /** Frames the session saw from its source, warm-up and window (not frames after it completed). */
  readonly sourceFramesSeen: number;
  /** How many frames the source should deliver in full (a replay's clip length); null when the source has no fixed length or didn't say. */
  readonly expectedSourceFrames: number | null;
  readonly warmUpFrames: number;
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
  readonly delivered: number;
  readonly processed: number;
  readonly missed: number;
  readonly frameSizes: Readonly<Record<string, number>>;
  readonly samples: {
    /** Intervals between consecutive frames' source timestamps: the source's timeline (for replay, the recorded one). */
    readonly sourceIntervalMs: readonly number[];
    /** Intervals between consecutive frames' arrival in the app: actual callback or replay delivery. */
    readonly arrivalIntervalMs: readonly number[];
    /** Source intervals between consecutive frames with no missed frame between them. */
    readonly cadenceIntervalMs: readonly number[];
    readonly inferenceMs: readonly number[];
    readonly perceptionMs: readonly number[];
    readonly measurementMs: readonly number[];
    readonly responsibilitiesMs: Readonly<Record<string, readonly number[]>>;
    readonly handlingMs: readonly number[];
  };
  readonly recorder: {
    /** Counts after the last warm-up frame; null when nothing was recording then, undefined without a warm-up frame. */
    readonly before: RecorderCounts | null | undefined;
    /** Counts after the window's last frame; undefined before the window opened. */
    readonly after: RecorderCounts | null | undefined;
    /** Window frames offered to the recorder. */
    readonly submitted: number;
    /** Window frames handled while a recorder was active, by clip name. */
    readonly framesByClip: Readonly<Record<string, number>>;
  };
  /**
   * One entry per clip with window frames, in the order they were first
   * recorded. Before the session completes, a clip with no result yet is
   * "pending"; after, it stays "pending" only if its owner said the clip was
   * still recording or finishing (settleFinalizations), otherwise "unavailable".
   */
  readonly finalizations: readonly RecordingFinalization[];
  readonly configurationChanges: readonly ConfigurationChange[];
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
  private previous: { timestampMs: number; arrivalMs: number } | null = null;
  private delivered = 0;
  private processed = 0;
  private missed = 0;
  private readonly sizes: Record<string, number> = {};
  private readonly sourceIntervalMs: number[] = [];
  private readonly arrivalIntervalMs: number[] = [];
  private readonly cadenceIntervalMs: number[] = [];
  private readonly inferenceMs: number[] = [];
  private readonly perceptionMs: number[] = [];
  private readonly measurementMs: number[] = [];
  private readonly responsibilitiesMs: Record<string, number[]> = {};
  private readonly handlingMs: number[] = [];
  private recorderBefore: RecorderCounts | null | undefined = undefined;
  private recorderAfter: RecorderCounts | null | undefined = undefined;
  private submitted = 0;
  private readonly framesByClip: Record<string, number> = {};
  private expectedFrames: number | null = null;
  /** Results for every clip a frame of this session was recorded into, whenever they arrived. */
  private readonly clipResults = new Map<string, RecordingFinalization>();
  private readonly clipsSeen = new Set<string>();
  private readonly changes: ConfigurationChange[] = [];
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

  /** When the planned duration ends, on the session clock; null before the first frame or without a duration. */
  get plannedEndMs(): number | null {
    return this.startMs === null || this.plan.durationMs === null ? null : this.startMs + this.plan.durationMs;
  }

  /** The clips with window frames, in the order they were first recorded. */
  get windowClips(): readonly string[] {
    return Object.keys(this.framesByClip);
  }

  /** Adds one delivered frame. Frames after the session completed are ignored. */
  addFrame({ frame, processing, recorder, submittedToRecorder }: SessionFrame): void {
    if (this.currentPhase === "complete") return;
    const arrival = frame.timing.arrivalMs;
    if (this.startMs === null) {
      this.startMs = arrival;
      this.firstIndex = frame.index;
      this.currentPhase = "warm-up";
      if (this.plan.warmUp.kind === "duration") this.windowStart = arrival + this.plan.warmUp.ms;
    }

    const plannedEnd = this.plannedEndMs;
    if (plannedEnd !== null && arrival >= plannedEnd) {
      this.complete("duration", plannedEnd);
      return;
    }

    const inWarmUp =
      this.plan.warmUp.kind === "duration" ? arrival < (this.windowStart as number) : this.seen < this.plan.warmUp.count;
    this.seen++;
    if (recorder) this.clipsSeen.add(recorder.clipName);
    const previous = this.previous;
    this.previous = { timestampMs: frame.timestampMs, arrivalMs: arrival };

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
    if (previous) {
      const sourceInterval = frame.timestampMs - previous.timestampMs;
      this.sourceIntervalMs.push(sourceInterval);
      this.arrivalIntervalMs.push(arrival - previous.arrivalMs);
      if (frame.missedSincePrevious === 0) this.cadenceIntervalMs.push(sourceInterval);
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
    if (submittedToRecorder) this.submitted++;
    if (recorder) this.framesByClip[recorder.clipName] = (this.framesByClip[recorder.clipName] ?? 0) + 1;
    this.recorderAfter = recorder;
  }

  /**
   * Completes the session if its planned duration has elapsed by the clock,
   * whether or not another frame arrived. Returns whether it is complete.
   */
  expire(): boolean {
    const plannedEnd = this.plannedEndMs;
    if (this.currentPhase !== "complete" && plannedEnd !== null && this.now() >= plannedEnd) this.complete("duration", plannedEnd);
    return this.currentPhase === "complete";
  }

  /** Records the page's visibility; a hidden page is throttled by the browser. */
  noteVisibility(hidden: boolean): void {
    if (hidden !== this.hidden && this.currentPhase !== "waiting" && this.currentPhase !== "complete") this.visibilityChanges++;
    this.hidden = hidden;
    if (hidden && this.currentPhase === "measuring") this.hiddenDuringWindow = true;
  }

  /** Records that a run setting changed. Ignored before the first frame (the configuration is read then) and after completion. */
  noteConfigurationChange(setting: string): void {
    if (this.currentPhase === "waiting" || this.currentPhase === "complete") return;
    this.changes.push({ setting, phase: this.currentPhase });
  }

  /** Ends the session now. The planned end is never exceeded: past it, the session ended by duration. */
  end(reason: Exclude<SessionEnd, "duration">): void {
    if (this.currentPhase === "complete") return;
    const plannedEnd = this.plannedEndMs;
    const at = this.now();
    this.complete(plannedEnd !== null && at >= plannedEnd ? "duration" : reason, plannedEnd === null ? at : Math.min(at, plannedEnd));
  }

  /**
   * Records how many frames the source should deliver in full (a replay's
   * frame count), read with the run configuration at the first frame. Only a
   * session that saw exactly these frames from the first one exhausted its
   * source.
   */
  noteExpectedSourceFrames(count: number): void {
    this.expectedFrames = count;
  }

  /**
   * Records a clip's finalization, in any phase: a recording can be finished
   * before the session ends (stopped mid-window, a write failure) as well as
   * after. Ignored for a clip none of this session's frames were recorded
   * into, so another recording never stands in for this one. A result
   * replaces an earlier "pending" or "unavailable".
   */
  noteRecordingFinalization(finalization: RecordingFinalization): void {
    if (!this.clipsSeen.has(finalization.clipName)) return;
    const current = this.clipResults.get(finalization.clipName);
    const isResult = finalization.state === "finished" || finalization.state === "failed";
    if (!isResult && (current?.state === "finished" || current?.state === "failed")) return;
    this.clipResults.set(finalization.clipName, finalization);
  }

  /**
   * At completion, marks each window clip that has no result: "pending" when
   * `stillFinishing` says it is still recording or finishing (its result will
   * follow), otherwise "unavailable".
   */
  settleFinalizations(stillFinishing: (clipName: string) => boolean): void {
    for (const clipName of this.windowClips) {
      if (this.clipResults.has(clipName)) continue;
      this.clipResults.set(clipName, { state: stillFinishing(clipName) ? "pending" : "unavailable", clipName });
    }
  }

  get record(): SessionRecord {
    const responsibilitiesMs: Record<string, readonly number[]> = {};
    for (const [name, samples] of Object.entries(this.responsibilitiesMs)) responsibilitiesMs[name] = [...samples];
    return {
      plan: this.plan,
      phase: this.currentPhase,
      endedBy: this.ended,
      firstFrameIndex: this.firstIndex,
      sourceFramesSeen: this.seen,
      expectedSourceFrames: this.expectedFrames,
      warmUpFrames: this.warmUpCount,
      windowStartMs: this.windowStart,
      windowEndMs: this.windowEnd,
      delivered: this.delivered,
      processed: this.processed,
      missed: this.missed,
      frameSizes: { ...this.sizes },
      samples: {
        sourceIntervalMs: [...this.sourceIntervalMs],
        arrivalIntervalMs: [...this.arrivalIntervalMs],
        cadenceIntervalMs: [...this.cadenceIntervalMs],
        inferenceMs: [...this.inferenceMs],
        perceptionMs: [...this.perceptionMs],
        measurementMs: [...this.measurementMs],
        responsibilitiesMs,
        handlingMs: [...this.handlingMs],
      },
      recorder: {
        before: this.recorderBefore,
        after: this.recorderAfter,
        submitted: this.submitted,
        framesByClip: { ...this.framesByClip },
      },
      finalizations: this.windowClips.map(
        (clipName) => this.clipResults.get(clipName) ?? { state: this.currentPhase === "complete" ? "unavailable" : "pending", clipName },
      ),
      configurationChanges: [...this.changes],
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

/** The timers a session deadline uses; the browser's by default, fakes in tests. */
export interface SessionTimer {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const browserSessionTimer: SessionTimer = {
  now: () => performance.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Enforces a session's planned duration independently of frame delivery, so
 * a stalled source can't keep the session open. Its owner calls `update()`
 * after each frame and `cancel()` when the session is settled; `onExpired`
 * runs once, when the deadline completes the session.
 */
export class SessionDeadline {
  private handle: unknown = null;
  private done = false;

  constructor(
    private readonly session: BenchmarkSession,
    private readonly timer: SessionTimer,
    private readonly onExpired: () => void,
  ) {}

  /** Schedules the deadline once the session's planned end is known. */
  update(): void {
    if (this.done || this.handle !== null) return;
    const plannedEnd = this.session.plannedEndMs;
    if (plannedEnd === null) return;
    this.handle = this.timer.setTimeout(() => this.fire(), Math.max(0, plannedEnd - this.timer.now()));
  }

  cancel(): void {
    this.done = true;
    if (this.handle !== null) this.timer.clearTimeout(this.handle);
    this.handle = null;
  }

  private fire(): void {
    this.handle = null;
    if (this.done) return;
    if (this.session.expire()) {
      this.done = true;
      this.onExpired();
    } else {
      // A timer can fire early by the clock; check again.
      this.update();
    }
  }
}
