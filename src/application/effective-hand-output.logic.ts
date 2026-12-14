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
