import { CameraFrameSource, negotiatedSettings } from "../capture/cameraFrameSource";
import type { SessionTimer } from "./perception-benchmark.logic";
import { type CreateTrackProcessor, TrackFrameProbe } from "./track-frame-probe.logic";
import { TrackDeliveryTrial, type PageVisibility, type TrialCondition, type TrialEnd, type TrialPaths, type TrialRecord } from "./track-delivery-trial.logic";

/**
 * One trial of experiment X1 from camera start to release
 * (docs/ARCHITECTURE.md, "X1 experiment page"). The run owns the camera for
 * the trial: it acquires one stream, gives each path its own clone of the
 * video track, sequences the phases and releases everything when the trial
 * completes, is stopped, the camera ends or a path fails. Development-only.
 *
 * The run keeps every track it acquires or clones and stops them itself, so
 * release never depends on a path's own startup (for example a pending
 * `video.play()`) finishing.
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

type Ending = { by: TrialEnd; error?: string };

export class TrackDeliveryRun {
  readonly trial: TrackDeliveryTrial;
  /** Every track this trial acquired or cloned. Released by the run itself. */
  private tracks: MediaStreamTrack[] = [];
  /** The acquired video track. Only the run's release stops it, so its end is the camera's. */
  private original: MediaStreamTrack | null = null;
  private stopTrackListeners: (() => void)[] = [];
  private camera: CameraFrameSource | null = null;
  private probe: TrackFrameProbe | null = null;
  private timers: unknown[] = [];
  private started = false;
  private finish: ((end: Ending) => void) | null = null;
  private pendingEnd: Ending | null = null;

  /**
   * `paths`: "both" compares the two paths; "presentation-only" is the
   * control run without a track reader (docs: "Simultaneous readers").
   */
  constructor(
    readonly condition: TrialCondition,
    private readonly media: TrackDeliveryMedia,
    private readonly plan: TrialPlan = X1_TRIAL_PLAN,
    private readonly onChange: () => void = () => undefined,
    readonly paths: TrialPaths = "both",
  ) {
    const requested = new CameraFrameSource().conditions().requested;
    this.trial = new TrackDeliveryTrial({
      condition,
      startedAtMs: media.timer.now(),
      paths,
      trackPath: paths === "presentation-only" ? "excluded" : media.createTrackProcessor ? "available" : "unavailable",
      initialVisibility: media.visibility(),
      requested,
    });
  }

  /** Whether the operator can report the return now: during a hidden condition's phase. */
  get awaitingReturn(): boolean {
    return !this.trial.ended && this.trial.phase === "condition" && this.condition !== "visible";
  }

  /**
   * Runs the trial and resolves with its record once every track is stopped.
   * Never rejects: a failure ends the trial as "failed" with its message.
   * It doesn't wait for the paths' own promises, which may still be starting.
   */
  async run(): Promise<TrialRecord> {
    if (this.started) throw new Error("A TrackDeliveryRun can only run once.");
    this.started = true;
    const ended = new Promise<Ending>((resolve) => {
      this.finish = resolve;
    });
    if (this.pendingEnd) this.finish?.(this.pendingEnd);
    // Startup isn't awaited here, so Stop ends the trial at once, even while the camera prompt is open.
    else void this.acquire();

    const end = await ended;
    this.trial.end(this.now(), end.by, this.probe?.counters() ?? null, end.error);
    this.release();
    this.onChange();
    return this.trial.record;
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

  /** Acquires the camera and starts the paths. A stream that arrives after the trial ended is stopped at once. */
  private async acquire(): Promise<void> {
    try {
      const { width, height, frameRate } = this.trial.record.requested;
      const stream = await this.media.getUserMedia({
        audio: false,
        video: { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } },
      });
      stream.getTracks().forEach((track) => this.own(track));
      if (this.pendingEnd) {
        this.release();
        return;
      }
      const original = stream.getVideoTracks()[0];
      if (!original) throw new Error("The camera stream has no video track.");
      this.original = original;
      this.trial.setNegotiated(negotiatedSettings(stream));
      this.startPaths(original);
      this.trial.beginPhase("warm-up", this.now(), null);
      this.after(this.plan.warmUpMs, () => this.enter("before"));
      this.onChange();
    } catch (error) {
      this.end("failed", error);
    }
  }

  private startPaths(original: MediaStreamTrack): void {
    const presentationStream = this.media.streamOf([this.own(original.clone())]);
    const camera = new CameraFrameSource({}, {
      getUserMedia: async () => presentationStream,
      createVideo: () => this.media.createVideo(),
      now: () => this.now(),
    });
    this.camera = camera;
    this.watch(
      camera.run((frame) => {
        this.trial.addArrival("presentation", {
          arrivalMs: frame.timing.arrivalMs,
          // Only the camera's own capture time; never the source's synthesized or adjusted timeline.
          sourceMs: frame.timing.sourceCaptureMs ?? null,
          timelineBasis: frame.timing.basis,
        });
      }),
    );

    const create = this.media.createTrackProcessor;
    if (create && this.paths === "both") {
      const probe = new TrackFrameProbe(this.own(original.clone()), create, () => this.now());
      this.probe = probe;
      this.watch(probe.run((arrival) => this.trial.addArrival("track", arrival)));
    }
  }

  /**
   * Keeps a track for release and listens for its end. `stop()` doesn't fire
   * "ended", so an "ended" event means the camera itself ended (unplugged,
   * taken by another application, or revoked), not this trial's release.
   */
  private own(track: MediaStreamTrack): MediaStreamTrack {
    this.tracks.push(track);
    const onEnded = () => this.end("camera-ended");
    track.addEventListener("ended", onEnded);
    this.stopTrackListeners.push(() => track.removeEventListener("ended", onEnded));
    return track;
  }

  /**
   * A path that ends by itself ends the trial: as "camera-ended" when the
   * acquired track has ended (a path's end can arrive before the "ended"
   * event), otherwise as "path-ended". The paths' own clones aren't consulted:
   * each path stops its clone when it ends. A path that fails fails it. A path that stops delivering
   * without ending is a stall, and the trial goes on measuring it.
   */
  private watch(path: Promise<void>): void {
    path.then(
      () => this.end(this.cameraEnded() ? "camera-ended" : "path-ended"),
      (error: unknown) => this.end("failed", error),
    );
  }

  private cameraEnded(): boolean {
    return this.original?.readyState === "ended";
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
    // Release at once, before the bookkeeping, so nothing keeps running behind a finished trial.
    this.release();
    this.finish?.(this.pendingEnd);
  }

  /** Idempotent. Stops the timers, both paths and every owned track, whatever state the paths are in. */
  private release(): void {
    this.timers.forEach((handle) => this.media.timer.clearTimeout(handle));
    this.timers = [];
    this.stopTrackListeners.forEach((remove) => remove());
    this.stopTrackListeners = [];
    this.camera?.stop();
    this.probe?.stop();
    this.tracks.forEach((track) => track.stop());
  }

  private now(): number {
    return this.media.timer.now();
  }
}
