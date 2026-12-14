import type { FilteredHandOutput } from "../motion/hand/filters/hand-pose-filter.logic";
import type { FilteredHandPose } from "../motion/hand/filters/filtered-hand-pose.contracts";
import type { SolvedHandPose } from "../motion/hand/solvers/solvedHandPose";
import type { HandOutput } from "../motion/hand/tracking/handHoldPolicy";

/**
 * Effective output selection: which pose the application sends for one hand
 * this frame, and what kind it is (docs/ARCHITECTURE.md, "Configured mode and
 * effective output").
 *
 * | Configured mode | Hand condition                 | Selection            |
 * |-----------------|--------------------------------|----------------------|
 * | off             | solved or held                 | unfiltered           |
 * | on              | freshly solved                 | filtered             |
 * | on              | held, with filtered history    | filtered (retained)  |
 * | on              | held, without filtered history | unfiltered-fallback  |
 * | either          | released                       | none                 |
 *
 * The kind describes the selected pose only: not what was transmitted, and
 * not what the receiver applied. An unfiltered fallback is never filtered.
 */

export type HandOutputSelectionKind = "unfiltered" | "filtered" | "unfiltered-fallback" | "none";

export type EffectiveHandOutput =
  | { readonly kind: "unfiltered"; readonly status: "solved" | "held"; readonly pose: SolvedHandPose }
  | { readonly kind: "filtered"; readonly status: "solved" | "held"; readonly pose: FilteredHandPose }
  | { readonly kind: "unfiltered-fallback"; readonly status: "held"; readonly pose: SolvedHandPose }
  | { readonly kind: "none" };

/**
 * Each hand's selection kind on one processed frame, stamped with the
 * selection epoch it was made in. The epoch changes on every configuration
 * change and every hand-stage reset (source start or stop), so a sample read
 * later, at a sampling rate, can be checked against the current epoch: a
 * sample from another configuration or source is never shown as current.
 */
export interface HandOutputSelectionSample {
  readonly epoch: number;
  readonly left: HandOutputSelectionKind;
  readonly right: HandOutputSelectionKind;
}

/** The sample if it was made in the current epoch, otherwise null (nothing selected yet under the current configuration and source). */
export function currentSelection(sample: HandOutputSelectionSample | null, currentEpoch: number): HandOutputSelectionSample | null {
  return sample !== null && sample.epoch === currentEpoch ? sample : null;
}

/**
 * `filtered` is null while filtering is off. The filter decides solved, held
 * and released from the same hold output, so the two agree on the status;
 * the hold output decides release either way.
 */
export function selectHandOutput(hand: { readonly output: HandOutput; readonly filtered: FilteredHandOutput | null }): EffectiveHandOutput {
  const { output, filtered } = hand;
  if (output.status === "released") return { kind: "none" };
  if (filtered === null) return { kind: "unfiltered", status: output.status, pose: output.pose };
  if (filtered.status !== "released" && filtered.pose) return { kind: "filtered", status: output.status, pose: filtered.pose };
  if (output.status === "held") return { kind: "unfiltered-fallback", status: "held", pose: output.pose };
  // Unreachable while the filter follows the hold output: a solved hand always has a filtered pose.
  throw new Error("Filtered output disagrees with the hold output: a freshly solved hand has no filtered pose.");
}
