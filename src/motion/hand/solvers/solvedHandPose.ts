import type { BodySide } from "../../../perception/observations/landmarkObservations";
import type { Quat } from "../../math/quaternion.logic";
import type { FingerName, HandAnatomicalVec3 } from "../anatomy/handAnatomy";

/**
 * SolvedHandPose: parent-relative joint rotations in hand anatomical space
 * (x distal, y radial, z palmar). Avatar-free: a rotation here says how a
 * joint turned relative to its parent's rest direction, not how any skeleton's
 * bone axes are laid out. Retargeting maps it onto a target skeleton.
 *
 * Parent chain: palm frame -> joint 0 -> joint 1 -> joint 2. The rest pose is
 * every finger straight along the rest direction in SOLVER_ASSUMPTIONS.
 */

/** Joint 0..2 of each chain: fingers MCP, PIP, DIP; thumb CMC, MCP, IP. */
export type JointIndex = 0 | 1 | 2;

export const JOINT_NAMES: Readonly<Record<FingerName, readonly [string, string, string]>> = {
  thumb: ["CMC", "MCP", "IP"],
  index: ["MCP", "PIP", "DIP"],
  middle: ["MCP", "PIP", "DIP"],
  ring: ["MCP", "PIP", "DIP"],
  little: ["MCP", "PIP", "DIP"],
};

export type JointModel =
  /** Two degrees of freedom: shortest-arc swing from the rest direction, zero twist. */
  | "swing"
  /** One degree of freedom about the radial axis; the radial component of the observation is discarded. */
  | "hinge";

export interface SolvedJoint {
  readonly model: JointModel;
  /** Rotation relative to the parent, in hand anatomical space. Unit quaternion. */
  readonly rotation: Quat;
  /** Total rotation angle in radians. */
  readonly bend: number;
  /** Fingers only: radians toward the palm (negative = hyperextension). */
  readonly flexion?: number;
  /** Fingers' joint 0 only: radians toward the thumb side. */
  readonly abduction?: number;
  /** Hinges only: radians of observed sideways bend that the hinge model discarded. Large values mean a poor fit. */
  readonly hingeResidual?: number;
}

export interface SolvedFinger {
  readonly finger: FingerName;
  readonly joints: readonly [SolvedJoint, SolvedJoint, SolvedJoint];
  /** Fingers only: sum of joint flexions, radians. A convenient scalar for gesture consumers. */
  readonly curl?: number;
}

export interface SolverAssumptions {
  /** Fingers rest straight along the palm's distal axis; hinges bend in the distal-palmar plane. */
  readonly fingerRest: "distal-axis";
  /** Rest direction of the thumb's first segment (CMC to MCP), in hand anatomical space. */
  readonly thumbRestDirection: HandAnatomicalVec3;
  /** Twist about a bone's own axis cannot be observed from landmark positions alone. */
  readonly unobservableTwist: "zero";
}

export interface SolvedHandPose {
  readonly side: BodySide;
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly fingers: Readonly<Record<FingerName, SolvedFinger>>;
  readonly assumptions: SolverAssumptions;
}
