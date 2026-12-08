import { CameraFrameSource } from "../capture/cameraFrameSource";
import type { FrameSource } from "../capture/capturedFrame";
import type { PerceptionProvider } from "../perception/perceptionProvider";
import { HolisticProvider } from "../perception/providers/mediapipe/holistic/holisticProvider";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import { ClipRecorder } from "../recording/clipRecorder";
import type { RecordingFailure } from "../recording/clipFormat";
import { ClipReplaySource, type ReplayPacing } from "../recording/clipReplaySource";
import { isClipStorageSupported, pickDirectory } from "../recording/clipStorage";
import { handPoseMessage } from "../integrations/vmc/handPoseMessage";
import { VmcBridgeClient, type VmcBridgeStatus } from "../integrations/vmc/vmcBridgeClient";
import type { AppState } from "./appState";
import { HandMotionStage } from "./handMotionStage";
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

/** Everything PerceptionApp creates or touches outside itself. Injected in tests. */
export interface PerceptionAppDependencies {
  createProvider(delegate: InferenceDelegate): PerceptionProvider;
  createCamera(): FrameSource;
  pickDirectory(mode: "read" | "readwrite"): Promise<FileSystemDirectoryHandle>;
  openReplay(dir: FileSystemDirectoryHandle, pacing: ReplayPacing): Promise<OpenedReplay>;
  createRecorder(parent: FileSystemDirectoryHandle): Promise<ClipRecorderLike>;
  createVmcBridge(url: string, onStatus: (status: VmcBridgeStatus) => void): VmcBridgeLike;
  readonly clipStorageSupported: boolean;
}

export const browserDependencies = (): PerceptionAppDependencies => ({
  createProvider: (delegate) => new HolisticProvider({ delegate, outputFaceBlendshapes: true }),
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
  private vmcBridge: VmcBridgeLike | null = null;
  private recorder: ClipRecorderLike | null = null;
  private unsubscribeRecorder: (() => void) | null = null;
  private sourceSession = 0;
  /** The recording start in progress (folder picker or recorder creation), if any. */
  private pendingRecordingStart: PendingRecordingStart | null = null;

  constructor(private readonly deps: PerceptionAppDependencies = browserDependencies()) {
    const delegate: InferenceDelegate = "GPU";
    const provider = deps.createProvider(delegate);
    this.pipeline = new PerceptionPipeline(provider, (error) => this.fail(`A frame listener failed: ${message(error)}`));
    this.state = new StateStore<AppState>({
      source: { status: "idle" },
      provider: { status: "loading", description: provider.ref.model },
      delegate,
      recording: { status: "idle" },
      replayPacing: "realtime",
      clipStorageSupported: deps.clipStorageSupported,
      vmcOutput: { status: "off" },
      lastError: null,
    });
    this.pipeline.subscribe(({ perception }) => {
      const snapshot = this.handMotion.process(perception);
      if (this.state.getState().vmcOutput.status !== "connected") return;
      const message = handPoseMessage([snapshot.hands.left.output, snapshot.hands.right.output]);
      if (message) this.vmcBridge?.send(message);
    });
  }

  // ---- provider -------------------------------------------------------------

  async initialize(): Promise<void> {
    await this.openProvider(this.pipeline.activeProvider);
  }

  async setDelegate(delegate: InferenceDelegate): Promise<void> {
    const { source, provider } = this.state.getState();
    if (source.status !== "idle") return this.fail("Stop the current source before changing the inference delegate.");
    if (provider.status === "loading") return this.fail("The model is still loading.");
    const next = this.deps.createProvider(delegate);
    this.pipeline.replaceProvider(next).close();
    this.state.update({ delegate });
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
    this.handMotion.reset();
    const unsubscribe = this.pipeline.subscribe(() => {
      if (started || session !== this.sourceSession) return;
      started = true;
      onFirstFrame();
    });
    this.pipeline
      .run(source)
      .catch((error: unknown) => this.fail(`${kind === "camera" ? "Camera" : "Replay"} stopped: ${message(error)}`))
      .finally(async () => {
        unsubscribe();
        // No frames, no fresh hand state: don't leave the last solve looking current.
        this.handMotion.reset();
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
    this.unsubscribeRecorder = this.pipeline.subscribe(({ frame, perception }) => {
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
    try {
      const result = await recorder.finish();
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

  // ---- errors ---------------------------------------------------------------

  dismissError(): void {
    this.state.update({ lastError: null });
  }

  private fail(error: string): void {
    this.state.update({ lastError: error });
  }
}
