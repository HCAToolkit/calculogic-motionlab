import { angularDistance, fromAxisAngle, fromTwoVectors, normalizeQuat, rotate, rotationAngle, type Quat } from "../../math/quaternion.logic";
import { scale } from "../../math/vector3.logic";
import { DISTAL, RADIAL, type FingerName, type HandAnatomicalVec3 } from "../anatomy/handAnatomy";
import type { JointIndex, JointModel, SolverAssumptions } from "../solvers/solvedHandPose";

/**
 * The solver's joint models, read as constraints on a rotation (issue #49;
 * docs/ARCHITECTURE.md, "Offline rotation filtering (One Euro)").
 *
 * It introduces no anatomy of its own: the joint models, rest directions and
 * angle formulas are the solver's (solvers/solveHandPose.ts). Applied to an
 * unfiltered solved pose, the derived angles equal the solver's stored ones
 * (tested), so a filtered pose's angles mean the same as the unfiltered pose's.
 */

/** Hinges bend toward the palm: a rotation about −radial, as in the solver. */
export const HINGE_AXIS: HandAnatomicalVec3 = scale(RADIAL, -1);

/** The solver's joint model for a finger's joint. */
export function jointModelOf(finger: FingerName, joint: JointIndex): JointModel {
  return finger === "thumb" || joint === 0 ? "swing" : "hinge";
}

/**
 * A swing's rest direction in its parent's frame: the distal axis for finger
 * MCPs, `thumbRestDirection` for each thumb joint. Hinges rest along the
 * distal axis too and bend about HINGE_AXIS.
 */
export function restDirectionOf(finger: FingerName, assumptions: SolverAssumptions): HandAnatomicalVec3 {
  return finger === "thumb" ? assumptions.thumbRestDirection : DISTAL;
}

const TAU = 2 * Math.PI;

/** Wraps an angle to (−π, π]. */
export function wrapAngle(angle: number): number {
  const wrapped = angle - TAU * Math.floor((angle + Math.PI) / TAU);
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/** The signed angle of q about the unit axis, in (−π, π]: 2·atan2(v·a, w) with w made non-negative. */
export function angleAbout(q: Quat, axis: HandAnatomicalVec3): number {
  const u = normalizeQuat(q);
  const sign = u.w < 0 ? -1 : 1;
  return wrapAngle(2 * Math.atan2(sign * (u.x * axis.x + u.y * axis.y + u.z * axis.z), sign * u.w));
}

export interface ConstrainedRotation {
  readonly rotation: Quat;
  /** Angle between the input and its projection, radians. */
  readonly discarded: number;
}

/**
 * Projects a rotation onto the joint model:
 * - hinge: the rotation about HINGE_AXIS by the input's angle about it;
 * - swing: the shortest arc from the rest direction to the rotated rest
 *   direction (the solver's construction), which removes twist about the rest
 *   direction. A 180° swing uses the solver's deterministic axis.
 * A rotation that already fits the model comes back unchanged, up to rounding.
 */
export function constrainToJointModel(model: JointModel, rotation: Quat, rest: HandAnatomicalVec3): ConstrainedRotation {
  const input = normalizeQuat(rotation);
  const constrained = model === "hinge" ? fromAxisAngle(HINGE_AXIS, angleAbout(input, HINGE_AXIS)) : fromTwoVectors(rest, rotate(input, rest));
  return { rotation: constrained, discarded: angularDistance(input, constrained) };
}

export interface DerivedJointAngles {
  readonly bend: number;
  readonly flexion?: number;
  readonly abduction?: number;
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * A joint's angles from its (constrained) rotation, by the solver's formulas:
 * - finger MCP (swing from distal): flexion atan2(d.z, d.x), abduction asin(d.y), d the rotated distal axis;
 * - hinge: flexion is the angle about HINGE_AXIS, bend its magnitude;
 * - every swing: bend is the rotation angle.
 */
export function jointAnglesOf(finger: FingerName, joint: JointIndex, rotation: Quat): DerivedJointAngles {
  const model = jointModelOf(finger, joint);
  if (model === "hinge") {
    const flexion = angleAbout(rotation, HINGE_AXIS);
    return { bend: Math.abs(flexion), flexion };
  }
  const bend = rotationAngle(rotation);
  if (finger === "thumb") return { bend };
  const d = rotate(normalizeQuat(rotation), DISTAL);
  return { bend, flexion: Math.atan2(d.z, d.x), abduction: Math.asin(clamp(d.y)) };
}
