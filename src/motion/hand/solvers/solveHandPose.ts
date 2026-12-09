import { conjugate, fromAxisAngle, fromTwoVectors, multiply, rotate, rotationAngle, IDENTITY_QUAT, type Quat } from "../../math/quaternion.logic";
import { normalize, scale, vec3 } from "../../math/vector3.logic";
import { DISTAL, FINGER_NAMES, RADIAL, type FingerChain, type FingerName, type HandAnatomy } from "../anatomy/handAnatomy";
import type { SolvedFinger, SolvedHandPose, SolvedJoint, SolverAssumptions } from "./solvedHandPose";

/**
 * Rest assumptions, documented and fixed until avatar calibration exists.
 *
 * - Fingers rest straight along the palm's distal axis (no spread); hinges
 *   (PIP, DIP) bend in the parent's distal-palmar plane.
 * - The thumb rests diagonally: distal and radial in equal parts, slightly
 *   palmar. This approximates a humanoid T-pose thumb; avatars differ, which
 *   calibration will address later.
 * - Twist: a bone's rotation about its own axis is not observable from joint
 *   positions. Every joint takes the zero-twist solution (shortest arc for
 *   swings, pure radial-axis rotation for hinges).
 */
export const SOLVER_ASSUMPTIONS: SolverAssumptions = {
  fingerRest: "distal-axis",
  thumbRestDirection: normalize(vec3(1, 1, 0.3))!,
  unobservableTwist: "zero",
};

/** Hinges bend toward the palm: rotating distal toward palmar is a rotation about -radial. */
const HINGE_AXIS = scale(RADIAL, -1);

export function solveHandPose(anatomy: HandAnatomy, assumptions: SolverAssumptions = SOLVER_ASSUMPTIONS): SolvedHandPose {
  const fingers = {} as Record<FingerName, SolvedFinger>;
  for (const name of FINGER_NAMES) {
    const chain = anatomy.fingers[name];
    fingers[name] = name === "thumb" ? solveThumb(chain, assumptions) : solveFinger(chain);
  }
  return {
    side: anatomy.side,
    frameIndex: anatomy.frameIndex,
    timestampMs: anatomy.timestampMs,
    fingers,
    assumptions,
  };
}

/** MCP: swing (flexion + abduction). PIP, DIP: hinges about the parent's radial axis. */
function solveFinger(chain: FingerChain): SolvedFinger {
  const [s0, s1, s2] = chain.segments;
  const mcpRotation = fromTwoVectors(DISTAL, s0);
  const mcp: SolvedJoint = {
    model: "swing",
    rotation: mcpRotation,
    bend: rotationAngle(mcpRotation),
    flexion: Math.atan2(s0.z, s0.x),
    abduction: Math.asin(clamp(s0.y)),
  };
  const pip = solveHinge(mcpRotation, s1);
  const dip = solveHinge(multiply(mcpRotation, pip.rotation), s2);
  return {
    finger: chain.finger,
    joints: [mcp, pip, dip],
    curl: (mcp.flexion ?? 0) + (pip.flexion ?? 0) + (dip.flexion ?? 0),
  };
}

function solveHinge(parentRotation: Quat, segment: FingerChain["segments"][number]): SolvedJoint {
  // The segment as seen from the parent bone's frame, where its rest direction is DISTAL.
  const local = rotate(conjugate(parentRotation), segment);
  // Keep only the distal-palmar component: rotation about -radial.
  const inPlane = Math.hypot(local.x, local.z);
  const flexion = inPlane < 1e-9 ? 0 : Math.atan2(local.z, local.x);
  const rotation = fromAxisAngle(HINGE_AXIS, flexion);
  return {
    model: "hinge",
    rotation,
    bend: Math.abs(flexion),
    flexion,
    hingeResidual: Math.asin(clamp(local.y)),
  };
}

/** Thumb: all three joints are zero-twist swings, each relative to its parent's rest direction. */
function solveThumb(chain: FingerChain, assumptions: SolverAssumptions): SolvedFinger {
  const rest = assumptions.thumbRestDirection;
  let parent: Quat = IDENTITY_QUAT;
  const joints: SolvedJoint[] = [];
  for (const segment of chain.segments) {
    const local = rotate(conjugate(parent), segment);
    const rotation = fromTwoVectors(rest, local);
    joints.push({ model: "swing", rotation, bend: rotationAngle(rotation) });
    parent = multiply(parent, rotation);
  }
  return { finger: chain.finger, joints: [joints[0]!, joints[1]!, joints[2]!] };
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
