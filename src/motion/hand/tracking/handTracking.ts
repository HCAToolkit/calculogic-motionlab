import type { BodySide, HandLandmarkObservation } from "../../../perception/observations/landmarkObservations";
import { reconstructHandAnatomy } from "../anatomy/reconstructHandAnatomy";
import type { HandAnatomy, HandDegeneracy } from "../anatomy/handAnatomy";
import { solveHandPose } from "../solvers/solveHandPose";
import type { SolvedHandPose } from "../solvers/solvedHandPose";

/**
 * Hand tracking states, each owned by one stage:
 *
 *   observed    perception produced a hand observation (input to reconstruction)
 *   missing     perception produced no observation for this side
 *   degenerate  an observation exists but its geometry cannot be reconstructed
 *   solved      anatomy reconstructed and joint rotations solved this frame
 *   held        hold policy: no fresh solve, the last solved pose is still output
 *   released    hold policy: the hold expired; nothing is output for this hand
 *
 * evaluateHand covers observed -> solved | degenerate | missing. HandHoldPolicy
 * turns that per-frame evaluation into what downstream consumers output.
 * The solver never holds, and the policy never solves.
 */
export type HandTrackingStatus = "observed" | "missing" | "degenerate" | "solved" | "held" | "released";

/** The result of one frame for one hand, before any hold policy. */
export type HandEvaluation =
  | { readonly status: "missing"; readonly side: BodySide }
  | {
      readonly status: "degenerate";
      readonly side: BodySide;
      readonly observation: HandLandmarkObservation;
      readonly degeneracy: HandDegeneracy;
    }
  | {
      readonly status: "solved";
      readonly side: BodySide;
      readonly observation: HandLandmarkObservation;
      readonly anatomy: HandAnatomy;
      readonly pose: SolvedHandPose;
    };

export function evaluateHand(side: BodySide, observation: HandLandmarkObservation | undefined): HandEvaluation {
  if (!observation) return { status: "missing", side };
  const anatomy = reconstructHandAnatomy(observation);
  if (anatomy.status === "degenerate") {
    return { status: "degenerate", side, observation, degeneracy: anatomy.degeneracy };
  }
  return { status: "solved", side, observation, anatomy: anatomy.anatomy, pose: solveHandPose(anatomy.anatomy) };
}
