import { describe, expect, it } from "vitest";
import { POSES, handObservation } from "../../../testSupport/syntheticHand";
import { reconstructHandAnatomy } from "../../hand/anatomy/reconstructHandAnatomy";
import { solveHandPose } from "../../hand/solvers/solveHandPose";
import { determinantMat3, quatLength, rotate } from "../../math/quaternion.logic";
import { vec3, type Vec3 } from "../../math/vector3.logic";
import type { BodySide } from "../../../perception/observations/landmarkObservations";
import { UNITY_FINGER_BONES, unityFingerBoneName } from "./fingerBones";
import { ANATOMICAL_TO_UNITY, retargetHandToUnity, type HandJointRotations } from "./retargetHand";
import { HandPoseFilter } from "../../hand/filters/hand-pose-filter.logic";
import type { FilteredHandPose } from "../../hand/filters/filtered-hand-pose.contracts";
import type { SolvedHandPose } from "../../hand/solvers/solvedHandPose";
import { evaluateHand } from "../../hand/tracking/handTracking";

function retarget(side: BodySide, pose = POSES.fist) {
  const anatomy = reconstructHandAnatomy(handObservation(side, pose));
  if (anatomy.status !== "reconstructed") throw new Error("degenerate");
  return retargetHandToUnity(solveHandPose(anatomy.anatomy));
}

const bone = (side: BodySide, name: string, pose = POSES.fist) => retarget(side, pose).bones.find((b) => b.name === name)!;
const expectVec = (actual: Vec3, expected: Vec3) => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.z).toBeCloseTo(expected.z, 6);
};

describe("Unity finger bone names", () => {
  it("covers exactly the 30 HumanBodyBones finger bones", () => {
    expect(UNITY_FINGER_BONES.size).toBe(30);
    expect(unityFingerBoneName("left", "thumb", 0)).toBe("LeftThumbProximal");
    expect(unityFingerBoneName("right", "little", 2)).toBe("RightLittleDistal");
    expect(UNITY_FINGER_BONES.has("LeftHand")).toBe(false);
  });
});

describe("retargetHandToUnity", () => {
  it("emits 15 unit-quaternion finger bones per hand, and nothing else", () => {
    for (const side of ["left", "right"] as const) {
      const pose = retarget(side);
      expect(pose.bones).toHaveLength(15);
      for (const b of pose.bones) {
        expect(UNITY_FINGER_BONES.has(b.name)).toBe(true);
        expect(b.name.startsWith(side === "left" ? "Left" : "Right")).toBe(true);
        expect(quatLength(b.rotation)).toBeCloseTo(1, 12);
      }
    }
  });

  it("uses a T-pose axis mapping of the right handedness per side", () => {
    expect(determinantMat3(ANATOMICAL_TO_UNITY.left)).toBe(-1);
    expect(determinantMat3(ANATOMICAL_TO_UNITY.right)).toBe(1);
  });

  it("curls fingers toward the palm (-y in a palms-down T-pose) on both sides", () => {
    // A 90-degree MCP flexion turns the T-pose finger direction to point palmar.
    const pose = { ...POSES.flat, fingers: { ...POSES.flat.fingers, index: { mcpFlexion: 90, mcpAbduction: 0, pipFlexion: 0, dipFlexion: 0 } } };
    expectVec(rotate(bone("left", "LeftIndexProximal", pose).rotation, vec3(-1, 0, 0)), vec3(0, -1, 0));
    expectVec(rotate(bone("right", "RightIndexProximal", pose).rotation, vec3(1, 0, 0)), vec3(0, -1, 0));
  });

  it("spreads the index toward the thumb (+z, forward) on both sides", () => {
    const pose = { ...POSES.flat, fingers: { ...POSES.flat.fingers, index: { mcpFlexion: 0, mcpAbduction: 90, pipFlexion: 0, dipFlexion: 0 } } };
    expectVec(rotate(bone("left", "LeftIndexProximal", pose).rotation, vec3(-1, 0, 0)), vec3(0, 0, 1));
    expectVec(rotate(bone("right", "RightIndexProximal", pose).rotation, vec3(1, 0, 0)), vec3(0, 0, 1));
  });

  it("gives mirror-image rotations for mirrored hands (x -> -x reflection)", () => {
    const left = retarget("left");
    const right = retarget("right");
    left.bones.forEach((l, i) => {
      const r = right.bones[i]!.rotation;
      // Reflecting across the x = 0 plane maps (x, y, z, w) to (x, -y, -z, w).
      const sign = Math.sign(l.rotation.w * r.w + l.rotation.x * r.x - l.rotation.y * r.y - l.rotation.z * r.z) || 1;
      expect(l.rotation.x).toBeCloseTo(sign * r.x, 9);
      expect(l.rotation.y).toBeCloseTo(sign * -r.y, 9);
      expect(l.rotation.z).toBeCloseTo(sign * -r.z, 9);
      expect(l.rotation.w).toBeCloseTo(sign * r.w, 9);
    });
  });

  it("maps a flat hand to identity rotations (the avatar's T-pose)", () => {
    for (const b of retarget("right", POSES.flat).bones) expect(Math.abs(b.rotation.w)).toBeCloseTo(1, 9);
  });
});

describe("retargeting input: hand joint rotations", () => {
  it("is satisfied as they are by the unfiltered and the filtered pose, and reads only their rotations", () => {
    const evaluation = evaluateHand("left", handObservation("left", POSES.fist));
    if (evaluation.status !== "solved") throw new Error("expected solved");
    const filter = new HandPoseFilter({ minCutoffHz: 1, beta: 0.05, derivativeCutoffHz: 1 });
    const out = filter.update(evaluation, { status: "solved", pose: evaluation.pose }, 0);
    if (out.status !== "solved") throw new Error("expected solved");
    // Both assign to the narrow input without conversion (checked by the type checker).
    const inputs: HandJointRotations[] = [evaluation.pose satisfies SolvedHandPose, out.pose satisfies FilteredHandPose];
    // A passed-through filtered pose holds the solver's rotations, normalized: the same bones.
    const [unfiltered, filtered] = inputs.map(retargetHandToUnity);
    expect(filtered!.bones.map((b) => b.name)).toEqual(unfiltered!.bones.map((b) => b.name));
    filtered!.bones.forEach((b, i) => {
      const u = unfiltered!.bones[i]!.rotation;
      expect(Math.abs(b.rotation.x * u.x + b.rotation.y * u.y + b.rotation.z * u.z + b.rotation.w * u.w)).toBeCloseTo(1, 9);
    });
  });
});
