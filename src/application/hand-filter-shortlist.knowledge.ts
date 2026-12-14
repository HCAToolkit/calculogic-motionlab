import type { OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";

/**
 * The live filtering experiment's shortlist (decisions D1 and D2 on #56;
 * docs/ARCHITECTURE.md, "Live hand filtering, off by default").
 *
 * Application configuration for experimentation, always against the
 * unfiltered reference: not defaults, not tuned values, and not part of the
 * filter. The filter keeps accepting any validated OneEuroRotationParameters;
 * this list only bounds what the first slice's control offers.
 */

export type HandFilterRole = "stronger" | "middle" | "lighter";

export interface HandFilterCandidate {
  readonly role: HandFilterRole;
  /** Short label for the control. */
  readonly label: string;
  readonly parameters: OneEuroRotationParameters;
}

export const HAND_FILTER_SHORTLIST: readonly HandFilterCandidate[] = [
  { role: "stronger", label: "Stronger smoothing", parameters: { minCutoffHz: 0.5, beta: 0.02, derivativeCutoffHz: 1 } },
  { role: "middle", label: "Middle", parameters: { minCutoffHz: 1, beta: 0.05, derivativeCutoffHz: 1 } },
  { role: "lighter", label: "Lighter smoothing", parameters: { minCutoffHz: 2, beta: 0.1, derivativeCutoffHz: 1 } },
];
