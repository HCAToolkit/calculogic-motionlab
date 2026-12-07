import { HolisticLandmarker } from "@mediapipe/tasks-vision";
import type { CapturedFrame } from "../../../../capture/capturedFrame";
import type { PerceptionFrame, ProviderRef } from "../../../observations/landmarkObservations";
import type { PerceptionCapability, PerceptionProvider } from "../../../perceptionProvider";
import { loadVisionRuntime, type InferenceDelegate } from "../visionRuntime";
import { HOLISTIC_SOURCE_FORMAT, toHolisticSourceOutput, type HolisticSourceOutput } from "./holisticSourceOutput";
import { normalizeHolisticOutput } from "./normalizeHolisticOutput";

export const HOLISTIC_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/latest/holistic_landmarker.task";

export interface HolisticProviderOptions {
  readonly delegate: InferenceDelegate;
  readonly outputFaceBlendshapes: boolean;
  readonly modelAssetPath?: string;
}

export class HolisticProvider implements PerceptionProvider<HolisticSourceOutput> {
  readonly capabilities: readonly PerceptionCapability[];
  readonly ref: ProviderRef;

  private landmarker: HolisticLandmarker | null = null;
  private lastTimestampMs = -Infinity;

  constructor(private readonly options: HolisticProviderOptions) {
    this.ref = { id: "mediapipe.holistic", model: `holistic_landmarker float16 (${options.delegate})` };
    this.capabilities = options.outputFaceBlendshapes
      ? ["body-landmarks", "hand-landmarks", "face-landmarks", "face-blendshapes"]
      : ["body-landmarks", "hand-landmarks", "face-landmarks"];
  }

  async open(): Promise<void> {
    if (this.landmarker) return;
    const runtime = await loadVisionRuntime();
    this.landmarker = await HolisticLandmarker.createFromOptions(runtime, {
      baseOptions: {
        modelAssetPath: this.options.modelAssetPath ?? HOLISTIC_MODEL_URL,
        delegate: this.options.delegate,
      },
      runningMode: "VIDEO",
      outputFaceBlendshapes: this.options.outputFaceBlendshapes,
      outputPoseSegmentationMasks: false,
    });
    this.lastTimestampMs = -Infinity;
  }

  /** Recreates the landmarker: the only way to fully clear its tracking state. */
  async resetSession(): Promise<void> {
    this.close();
    await this.open();
  }

  process(frame: CapturedFrame): PerceptionFrame<HolisticSourceOutput> {
    if (!this.landmarker) throw new Error("HolisticProvider.process called before open()");
    if (frame.timestampMs <= this.lastTimestampMs) {
      throw new Error(
        `Frame timestamps must increase within a session (got ${frame.timestampMs} after ${this.lastTimestampMs}). Call resetSession() when switching sources.`,
      );
    }
    this.lastTimestampMs = frame.timestampMs;

    const started = performance.now();
    const result = this.landmarker.detectForVideo(frame.image, frame.timestampMs);
    const inferenceMs = performance.now() - started;

    const output = toHolisticSourceOutput(result);
    return {
      frameIndex: frame.index,
      timestampMs: frame.timestampMs,
      provider: this.ref,
      inferenceMs,
      observations: normalizeHolisticOutput(output, this.ref, frame.index, frame.timestampMs),
      source: { format: HOLISTIC_SOURCE_FORMAT, output },
    };
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
