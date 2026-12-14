import type { BodySide } from "../../../perception/observations/landmarkObservations";
import { fromMat3, multiplyMat3, toMat3, transposeMat3, type Mat3, type Quat } from "../../math/quaternion.logic";
import { FINGER_NAMES, type FingerName } from "../../hand/anatomy/handAnatomy";
import { unityFingerBoneName } from "./fingerBones";

/**
 * Retargeting a hand pose's joint rotations (HandJointRotations: a SolvedHandPose
 * or a FilteredHandPose) onto a Unity normalized humanoid.
 *
 * Target convention (verified against the VMC protocol and Warudo docs):
 * - VMC bone rotations are local (parent-relative) rotations, in Unity's
 *   left-handed coordinates (x right, y up, z forward, character facing +z).
 * - Warudo requires normalized bones: every bone's local rotation is identity
 *   in T-pose, and its axes are aligned with the root's.
 *
 * In that T-pose the hands are flat with palms down:
 *   left hand:  distal -> -x, radial (thumb side) -> +z, palmar -> -y
 *   right hand: distal -> +x, radial (thumb side) -> +z, palmar -> -y
 *
 * A rotation solved in hand anatomical space becomes M * R * M^T in Unity
 * space, where M's columns are those images of the anatomical axes.
 * Rest-pose adaptation is identity: the solver's rest pose (straight fingers,
 * diagonal thumb) is assumed to match the avatar's T-pose until avatar
 * calibration exists.
 */

/**
 * What retargeting reads from a hand pose: its side and timestamp, and each
 * joint's parent-relative rotation in hand anatomical space (unit
 * quaternions), three per finger in joint order. The unfiltered
 * SolvedHandPose and the FilteredHandPose both satisfy it as they are;
 * retargeting needs nothing else from either.
 */
export interface HandJointRotations {
  readonly side: BodySide;
  readonly timestampMs: number;
  readonly fingers: Readonly<Record<FingerName, { readonly joints: readonly [{ readonly rotation: Quat }, { readonly rotation: Quat }, { readonly rotation: Quat }] }>>;
}

export interface RetargetedBone {
  /** Unity HumanBodyBones name, e.g. "LeftIndexProximal". */
  readonly name: string;
  /** Local rotation, Unity coordinates, unit quaternion. */
  readonly rotation: Quat;
}

export interface RetargetedPose {
  readonly target: "unity-humanoid-normalized";
  readonly side: BodySide;
  readonly timestampMs: number;
  readonly bones: readonly RetargetedBone[];
}

/** Columns: images of (distal, radial, palmar) in Unity coordinates. */
export const ANATOMICAL_TO_UNITY: Readonly<Record<BodySide, Mat3>> = {
  left: [
    [-1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  right: [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
};

export function toUnityRotation(side: BodySide, anatomical: Quat): Quat {
  const m = ANATOMICAL_TO_UNITY[side];
  return fromMat3(multiplyMat3(multiplyMat3(m, toMat3(anatomical)), transposeMat3(m)));
}

export function retargetHandToUnity(pose: HandJointRotations): RetargetedPose {
  const bones: RetargetedBone[] = [];
  for (const finger of FINGER_NAMES) {
    pose.fingers[finger].joints.forEach((joint, index) => {
      bones.push({
        name: unityFingerBoneName(pose.side, finger, index as 0 | 1 | 2),
        rotation: toUnityRotation(pose.side, joint.rotation),
      });
    });
  }
  return { target: "unity-humanoid-normalized", side: pose.side, timestampMs: pose.timestampMs, bones };
}
