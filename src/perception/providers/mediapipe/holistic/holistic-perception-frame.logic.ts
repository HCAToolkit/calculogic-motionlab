import type { PerceptionFrame, ProviderRef } from "../../../observations/landmarkObservations";
import { HOLISTIC_SOURCE_FORMAT, type HolisticSourceOutput } from "./holisticSourceOutput";
import { normalizeHolisticOutput } from "./normalizeHolisticOutput";

/**
 * Turns one Holistic result into a PerceptionFrame: the normalized
 * observations beside the unmodified output. Shared by live inference
 * (HolisticProvider.process) and offline analysis of recorded observations,
 * so both interpret a result the same way. Pure: it loads no runtime, touches
 * no browser API and runs no inference.
 */
export function holisticPerceptionFrame(
  output: HolisticSourceOutput,
  provider: ProviderRef,
  frame: { readonly index: number; readonly timestampMs: number },
  inferenceMs: number,
): PerceptionFrame<HolisticSourceOutput> {
  return {
    frameIndex: frame.index,
    timestampMs: frame.timestampMs,
    provider,
    inferenceMs,
    observations: normalizeHolisticOutput(output, provider, frame.index, frame.timestampMs),
    source: { format: HOLISTIC_SOURCE_FORMAT, output },
  };
}
