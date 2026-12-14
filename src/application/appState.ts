import type { MotionQualityEnd } from "../diagnostics/hand-motion-quality.results";
import type { SessionEnd } from "../diagnostics/perception-benchmark.logic";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import type { OverlayVisibility } from "../diagnostics/viewer-overlays.logic";
import type { OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import type { ReplayPacing } from "../recording/clipReplaySource";

/**
 * Low-frequency application state (changes on commands, not per frame).
 * Per-frame data (latest snapshot, stats) is read from the pipeline directly
 * so that inference never drives React re-renders.
 *
 * Transitional states (selecting, starting, stopping, preparing, finishing)
 * are real states: commands check them, so overlapping operations from the UI
 * or a future MCP client cannot interleave.
 */

export type SourceKind = "camera" | "replay";

export type SourceState =
  | { readonly status: "idle" }
  | { readonly status: "selecting"; readonly kind: "replay" }
  | { readonly status: "starting"; readonly kind: SourceKind }
  | { readonly status: "running"; readonly kind: "camera" }
  | { readonly status: "running"; readonly kind: "replay"; readonly clipName: string; readonly frameCount: number }
  | { readonly status: "stopping"; readonly kind: SourceKind };

export type ProviderState =
  | { readonly status: "loading"; readonly description: string }
  | {
      readonly status: "ready";
      readonly description: string;
      /** null when the provider reports no model provenance. */
      readonly modelVerification: "verified" | "custom-unverified" | null;
    }
  | { readonly status: "error"; readonly description: string; readonly error: string };

export type RecordingState =
  | { readonly status: "idle" }
  | { readonly status: "preparing" }
  | { readonly status: "recording"; readonly clipName: string }
  | { readonly status: "finishing"; readonly clipName: string }
  | {
      readonly status: "saved";
      readonly clipName: string;
      readonly frameCount: number;
      readonly framesSkipped: number;
      /** Present when a write failed: the clip holds only the frames saved before it, and still replays. */
      readonly partial?: { readonly failure: string };
    };

/** Finger output to the local VMC bridge (and from there to Warudo or another VMC receiver). */
export type VmcOutputState =
  | { readonly status: "off" }
  | { readonly status: "connecting"; readonly url: string }
  | { readonly status: "connected"; readonly url: string }
  | { readonly status: "error"; readonly url: string; readonly error: string };

/**
 * The configured hand filter (docs/ARCHITECTURE.md, "Live hand filtering, off
 * by default"). Off on every page load; not persisted. The configured mode
 * says nothing about which pose each hand is sending: that is the effective
 * output per hand, read from PerceptionApp.handOutputSelection.
 */
export type HandFilterState =
  | { readonly status: "off" }
  | { readonly status: "on"; readonly parameterSetId: string; readonly parameters: OneEuroRotationParameters };

/** A perception benchmark session (issue #15). Its per-frame progress is read from PerceptionApp.benchmark, not kept here. */
export type BenchmarkState =
  | { readonly status: "idle" }
  | { readonly status: "active"; readonly plan: "live" | "replay" }
  | {
      readonly status: "complete";
      readonly plan: "live" | "replay";
      readonly endedBy: SessionEnd;
      /** The clip recorded during the window is still being finished: the report is preliminary until it is. */
      readonly awaitingFinalization: boolean;
    };

/**
 * A motion-quality session (issue #29). It collects from the next processed
 * frame until it is stopped or its source ends, so it never spans two sources.
 * Its frames are read from PerceptionApp.motionQuality, not kept here.
 */
export type MotionQualityState =
  | { readonly status: "idle" }
  | { readonly status: "active" }
  | { readonly status: "complete"; readonly endedBy: MotionQualityEnd };

/** What the landmark viewer shows (docs/ARCHITECTURE.md, "Viewer privacy screen"). Part of a benchmark's run configuration. */
export interface ViewerOptions {
  /** How camera pixels are shown. */
  readonly privacyMode: ViewerPrivacyMode;
  /** Which diagnostic overlays are drawn, each independent of `privacyMode` and of the others. */
  readonly overlays: OverlayVisibility;
}

/** A change to the viewer options: only the fields and overlays given change. */
export interface ViewerOptionsChange {
  readonly privacyMode?: ViewerPrivacyMode;
  readonly overlays?: Partial<OverlayVisibility>;
}

export interface AppState {
  readonly source: SourceState;
  readonly provider: ProviderState;
  readonly delegate: InferenceDelegate;
  /** Whether the provider computes face blendshapes. A run option: changing it reloads the model. */
  readonly faceBlendshapes: boolean;
  readonly recording: RecordingState;
  readonly replayPacing: ReplayPacing;
  readonly clipStorageSupported: boolean;
  readonly vmcOutput: VmcOutputState;
  readonly handFilter: HandFilterState;
  readonly viewer: ViewerOptions;
  readonly benchmark: BenchmarkState;
  readonly motionQuality: MotionQualityState;
  readonly lastError: string | null;
}
