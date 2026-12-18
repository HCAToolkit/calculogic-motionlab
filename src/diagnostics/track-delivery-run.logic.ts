import { CameraFrameSource, negotiatedSettings } from "../capture/cameraFrameSource";
import type { SessionTimer } from "./perception-benchmark.logic";
import { type CreateTrackProcessor, TrackFrameProbe } from "./track-frame-probe.logic";
import { TrackDeliveryTrial, type PageVisibility, type TrialCondition, type TrialEnd, type TrialRecord } from "./track-delivery-trial.logic";

/**
 * One trial of experiment X1 from camera start to release
 * (docs/ARCHITECTURE.md, "X1 experiment page"). The run owns the camera for
 * the trial: it acquires one stream, gives each path its own clone of the
 * video track, sequences the phases and releases everything when the trial
 * completes, is stopped or fails. Development-only.
 */

/** Phase durations. Protocol settings, not acceptance thresholds. */
export interface TrialPlan {
  /** From camera start; excluded from every phase. */
  readonly warmUpMs: number;
  readonly beforeMs: number;
  /** The visible condition's length; the other conditions end when the operator returns. */
  readonly visibleConditionMs: number;
  readonly afterMs: number;
}

export const X1_TRIAL_PLAN: TrialPlan = { warmUpMs: 5_000, beforeMs: 15_000, visibleConditionMs: 40_000, afterMs: 15_000 };

/** The browser services a run uses, injectable for tests. */
export interface TrackDeliveryMedia {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  /** A stream holding the given tracks (the presentation path's stream). */
  streamOf(tracks: MediaStreamTrack[]): MediaStream;
  createVideo(): HTMLVideoElement;
  /** Null where the page has no `MediaStreamTrackProcessor`. */
  createTrackProcessor: CreateTrackProcessor | null;
  timer: SessionTimer;
  visibility(): PageVisibility;
}

export class TrackDeliveryRun {
  readonly trial: TrackDeliveryTrial;
  private stream: MediaStream | null = null;
  private camera: CameraFrameSource | null = null;
  private probe: TrackFrameProbe | null = null;
  private timers: unknown[] = [];
  private started = false;
  private finish: ((end: { by: TrialEnd; error?: string }) => void) | null = null;
  private pendingEnd: { by: TrialEnd; error?: string } | null = null;

  constructor(
    readonly condition: TrialCondition,
    private readonly media: TrackDeliveryMedia,
    private readonly plan: TrialPlan = X1_TRIAL_PLAN,
    private readonly onChange: () => void = () => undefined,
  ) {
    const requested = new CameraFrameSource().conditions().requested;
    this.trial = new TrackDeliveryTrial({
      condition,
      startedAtMs: media.timer.now(),
      trackPath: media.createTrackProcessor ? "available" : "unavailable",
      initialVisibility: media.visibility(),
      requested,
    });
  }

  /** Whether the operator can report the return now: during a hidden condition's phase. */
  get awaitingReturn(): boolean {
    return !this.trial.ended && this.trial.phase === "condition" && this.condition !== "visible";
  }

  /**
   * Runs the trial and resolves with its record once everything is released.
   * Never rejects: a failure ends the trial as "failed" with its message.
   */
  async run(): Promise<TrialRecord> {
    if (this.started) throw new Error("A TrackDeliveryRun can only run once.");
    this.started = true;
    const ended = new Promise<{ by: TrialEnd; error?: string }>((resolve) => {
      this.finish = resolve;
    });
    if (this.pendingEnd) this.finish?.(this.pendingEnd);

    const paths: Promise<void>[] = [];
    // Startup isn't awaited here, so Stop ends the trial at once, even while the camera prompt is open.
    if (!this.pendingEnd) void this.acquire(paths);

    const end = await ended;
    this.trial.end(this.now(), end.by, this.probe?.counters() ?? null, end.error);
    this.release();
    await Promise.allSettled(paths);
    this.onChange();
    return this.trial.record;
  }

  /** Acquires the camera and starts both paths. A stream that arrives after the trial ended is stopped at once. */
  private async acquire(paths: Promise<void>[]): Promise<void> {
    try {
      const { width, height, frameRate } = this.trial.record.requested;
      const stream = await this.media.getUserMedia({
        audio: false,
        video: { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } },
      });
      this.stream = stream;
      if (this.pendingEnd) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const original = stream.getVideoTracks()[0];
      if (!original) throw new Error("The camera stream has no video track.");
      this.trial.setNegotiated(negotiatedSettings(stream));
      this.startPaths(original, paths);
      this.trial.beginPhase("warm-up", this.now(), null);
      this.after(this.plan.warmUpMs, () => this.enter("before"));
      this.onChange();
    } catch (error) {
      this.end("failed", error);
    }
  }

  /** The operator pressed "I'm back". Ignored outside a hidden condition's phase. */
  operatorReturned(): void {
    if (!this.awaitingReturn) return;
    this.trial.noteOperatorReturn(this.now());
    this.enter("after");
  }

  noteVisibility(state: PageVisibility): void {
    this.trial.noteVisibility(state, this.now());
  }

  /** Safe to call at any time, including before the camera is granted. */
  stop(): void {
    this.end("stopped");
  }

  private startPaths(original: MediaStreamTrack, paths: Promise<void>[]): void {
    const presentationStream = this.media.streamOf([original.clone()]);
    const camera = new CameraFrameSource({}, {
      getUserMedia: async () => presentationStream,
      createVideo: () => this.media.createVideo(),
      now: () => this.now(),
    });
    this.camera = camera;
    paths.push(
      this.watch(
        camera.run((frame) => {
          this.trial.addArrival("presentation", { arrivalMs: frame.timing.arrivalMs, sourceMs: frame.timestampMs }, frame.timing.basis);
        }),
      ),
    );

    const create = this.media.createTrackProcessor;
    if (create) {
      const probe = new TrackFrameProbe(original.clone(), create, () => this.now());
      this.probe = probe;
      paths.push(this.watch(probe.run((arrival) => this.trial.addArrival("track", arrival))));
    }
  }

  /** A path that ends by itself ends the trial; a path that fails fails it. */
  private watch(path: Promise<void>): Promise<void> {
    return path.then(
      () => this.end("source-ended"),
      (error: unknown) => this.end("failed", error),
    );
  }

  private enter(phase: "before" | "condition" | "after"): void {
    if (this.trial.ended) return;
    this.trial.beginPhase(phase, this.now(), this.probe?.counters() ?? null);
    if (phase === "before") this.after(this.plan.beforeMs, () => this.enter("condition"));
    if (phase === "condition" && this.condition === "visible") this.after(this.plan.visibleConditionMs, () => this.enter("after"));
    if (phase === "after") this.after(this.plan.afterMs, () => this.end("completed"));
    this.onChange();
  }

  private after(ms: number, callback: () => void): void {
    this.timers.push(this.media.timer.setTimeout(callback, ms));
  }

  private end(by: TrialEnd, error?: unknown): void {
    if (this.pendingEnd) return;
    const message = error === undefined ? undefined : error instanceof Error ? error.message : String(error);
    this.pendingEnd = message === undefined ? { by } : { by, error: message };
    // Stop delivery at once, before the phase bookkeeping, so no path keeps running behind a finished trial.
    this.release();
    this.finish?.(this.pendingEnd);
  }

  private release(): void {
    this.timers.forEach((handle) => this.media.timer.clearTimeout(handle));
    this.timers = [];
    this.camera?.stop();
    this.probe?.stop();
    this.stream?.getTracks().forEach((track) => track.stop());
  }

  private now(): number {
    return this.media.timer.now();
  }
}
