import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import type { ReplayPacing } from "../recording/clipReplaySource";

/**
 * Low-frequency application state (changes on commands, not per frame).
 * Per-frame data (latest result, stats) is read from the pipeline directly so
 * that inference never drives React re-renders.
 */

export type SourceState =
  | { readonly status: "idle" }
  | { readonly status: "starting"; readonly kind: "camera" | "replay" }
  | { readonly status: "running"; readonly kind: "camera" }
  | { readonly status: "running"; readonly kind: "replay"; readonly clipName: string; readonly frameCount: number };

export type ProviderState =
  | { readonly status: "loading"; readonly description: string }
  | { readonly status: "ready"; readonly description: string }
  | { readonly status: "error"; readonly description: string; readonly error: string };

export type RecordingState =
  | { readonly status: "idle" }
  | { readonly status: "recording"; readonly clipName: string }
  | { readonly status: "finishing"; readonly clipName: string }
  | { readonly status: "saved"; readonly clipName: string; readonly frameCount: number };

export interface AppState {
  readonly source: SourceState;
  readonly provider: ProviderState;
  readonly delegate: InferenceDelegate;
  readonly recording: RecordingState;
  readonly replayPacing: ReplayPacing;
  readonly clipStorageSupported: boolean;
  readonly lastError: string | null;
}
