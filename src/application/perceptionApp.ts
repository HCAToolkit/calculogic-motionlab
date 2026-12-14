import { CameraFrameSource } from "../capture/cameraFrameSource";
import type { FrameSource } from "../capture/capturedFrame";
import {
  BenchmarkSession,
  browserSessionTimer,
  LIVE_SESSION_PLAN,
  REPLAY_SESSION_PLAN,
  SessionDeadline,
  type RecordingFinalization,
  type SessionEnd,
  type SessionTimer,
} from "../diagnostics/perception-benchmark.logic";
import { DEFAULT_PRIVACY_MODE } from "../diagnostics/privacy-screen.logic";
import { DEFAULT_OVERLAY_VISIBILITY } from "../diagnostics/viewer-overlays.logic";
import {
  perceptionBenchmarkReport,
  type PerceptionBenchmarkReport,
  type RunConfiguration,
} from "../diagnostics/perception-benchmark.results";
import type { PerceptionProvider } from "../perception/perceptionProvider";
import { HolisticProvider } from "../perception/providers/mediapipe/holistic/holisticProvider";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import { ClipRecorder } from "../recording/clipRecorder";
import type { RecordingFailure } from "../recording/clipFormat";
import { ClipReplaySource, type ReplayPacing } from "../recording/clipReplaySource";
import { isClipStorageSupported, pickDirectory } from "../recording/clipStorage";
import { handPoseMessage } from "../integrations/vmc/handPoseMessage";
import { VmcBridgeClient, type VmcBridgeStatus } from "../integrations/vmc/vmcBridgeClient";
import type { AppState, ViewerOptions, ViewerOptionsChange } from "./appState";
import { selectHandOutput, type HandOutputSelectionSample } from "./effective-hand-output.logic";
import { HandMotionStage } from "./handMotionStage";
import { oneEuroParameterSetId, type OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { DEFAULT_COLLECTION_LIMIT, HandMotionQualityCollector, type CollectionLimit } from "../diagnostics/hand-motion-quality.logic";
import {
  motionQualityReport,
  type MotionQualityEnd,
  type MotionQualityProvenance,
  type MotionQualityReport,
  type MotionQualityReportContext,
} from "../diagnostics/hand-motion-quality.results";
import { PerceptionPipeline } from "./perceptionPipeline";
import { StateStore } from "./stateStore";

export type ClipRecorderLike = Pick<ClipRecorder, "clipName" | "progress" | "capture" | "finish" | "abort">;

export type VmcBridgeLike = Pick<VmcBridgeClient, "connect" | "disconnect" | "send" | "stats">;

/** The bridge started with `npm run bridge`. */
export const DEFAULT_VMC_BRIDGE_URL = "ws://127.0.0.1:39600";

export interface OpenedReplay {
  readonly source: FrameSource;
  readonly clipName: string;
  readonly frameCount: number;
}

/** The run options a provider is created with. Changing either reloads the model. */
export interface ProviderOptions {
  readonly delegate: InferenceDelegate;
  readonly faceBlendshapes: boolean;
}

/** What a benchmark report's caller supplies; the rest comes from the session and the app. */
export interface BenchmarkReportContext {
  readonly createdAt: string;
  readonly userAgent: string;
  /** The owner's free text, kept apart from the measured run configuration. */
  readonly annotation: { readonly label: string; readonly note: string };
}

/** Everything PerceptionApp creates or touches outside itself. Injected in tests. */
export interface PerceptionAppDependencies {
  createProvider(options: ProviderOptions): PerceptionProvider;
  createCamera(): FrameSource;
  pickDirectory(mode: "read" | "readwrite"): Promise<FileSystemDirectoryHandle>;
  openReplay(dir: FileSystemDirectoryHandle, pacing: ReplayPacing): Promise<OpenedReplay>;
  createRecorder(parent: FileSystemDirectoryHandle): Promise<ClipRecorderLike>;
  createVmcBridge(url: string, onStatus: (status: VmcBridgeStatus) => void): VmcBridgeLike;
  readonly clipStorageSupported: boolean;
  /** Clock and timers for benchmark sessions; the browser's when absent. */
  readonly sessionTimer?: SessionTimer;
}

export const browserDependencies = (): PerceptionAppDependencies => ({
  createProvider: ({ delegate, faceBlendshapes }) => new HolisticProvider({ delegate, outputFaceBlendshapes: faceBlendshapes }),
  createCamera: () => new CameraFrameSource(),
  pickDirectory,
  openReplay: async (dir, pacing) => {
    const source = await ClipReplaySource.open(dir, pacing);
    return { source, clipName: source.name, frameCount: source.manifest.frames.length };
  },
  createRecorder: (parent) => ClipRecorder.create(parent),
  createVmcBridge: (url, onStatus) => new VmcBridgeClient(url, onStatus),
  clipStorageSupported: isClipStorageSupported(),
});

type RecordingCancelReason = "user" | "source-stopped";

/** The recorder's pipeline responsibility: a frame was offered to the recorder when this listener ran for it. */
const RECORDER_SUBMISSION = "recorder-submission";

/** One startRecording call. Only the operation that is still pending may change recording state. */
interface PendingRecordingStart {
  cancelled: RecordingCancelReason | null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const isAbort = (error: unknown) => (error as DOMException | null)?.name === "AbortError";

/**
 * The application's operations. The UI calls these; a future MCP integration
 * calls the same methods, so every capability has one implementation.
 *
 * Each command checks its own preconditions (not only the UI), and re-checks
 * them after every await, using session counters to detect that the world
 * changed underneath it (a stop, a new source, a cancelled recording).
 */
export class PerceptionApp {
  readonly state: StateStore<AppState>;
  readonly pipeline: PerceptionPipeline;
  readonly handMotion = new HandMotionStage();
  /** Advances on every configuration change and hand-stage reset: the selections made before it no longer describe the output. */
  private selectionEpoch = 0;
  /** Each hand's effective output kind on the last processed frame of the current epoch; null until one is processed. */
  private lastSelection: HandOutputSelectionSample | null = null;
  private vmcBridge: VmcBridgeLike | null = null;
  private recorder: ClipRecorderLike | null = null;
  private unsubscribeRecorder: (() => void) | null = null;
  private sourceSession = 0;
  /** The recording start in progress (folder picker or recorder creation), if any. */
  private pendingRecordingStart: PendingRecordingStart | null = null;
  private activeSource: FrameSource | null = null;
  private benchmarkSession: BenchmarkSession | null = null;
  /** The run configuration, as it was at the benchmark session's first frame. */
  private benchmarkRun: RunConfiguration | null = null;
  /** Releases the current session's observers and deadline. */
  private releaseBenchmark: (() => void) | null = null;
  private readonly sessionTimer: SessionTimer;
  /**
   * The current or last motion-quality session: its frames, and its provenance
   * captured at its first collected frame. Kept until the next session starts.
   */
  private motionQualitySession: {
    readonly collector: HandMotionQualityCollector;
    provenance: MotionQualityProvenance | null;
    release: (() => void) | null;
  } | null = null;

  constructor(private readonly deps: PerceptionAppDependencies = browserDependencies()) {
    this.sessionTimer = deps.sessionTimer ?? browserSessionTimer;
    const delegate: InferenceDelegate = "GPU";
    const faceBlendshapes = true;
    const provider = deps.createProvider({ delegate, faceBlendshapes });
    this.pipeline = new PerceptionPipeline(provider, (error) => this.fail(`A frame listener failed: ${message(error)}`));
    this.state = new StateStore<AppState>({
      source: { status: "idle" },
      provider: { status: "loading", description: provider.ref.model },
      delegate,
      faceBlendshapes,
      recording: { status: "idle" },
      replayPacing: "realtime",
      clipStorageSupported: deps.clipStorageSupported,
      vmcOutput: { status: "off" },
      handFilter: { status: "off" },
      viewer: { privacyMode: DEFAULT_PRIVACY_MODE, overlays: DEFAULT_OVERLAY_VISIBILITY },
      benchmark: { status: "idle" },
      motionQuality: { status: "idle" },
      lastError: null,
    });
    this.pipeline.subscribe("motion-output", ({ perception }) => {
      const snapshot = this.handMotion.process(perception);
      const left = selectHandOutput(snapshot.hands.left);
      const right = selectHandOutput(snapshot.hands.right);
      this.lastSelection = { epoch: this.selectionEpoch, left: left.kind, right: right.kind };
      if (this.state.getState().vmcOutput.status !== "connected") return;
      const message = handPoseMessage([left, right].map((selected) => (selected.kind === "none" ? null : selected.pose)));
      if (message) this.vmcBridge?.send(message);
    });
  }

  // ---- provider -------------------------------------------------------------

  async initialize(): Promise<void> {
    await this.openProvider(this.pipeline.activeProvider);
  }

  async setDelegate(delegate: InferenceDelegate): Promise<void> {
    await this.changeProviderOptions({ delegate }, "the inference delegate");
  }

  /** Turns face blendshapes on or off. Reloads the model, so only while no source is active. */
  async setFaceBlendshapes(faceBlendshapes: boolean): Promise<void> {
    await this.changeProviderOptions({ faceBlendshapes }, "face blendshapes");
  }

  private async changeProviderOptions(change: Partial<ProviderOptions>, what: string): Promise<void> {
    const { source, provider, delegate, faceBlendshapes } = this.state.getState();
    if (source.status !== "idle") return this.fail(`Stop the current source before changing ${what}.`);
    if (provider.status === "loading") return this.fail("The model is still loading.");
    const options: ProviderOptions = { delegate, faceBlendshapes, ...change };
    const next = this.deps.createProvider(options);
    this.pipeline.replaceProvider(next).close();
    this.state.update(options);
    await this.openProvider(next);
  }

  private async openProvider(provider: PerceptionProvider): Promise<void> {
    this.state.update({ provider: { status: "loading", description: provider.ref.model } });
    try {
      await provider.open();
      if (this.pipeline.activeProvider !== provider) return; // replaced while loading
      this.state.update({
        provider: {
          status: "ready",
          description: provider.ref.model,
          modelVerification: provider.ref.provenance?.modelAsset.verification ?? null,
        },
      });
    } catch (error) {
      if (this.pipeline.activeProvider !== provider) return;
      this.state.update({ provider: { status: "error", description: provider.ref.model, error: message(error) } });
    }
  }

  // ---- sources --------------------------------------------------------------

  async startCamera(): Promise<void> {
    if (!this.canStartSource()) return;
    const session = ++this.sourceSession;
    this.state.update({ source: { status: "starting", kind: "camera" }, lastError: null });
    this.runSource(session, "camera", this.deps.createCamera(), () =>
      this.state.update({ source: { status: "running", kind: "camera" } }),
    );
  }

  /**
   * Must be called from a user gesture (it opens a folder picker).
   * Owns the source state until the replay is handed to the pipeline,
   * including settling a stop that arrives while the clip is opening.
   */
  async replayClip(): Promise<void> {
    if (!this.canStartSource()) return;
    if (!this.deps.clipStorageSupported) return this.fail("Replay needs Chrome or Edge (File System Access API).");
    const session = ++this.sourceSession;
    const cancelled = () => session !== this.sourceSession;
    this.state.update({ source: { status: "selecting", kind: "replay" }, lastError: null });

    let replay: OpenedReplay;
    try {
      const dir = await this.deps.pickDirectory("read");
      if (cancelled()) return; // stopSource already returned the state to idle
      this.state.update({ source: { status: "starting", kind: "replay" } });
      replay = await this.deps.openReplay(dir, this.state.getState().replayPacing);
    } catch (error) {
      if (cancelled()) return this.settleCancelledStart();
      this.state.update({ source: { status: "idle" } });
      if (!isAbort(error)) this.fail(message(error));
      return;
    }

    if (cancelled()) {
      replay.source.stop();
      return this.settleCancelledStart();
    }
    this.runSource(session, "replay", replay.source, () =>
      this.state.update({
        source: { status: "running", kind: "replay", clipName: replay.clipName, frameCount: replay.frameCount },
      }),
    );
  }

  setReplayPacing(replayPacing: ReplayPacing): void {
    this.state.update({ replayPacing });
  }

  /** Stops frames first, then finishes any recording, so inference does not compete with the final writes. */
  async stopSource(): Promise<void> {
    const { source } = this.state.getState();
    if (source.status === "idle" || source.status === "stopping") return;
    this.sourceSession++;
    if (source.status === "selecting") {
      this.state.update({ source: { status: "idle" } });
      return;
    }
    this.state.update({ source: { status: "stopping", kind: source.kind } });
    this.pipeline.stop();
    await this.stopRecording("source-stopped");
  }

  /**
   * Finishes a stop that arrived before the source reached the pipeline
   * (nothing else will). No new source can start while "stopping", so this
   * cannot clobber a newer source.
   */
  private settleCancelledStart(): void {
    if (this.state.getState().source.status === "stopping") this.state.update({ source: { status: "idle" } });
  }

  private canStartSource(): boolean {
    const { source, provider } = this.state.getState();
    if (source.status !== "idle") {
      this.fail("A source is already active.");
      return false;
    }
    if (provider.status !== "ready") {
      this.fail("The perception model is not ready yet.");
      return false;
    }
    return true;
  }

  private runSource(session: number, kind: "camera" | "replay", source: FrameSource, onFirstFrame: () => void): void {
    let started = false;
    this.activeSource = source;
    this.resetHandMotion();
    const unsubscribe = this.pipeline.subscribe("source-start", () => {
      if (started || session !== this.sourceSession) return;
      started = true;
      onFirstFrame();
    });
    let failed = false;
    this.pipeline
      .run(source)
      .catch((error: unknown) => {
        failed = true;
        this.fail(`${kind === "camera" ? "Camera" : "Replay"} stopped: ${message(error)}`);
      })
      .finally(async () => {
        unsubscribe();
        this.activeSource = null;
        this.endBenchmark(failed ? "source-failed" : "source-ended");
        this.endMotionQuality(failed ? "source-failed" : "source-ended");
        // No frames, no fresh hand state: don't leave the last solve looking current.
        this.resetHandMotion();
        await this.stopRecording("source-stopped");
        this.state.update({ source: { status: "idle" } });
      });
  }

  // ---- recording ------------------------------------------------------------

  /** Must be called from a user gesture (it opens a folder picker). */
  async startRecording(): Promise<void> {
    const { source, recording } = this.state.getState();
    if (source.status !== "running" || source.kind !== "camera") return this.fail("Start the camera before recording.");
    if (recording.status === "preparing" || recording.status === "recording" || recording.status === "finishing") return;
    if (!this.deps.clipStorageSupported) return this.fail("Recording needs Chrome or Edge (File System Access API).");

    const sourceSession = this.sourceSession;
    const operation: PendingRecordingStart = { cancelled: null };
    this.pendingRecordingStart = operation;
    this.state.update({ recording: { status: "preparing" }, lastError: null });

    /** True (and reported) when this operation may no longer proceed. */
    const abandoned = (): boolean => {
      if (!operation.cancelled && sourceSession !== this.sourceSession) this.cancelPendingStart("source-stopped");
      if (!operation.cancelled) return false;
      if (operation.cancelled === "source-stopped") {
        this.fail("The camera stopped before recording began, so nothing was recorded.");
      }
      return true;
    };

    let recorder: ClipRecorderLike;
    try {
      const parent = await this.deps.pickDirectory("readwrite");
      if (abandoned()) return;
      recorder = await this.deps.createRecorder(parent);
    } catch (error) {
      if (this.pendingRecordingStart === operation) {
        this.pendingRecordingStart = null;
        this.state.update({ recording: { status: "idle" } });
        if (!isAbort(error)) this.fail(message(error));
      }
      return;
    }

    if (abandoned()) {
      await recorder.abort();
      return;
    }

    this.pendingRecordingStart = null;
    this.recorder = recorder;
    this.unsubscribeRecorder = this.pipeline.subscribe(RECORDER_SUBMISSION, ({ frame, perception }) => {
      try {
        recorder.capture(frame, perception);
      } catch (error) {
        // A write failed: stop taking frames and save what was committed as a partial clip.
        this.fail(`Recording stopped: ${message(error)}`);
        void this.stopRecording();
      }
    });
    this.state.update({ recording: { status: "recording", clipName: recorder.clipName } });
  }

  /** Stops (or cancels the start of) the current recording. */
  async stopRecording(reason: RecordingCancelReason = "user"): Promise<void> {
    if (this.pendingRecordingStart) {
      this.cancelPendingStart(reason);
      return;
    }
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    this.unsubscribeRecorder?.();
    this.unsubscribeRecorder = null;
    this.state.update({ recording: { status: "finishing", clipName: recorder.clipName } });
    // No more frames reach the recorder: its admitted count is final.
    const accepted = recorder.progress.framesCaptured;
    const finishStarted = this.sessionTimer.now();
    try {
      const result = await recorder.finish();
      this.noteBenchmarkFinalization({
        state: "finished",
        clipName: recorder.clipName,
        status: result.status,
        framesCommitted: result.framesCaptured,
        framesSkipped: result.framesSkipped,
        framesAbandoned: Math.max(0, accepted - result.framesCaptured),
        durationMs: this.sessionTimer.now() - finishStarted,
      });
      const describe = (f: RecordingFailure) =>
        `${f.operation}${f.frameIndex !== undefined ? ` (frame ${f.frameIndex})` : ""}: ${f.name}: ${f.message}`;
      const failure = result.failure
        ? [describe(result.failure), ...(result.finalizationFailures ?? []).map((f) => `then ${describe(f)}`)].join("; ")
        : null;
      this.state.update({
        recording: {
          status: "saved",
          clipName: result.clipName,
          frameCount: result.framesCaptured,
          framesSkipped: result.framesSkipped,
          ...(failure ? { partial: { failure } } : {}),
        },
      });
    } catch (error) {
      this.noteBenchmarkFinalization({
        state: "failed",
        clipName: recorder.clipName,
        error: message(error),
        durationMs: this.sessionTimer.now() - finishStarted,
      });
      this.state.update({ recording: { status: "idle" } });
      this.fail(`Saving the clip failed: ${message(error)}`);
    }
  }

  private cancelPendingStart(reason: RecordingCancelReason): void {
    const pending = this.pendingRecordingStart;
    if (!pending) return;
    pending.cancelled = reason;
    this.pendingRecordingStart = null;
    this.state.update({ recording: { status: "idle" } });
  }

  get recorderProgress() {
    return this.recorder?.progress ?? null;
  }

  // ---- viewer ---------------------------------------------------------------

  /**
   * Changes what the landmark viewer shows. Only what `change` names changes:
   * a new privacy mode keeps the overlays, and an overlay change keeps the mode
   * and the other overlays. A benchmark session records the change.
   */
  setViewerOptions(change: ViewerOptionsChange): void {
    const viewer = this.state.getState().viewer;
    const next: ViewerOptions = {
      privacyMode: change.privacyMode ?? viewer.privacyMode,
      overlays: { ...viewer.overlays, ...change.overlays },
    };
    this.state.update({ viewer: next });
  }

  // ---- motion quality -------------------------------------------------------

  /**
   * Starts a motion-quality session (issue #29): collects the hand motion of
   * every processed frame, from the next one, until stopped, until its source
   * ends or until its collection limit. Diagnostic only: it reads the hand
   * motion stage's result after the stage ran, and changes no motion output.
   *
   * It runs as its own pipeline responsibility ("motion-quality"), subscribed
   * only while the session collects, so a benchmark measures its cost apart
   * from motion output.
   *
   * A session armed while no frames arrive stays armed, also across a source
   * that ends without delivering a frame: it ends with the first source it
   * actually measured.
   */
  startMotionQuality(limit: CollectionLimit = DEFAULT_COLLECTION_LIMIT): void {
    if (this.state.getState().motionQuality.status === "active") return this.fail("A motion-quality session is already running.");
    let collector: HandMotionQualityCollector;
    try {
      collector = new HandMotionQualityCollector(limit);
    } catch (error) {
      return this.fail(`Motion-quality session not started: ${message(error)}`);
    }
    const session: NonNullable<PerceptionApp["motionQualitySession"]> = {
      collector,
      provenance: null,
      release: null,
    };
    this.motionQualitySession = session;
    session.release = this.pipeline.subscribe("motion-quality", ({ frame, perception }) => {
      const snapshot = this.handMotion.latest;
      // The motion-output listener ran first for this frame; anything else is not this frame's result.
      if (this.motionQualitySession !== session || !snapshot || snapshot.frameIndex !== perception.frameIndex) return;
      session.provenance ??= this.motionQualityProvenance();
      // The app analyses every frame perception processed: nothing the recorder left out is missing here.
      session.collector.add(snapshot, { basis: frame.timing.basis, missedSincePrevious: frame.missedSincePrevious, recorderSkippedSincePrevious: 0 });
      if (session.collector.full) this.endMotionQuality("frame-limit");
    });
    this.state.update({ motionQuality: { status: "active" }, lastError: null });
  }

  stopMotionQuality(): void {
    this.endMotionQuality("stopped");
  }

  /** The current or last session's collected frames; null before the first session. */
  get motionQuality(): HandMotionQualityCollector | null {
    return this.motionQualitySession?.collector ?? null;
  }

  /** The current or last session's report, with the provenance captured during the session; null before the first session. */
  motionQualityReport(context: Pick<MotionQualityReportContext, "createdAt" | "annotation">): MotionQualityReport | null {
    const session = this.motionQualitySession;
    if (!session) return null;
    const { motionQuality } = this.state.getState();
    return motionQualityReport(session.collector.frames, {
      ...context,
      provenance: session.provenance,
      // In-app reports don't know the code revision yet (docs/ARCHITECTURE.md, "Report version 2").
      analysis: { mode: "in-app", revision: null, handHold: this.handMotion.hold },
      endedBy: motionQuality.status === "complete" ? motionQuality.endedBy : null,
      limit: session.collector.limit,
    });
  }

  private endMotionQuality(endedBy: MotionQualityEnd): void {
    const session = this.motionQualitySession;
    if (!session || this.state.getState().motionQuality.status !== "active") return;
    // A session armed before any frame arrived doesn't end with a source it never measured.
    if ((endedBy === "source-ended" || endedBy === "source-failed") && session.collector.frames.length === 0) return;
    session.release?.();
    session.release = null;
    this.state.update({ motionQuality: { status: "complete", endedBy } });
  }

  private motionQualityProvenance(): MotionQualityProvenance {
    const ref = this.pipeline.activeProvider.ref;
    const source = this.activeSource;
    return {
      source: { kind: source?.kind ?? "camera", conditions: source?.conditions?.() ?? null },
      inference: { provider: { id: ref.id, model: ref.model }, provenance: ref.provenance ?? null },
    };
  }

  // ---- benchmark ------------------------------------------------------------

  /**
   * Starts a benchmark session (issue #15). It begins at the next processed
   * frame, which must come from the plan's kind of source. "live": the camera,
   * 60 s with a 5 s warm-up, enforced by a deadline; then the camera is
   * stopped. Start the camera (and recording, for case B) before or after.
   * "replay": a replay, armed before it starts, so every case excludes the
   * same first frames.
   */
  startBenchmark(plan: "live" | "replay"): void {
    if (this.state.getState().benchmark.status === "active") return this.fail("A benchmark session is already running.");
    const { source } = this.state.getState();
    if (plan === "replay" && source.status !== "idle") {
      return this.fail("Start the replay benchmark before the replay, so it measures the clip from its first frame.");
    }
    if (plan === "live" && source.status !== "idle" && !(source.status === "running" && source.kind === "camera")) {
      return this.fail("The live benchmark measures the camera: stop the replay first.");
    }
    this.releaseBenchmark?.();
    const session = new BenchmarkSession(plan === "live" ? LIVE_SESSION_PLAN : REPLAY_SESSION_PLAN, () => this.sessionTimer.now());
    this.benchmarkSession = session;
    this.benchmarkRun = null;

    const deadline = new SessionDeadline(session, this.sessionTimer, () => this.settleBenchmark(session));
    const unobserveHandling = this.pipeline.observeHandling((handling) => {
      if (this.benchmarkSession !== session || session.phase === "complete") return;
      if (session.phase === "waiting") {
        if (this.activeSource?.kind !== session.plan.source) {
          session.end("source-mismatch");
          this.settleBenchmark(session);
          return;
        }
        this.benchmarkRun = this.runConfiguration();
        const conditions = this.benchmarkRun.sourceConditions;
        if (conditions?.kind === "replay") session.noteExpectedSourceFrames(conditions.frameCount);
      }
      session.addFrame({
        frame: handling.frame,
        processing: handling,
        recorder: this.recorder?.progress ?? null,
        submittedToRecorder: RECORDER_SUBMISSION in handling.responsibilitiesMs,
      });
      // Complete by this frame, or by the clock if the frame arrived late.
      if (session.expire()) this.settleBenchmark(session);
      else deadline.update();
    });
    let settings = this.runSettings();
    const unsubscribeState = this.state.subscribe(() => {
      const next = this.runSettings();
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        if (next[key] !== settings[key]) session.noteConfigurationChange(key);
      }
      settings = next;
    });
    this.releaseBenchmark = () => {
      unobserveHandling();
      unsubscribeState();
      deadline.cancel();
    };
    this.state.update({ benchmark: { status: "active", plan }, lastError: null });
  }

  /** Ends the current session without stopping the source. */
  cancelBenchmark(): void {
    this.endBenchmark("cancelled");
  }

  /** Records the page's visibility for the current session (hidden pages are throttled). */
  notePageVisibility(hidden: boolean): void {
    this.benchmarkSession?.noteVisibility(hidden);
  }

  /** The current or last session, for sampling its progress. */
  get benchmark(): BenchmarkSession | null {
    return this.benchmarkSession;
  }

  /** The current or last session's report, or null when no session has started. Preliminary until the session and its clip are settled. */
  benchmarkReport(context: BenchmarkReportContext): PerceptionBenchmarkReport | null {
    const session = this.benchmarkSession;
    if (!session) return null;
    return perceptionBenchmarkReport(session.record, { ...context, run: this.benchmarkRun ?? this.runConfiguration() });
  }

  private endBenchmark(reason: Exclude<SessionEnd, "duration">): void {
    const session = this.benchmarkSession;
    if (!session || session.phase === "complete") return;
    session.end(reason);
    this.settleBenchmark(session);
  }

  private settleBenchmark(session: BenchmarkSession): void {
    if (this.benchmarkSession !== session) return;
    this.releaseBenchmark?.();
    this.releaseBenchmark = null;
    const { benchmark, source } = this.state.getState();
    const plan = benchmark.status === "idle" ? "live" : benchmark.plan;
    const endedBy = session.record.endedBy ?? "cancelled";
    // A window clip still recording or finishing has a result to come; one without a result otherwise is unavailable.
    session.settleFinalizations((clipName) => this.recorderClipName === clipName);
    const awaitingFinalization = session.record.finalizations.some((f) => f.state === "pending");
    this.state.update({ benchmark: { status: "complete", plan, endedBy, awaitingFinalization } });
    // A live session that reached its duration stops the camera, so a recording finishes outside the window.
    if (endedBy === "duration" && source.status === "running" && source.kind === "camera") void this.stopSource();
  }

  /** The clip being recorded or finished, if any. */
  private get recorderClipName(): string | null {
    const { recording } = this.state.getState();
    return recording.status === "recording" || recording.status === "finishing" ? recording.clipName : null;
  }

  private noteBenchmarkFinalization(finalization: RecordingFinalization): void {
    const session = this.benchmarkSession;
    if (!session) return;
    // Kept in any phase: a clip can finish before the session ends as well as after.
    session.noteRecordingFinalization(finalization);
    const { benchmark } = this.state.getState();
    if (benchmark.status === "complete" && benchmark.awaitingFinalization) {
      const awaitingFinalization = session.record.finalizations.some((f) => f.state === "pending");
      if (!awaitingFinalization) this.state.update({ benchmark: { ...benchmark, awaitingFinalization } });
    }
  }

  /** The settings a benchmark comparison depends on, compared on every state change during a session. */
  private runSettings() {
    const { delegate, faceBlendshapes, recording, vmcOutput, viewer } = this.state.getState();
    return {
      delegate,
      faceBlendshapes,
      recording: recording.status === "recording" ? recording.clipName : "off",
      vmcOutput: vmcOutput.status,
      viewerPrivacyMode: viewer.privacyMode,
      viewerFaceMesh: viewer.overlays.faceMesh,
    };
  }

  private runConfiguration(): RunConfiguration {
    const { delegate, faceBlendshapes, recording, vmcOutput, viewer } = this.state.getState();
    const ref = this.pipeline.activeProvider.ref;
    const source = this.activeSource;
    return {
      source: source?.kind ?? "camera",
      sourceConditions: source?.conditions?.() ?? null,
      delegate,
      faceBlendshapes,
      recording: recording.status === "recording",
      vmcOutput: vmcOutput.status,
      // The report's viewer shape is unchanged: the face mesh overlay is still recorded as `faceMesh`.
      viewer: { privacyMode: viewer.privacyMode, faceMesh: viewer.overlays.faceMesh },
      responsibilities: this.pipeline.responsibilities,
      provider: {
        model: ref.model,
        runtimeVersion: ref.provenance?.runtime.version ?? null,
        modelSha256: ref.provenance?.modelAsset.sha256 ?? null,
        modelVerification: ref.provenance?.modelAsset.verification ?? null,
      },
    };
  }

  // ---- VMC output -----------------------------------------------------------

  /** Starts sending finger rotations to the local VMC bridge. Independent of the source: frames flow once one runs. */
  enableVmcOutput(url: string = DEFAULT_VMC_BRIDGE_URL): void {
    const current = this.state.getState().vmcOutput;
    if (current.status === "connecting" || current.status === "connected") return;
    const bridge = this.deps.createVmcBridge(url, (status) => {
      if (this.vmcBridge !== bridge) return; // a stale connection
      if (status.status === "closed") {
        this.vmcBridge = null;
        this.state.update({ vmcOutput: status.error ? { status: "error", url, error: status.error } : { status: "off" } });
        return;
      }
      this.state.update({ vmcOutput: { status: status.status, url } });
    });
    this.vmcBridge = bridge;
    this.state.update({ vmcOutput: { status: "connecting", url } });
    bridge.connect();
  }

  /**
   * Browser-side counts for the current bridge connection: poses handed to the
   * socket and poses dropped under backpressure. Neither proves the receiver
   * applied anything (UDP has no acknowledgement). Null when output is off.
   */
  get vmcOutputActivity(): { readonly sent: number; readonly dropped: number } | null {
    return this.vmcBridge?.stats ?? null;
  }

  disableVmcOutput(): void {
    const bridge = this.vmcBridge;
    this.vmcBridge = null;
    bridge?.disconnect();
    this.state.update({ vmcOutput: { status: "off" } });
  }

  // ---- hand filter ----------------------------------------------------------

  /**
   * Turns live hand filtering on with the given parameters, or off with null
   * (docs/ARCHITECTURE.md, "Lifecycle"). Different parameters start a fresh
   * filter; identical parameters change nothing; off discards the filter.
   * Independent of the source and of VMC output. Only the output selection
   * reads the filter: viewers and diagnostics stay unfiltered.
   */
  setHandFilter(parameters: OneEuroRotationParameters | null): void {
    let parameterSetId: string | null;
    try {
      parameterSetId = parameters ? oneEuroParameterSetId(parameters) : null;
    } catch (error) {
      return this.fail(`Hand filter not changed: ${message(error)}`);
    }
    if (!this.handMotion.configureFilter(parameters)) return;
    this.startSelectionEpoch();
    this.state.update({
      handFilter: parameters && parameterSetId ? { status: "on", parameterSetId, parameters: { ...parameters } } : { status: "off" },
    });
  }

  /**
   * Each hand's effective output kind on the last processed frame:
   * unfiltered, filtered, unfiltered-fallback or none, stamped with its epoch.
   * The selected pose, not what was transmitted or what the receiver applied.
   * Null when no frame has been processed since the source started or stopped
   * or the filter changed. A reader that samples it later checks the sample
   * against handOutputSelectionEpoch (currentSelection).
   */
  get handOutputSelection(): HandOutputSelectionSample | null {
    return this.lastSelection;
  }

  /** The current selection epoch. It changes together with an app-state update (configuration or source), so a render reads the epoch that matches the state it shows. */
  get handOutputSelectionEpoch(): number {
    return this.selectionEpoch;
  }

  private startSelectionEpoch(): void {
    this.selectionEpoch++;
    this.lastSelection = null;
  }

  /** Clears the hand stage's temporal state (the filter's configuration is kept) and the retained selection. */
  private resetHandMotion(): void {
    this.handMotion.reset();
    this.startSelectionEpoch();
  }

  // ---- errors ---------------------------------------------------------------

  dismissError(): void {
    this.state.update({ lastError: null });
  }

  private fail(error: string): void {
    this.state.update({ lastError: error });
  }
}
