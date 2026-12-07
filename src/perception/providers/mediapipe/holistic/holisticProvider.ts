import { HolisticLandmarker } from "@mediapipe/tasks-vision";
import type { CapturedFrame } from "../../../../capture/capturedFrame";
import type { PerceptionFrame, ProviderProvenance, ProviderRef } from "../../../observations/landmarkObservations";
import type { PerceptionCapability, PerceptionProvider } from "../../../perceptionProvider";
import { loadModelAsset, verifyModelAsset, type ModelAssetPolicy } from "../modelAsset";
import { loadVisionRuntime, type InferenceDelegate } from "../visionRuntime";
import { HOLISTIC_SOURCE_FORMAT, toHolisticSourceOutput, type HolisticSourceOutput } from "./holisticSourceOutput";
import { normalizeHolisticOutput } from "./normalizeHolisticOutput";

/** Pinned to model version 1 rather than `latest`, so results stay reproducible. */
export const HOLISTIC_MODEL = {
  url: "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task",
  sha256: "e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8",
} as const;

export interface HolisticProviderOptions {
  readonly delegate: InferenceDelegate;
  readonly outputFaceBlendshapes: boolean;
  /** An experimental model in place of the pinned one. Loads unverified, and is marked so in provenance. */
  readonly customModelUrl?: string;
}

export class HolisticProvider implements PerceptionProvider<HolisticSourceOutput> {
  readonly capabilities: readonly PerceptionCapability[];

  private landmarker: HolisticLandmarker | null = null;
  private modelBytes: Uint8Array | null = null;
  private currentRef: ProviderRef;
  private lastTimestampMs = -Infinity;

  constructor(private readonly options: HolisticProviderOptions) {
    this.currentRef = { id: "mediapipe.holistic", model: `holistic_landmarker float16 v1 (${options.delegate})` };
    this.capabilities = options.outputFaceBlendshapes
      ? ["body-landmarks", "hand-landmarks", "face-landmarks", "face-blendshapes"]
      : ["body-landmarks", "hand-landmarks", "face-landmarks"];
  }

  get ref(): ProviderRef {
    return this.currentRef;
  }

  async open(): Promise<void> {
    if (this.landmarker) return;
    const runtime = await loadVisionRuntime();
    if (!this.modelBytes) {
      const policy: ModelAssetPolicy = this.options.customModelUrl
        ? { kind: "custom", url: this.options.customModelUrl }
        : { kind: "pinned", ...HOLISTIC_MODEL };
      const asset = await loadModelAsset(policy.url);
      const verification = verifyModelAsset(asset, policy);
      this.modelBytes = asset.bytes;
      const provenance: ProviderProvenance = {
        runtime: { name: "@mediapipe/tasks-vision", version: __MEDIAPIPE_TASKS_VISION_VERSION__ },
        modelAsset: {
          url: asset.url,
          sha256: asset.sha256,
          byteLength: asset.bytes.byteLength,
          verification,
          ...(policy.kind === "pinned" ? { expectedSha256: policy.sha256 } : {}),
        },
        configuration: {
          delegate: this.options.delegate,
          runningMode: "VIDEO",
          outputFaceBlendshapes: this.options.outputFaceBlendshapes,
          outputPoseSegmentationMasks: false,
        },
      };
      this.currentRef = { ...this.currentRef, provenance };
    }
    this.landmarker = await HolisticLandmarker.createFromOptions(runtime, {
      baseOptions: { modelAssetBuffer: this.modelBytes, delegate: this.options.delegate },
      runningMode: "VIDEO",
      outputFaceBlendshapes: this.options.outputFaceBlendshapes,
      outputPoseSegmentationMasks: false,
    });
    this.lastTimestampMs = -Infinity;
  }

  /** Recreates the landmarker: the only way to fully clear its tracking state. */
  async resetSession(): Promise<void> {
    this.landmarker?.close();
    this.landmarker = null;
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
      provider: this.currentRef,
      inferenceMs,
      observations: normalizeHolisticOutput(output, this.currentRef, frame.index, frame.timestampMs),
      source: { format: HOLISTIC_SOURCE_FORMAT, output },
    };
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
