import { CameraFrameSource } from "../capture/cameraFrameSource";
import type { FrameSource } from "../capture/capturedFrame";
import { HolisticProvider } from "../perception/providers/mediapipe/holistic/holisticProvider";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import { ClipRecorder } from "../recording/clipRecorder";
import { ClipReplaySource, type ReplayPacing } from "../recording/clipReplaySource";
import { isClipStorageSupported, pickDirectory } from "../recording/clipStorage";
import type { AppState } from "./appState";
import { PerceptionPipeline } from "./perceptionPipeline";
import { StateStore } from "./stateStore";

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The application's operations. The UI calls these; a future MCP integration
 * calls the same methods, so every capability has one implementation.
 */
export class PerceptionApp {
  readonly state: StateStore<AppState>;
  readonly pipeline: PerceptionPipeline;
  private recorder: ClipRecorder | null = null;
  private unsubscribeRecorder: (() => void) | null = null;

  constructor() {
    const delegate: InferenceDelegate = "GPU";
    const provider = new HolisticProvider({ delegate, outputFaceBlendshapes: true });
    this.pipeline = new PerceptionPipeline(provider);
    this.state = new StateStore<AppState>({
      source: { status: "idle" },
      provider: { status: "loading", description: provider.ref.model },
      delegate,
      recording: { status: "idle" },
      replayPacing: "realtime",
      clipStorageSupported: isClipStorageSupported(),
      lastError: null,
    });
  }

  // ---- provider -------------------------------------------------------------

  async initialize(): Promise<void> {
    await this.openProvider();
  }

  async setDelegate(delegate: InferenceDelegate): Promise<void> {
    if (this.pipeline.isRunning) return this.fail("Stop the current source before changing the inference delegate.");
    const provider = new HolisticProvider({ delegate, outputFaceBlendshapes: true });
    this.pipeline.replaceProvider(provider).close();
    this.state.update({ delegate });
    await this.openProvider();
  }

  private async openProvider(): Promise<void> {
    const provider = this.pipeline.activeProvider;
    this.state.update({ provider: { status: "loading", description: provider.ref.model } });
    try {
      await provider.open();
      this.state.update({ provider: { status: "ready", description: provider.ref.model } });
    } catch (error) {
      this.state.update({ provider: { status: "error", description: provider.ref.model, error: message(error) } });
    }
  }

  // ---- sources --------------------------------------------------------------

  async startCamera(): Promise<void> {
    if (!this.canStartSource()) return;
    this.state.update({ source: { status: "starting", kind: "camera" }, lastError: null });
    const source = new CameraFrameSource();
    this.runSource(source, () => this.state.update({ source: { status: "running", kind: "camera" } }));
  }

  /** Must be called from a user gesture (it opens a folder picker). */
  async replayClip(): Promise<void> {
    if (!this.canStartSource()) return;
    try {
      const dir = await pickDirectory("read");
      this.state.update({ source: { status: "starting", kind: "replay" }, lastError: null });
      const source = await ClipReplaySource.open(dir, this.state.getState().replayPacing);
      this.runSource(source, () =>
        this.state.update({
          source: { status: "running", kind: "replay", clipName: source.name, frameCount: source.manifest.frames.length },
        }),
      );
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return;
      this.state.update({ source: { status: "idle" } });
      this.fail(message(error));
    }
  }

  setReplayPacing(replayPacing: ReplayPacing): void {
    this.state.update({ replayPacing });
  }

  async stopSource(): Promise<void> {
    await this.stopRecording();
    this.pipeline.stop();
  }

  private canStartSource(): boolean {
    const { source, provider } = this.state.getState();
    if (source.status !== "idle") {
      this.fail("A source is already running.");
      return false;
    }
    if (provider.status !== "ready") {
      this.fail("The perception model is not ready yet.");
      return false;
    }
    return true;
  }

  private runSource(source: FrameSource, onStarted: () => void): void {
    let started = false;
    const unsubscribe = this.pipeline.subscribe(() => {
      if (started) return;
      started = true;
      onStarted();
    });
    this.pipeline
      .run(source)
      .catch((error: unknown) => this.fail(message(error)))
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
    if (recording.status === "recording" || recording.status === "finishing") return;
    try {
      const parent = await pickDirectory("readwrite");
      const recorder = await ClipRecorder.create(parent);
      this.recorder = recorder;
      this.unsubscribeRecorder = this.pipeline.subscribe(({ frame, perception }) => {
        try {
          recorder.capture(frame, perception);
        } catch (error) {
          this.fail(`Recording failed: ${message(error)}`);
          void this.stopRecording();
        }
      });
      this.state.update({ recording: { status: "recording", clipName: recorder.clipName }, lastError: null });
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return;
      this.fail(message(error));
    }
  }

  async stopRecording(): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    this.unsubscribeRecorder?.();
    this.unsubscribeRecorder = null;
    this.state.update({ recording: { status: "finishing", clipName: recorder.clipName } });
    try {
      const result = await recorder.finish();
      this.state.update({
        recording: { status: "saved", clipName: result.clipName, frameCount: result.framesCaptured },
      });
    } catch (error) {
      this.state.update({ recording: { status: "idle" } });
      this.fail(`Saving the clip failed: ${message(error)}`);
    }
  }

  get recorderProgress() {
    return this.recorder?.progress ?? null;
  }

  // ---- errors ---------------------------------------------------------------

  dismissError(): void {
    this.state.update({ lastError: null });
  }

  private fail(error: string): void {
    this.state.update({ lastError: error });
  }
}
