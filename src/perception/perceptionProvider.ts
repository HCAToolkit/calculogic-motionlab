import type { CapturedFrame } from "../capture/capturedFrame";
import type { PerceptionFrame, ProviderRef } from "./observations/landmarkObservations";

/** What a provider can observe. Downstream code asks for capabilities, never for a specific provider. */
export type PerceptionCapability =
  | "body-landmarks"
  | "hand-landmarks"
  | "face-landmarks"
  | "face-blendshapes";

export interface PerceptionProvider<TSourceOutput = unknown> {
  readonly ref: ProviderRef;
  readonly capabilities: readonly PerceptionCapability[];
  /** Loads models. Safe to call again after close(). */
  open(): Promise<void>;
  /**
   * Starts a fresh tracking session: clears temporal state so a new frame
   * source (e.g. a replayed clip) starts from the same state every time.
   */
  resetSession(): Promise<void>;
  process(frame: CapturedFrame): PerceptionFrame<TSourceOutput>;
  close(): void;
}
