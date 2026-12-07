import { CameraFrameSource } from "../capture/cameraFrameSource";
import type { FrameSource } from "../capture/capturedFrame";
import type { PerceptionProvider } from "../perception/perceptionProvider";
import { HolisticProvider } from "../perception/providers/mediapipe/holistic/holisticProvider";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import { ClipRecorder } from "../recording/clipRecorder";
import { ClipReplaySource, type ReplayPacing } from "../recording/clipReplaySource";
import { isClipStorageSupported, pickDirectory } from "../recording/clipStorage";
import type { AppState } from "./appState";
import { PerceptionPipeline } from "./perceptionPipeline";
import { StateStore } from "./stateStore";

export type ClipRecorderLike = Pick<ClipRecorder, "clipName" | "progress" | "capture" | "finish" | "abort">;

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
  clipStorageSupported: isClipStorageSupported(),
});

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
  private recorder: ClipRecorderLike | null = null;
  private unsubscribeRecorder: (() => void) | null = null;
  private sourceSession = 0;
  private recordingSession = 0;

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
      lastError: null,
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
      const asset = provider.ref.provenance?.modelAsset;
      this.state.update({
        provider: {
          status: "ready",
          description: provider.ref.model,
          modelHashMatches: asset ? asset.sha256 === asset.expectedSha256 : null,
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

  /** Must be called from a user gesture (it opens a folder picker). */
  async replayClip(): Promise<void> {
    if (!this.canStartSource()) return;
    if (!this.deps.clipStorageSupported) return this.fail("Replay needs Chrome or Edge (File System Access API).");
    const session = ++this.sourceSession;
    this.state.update({ source: { status: "selecting", kind: "replay" }, lastError: null });
    try {
      const dir = await this.deps.pickDirectory("read");
      if (session !== this.sourceSession) return;
      this.state.update({ source: { status: "starting", kind: "replay" } });
      const replay = await this.deps.openReplay(dir, this.state.getState().replayPacing);
      if (session !== this.sourceSession) return;
      this.runSource(session, "replay", replay.source, () =>
        this.state.update({
          source: { status: "running", kind: "replay", clipName: replay.clipName, frameCount: replay.frameCount },
        }),
      );
    } catch (error) {
      if (session !== this.sourceSession) return;
      this.state.update({ source: { status: "idle" } });
      if (!isAbort(error)) this.fail(message(error));
    }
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
    await this.stopRecording();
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
        await this.stopRecording();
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
    const recordingSession = ++this.recordingSession;
    const stillWanted = () => sourceSession === this.sourceSession && recordingSession === this.recordingSession;
    this.state.update({ recording: { status: "preparing" }, lastError: null });

    const cancelled = () => {
      this.leavePreparing();
      if (sourceSession !== this.sourceSession) this.fail("The camera stopped before recording began, so nothing was recorded.");
    };

    let recorder: ClipRecorderLike;
    try {
      const parent = await this.deps.pickDirectory("readwrite");
      if (!stillWanted()) return cancelled();
      recorder = await this.deps.createRecorder(parent);
    } catch (error) {
      this.leavePreparing();
      if (!isAbort(error)) this.fail(message(error));
      return;
    }

    if (!stillWanted()) {
      await recorder.abort();
      return cancelled();
    }

    this.recorder = recorder;
    this.unsubscribeRecorder = this.pipeline.subscribe(({ frame, perception }) => {
      try {
        recorder.capture(frame, perception);
      } catch (error) {
        this.fail(`Recording failed: ${message(error)}`);
        void this.stopRecording();
      }
    });
    this.state.update({ recording: { status: "recording", clipName: recorder.clipName } });
  }

  async stopRecording(): Promise<void> {
    this.recordingSession++;
    const recorder = this.recorder;
    if (!recorder) {
      if (this.state.getState().recording.status === "preparing") this.state.update({ recording: { status: "idle" } });
      return;
    }
    this.recorder = null;
    this.unsubscribeRecorder?.();
    this.unsubscribeRecorder = null;
    this.state.update({ recording: { status: "finishing", clipName: recorder.clipName } });
    try {
      const result = await recorder.finish();
      this.state.update({
        recording: {
          status: "saved",
          clipName: result.clipName,
          frameCount: result.framesCaptured,
          framesSkipped: result.framesSkipped,
        },
      });
    } catch (error) {
      this.state.update({ recording: { status: "idle" } });
      this.fail(`Saving the clip failed: ${message(error)}`);
    }
  }

  get recorderProgress() {
    return this.recorder?.progress ?? null;
  }

  /** Leaves "preparing" after a start that did not complete. */
  private leavePreparing(): void {
    if (this.state.getState().recording.status === "preparing") this.state.update({ recording: { status: "idle" } });
  }

  // ---- errors ---------------------------------------------------------------

  dismissError(): void {
    this.state.update({ lastError: null });
  }

  private fail(error: string): void {
    this.state.update({ lastError: error });
  }
}
