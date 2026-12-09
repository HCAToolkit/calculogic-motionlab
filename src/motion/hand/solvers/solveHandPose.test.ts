import { describe, expect, it } from "vitest";
import { POSES, handObservation, poseRotations, withWorldPoints, type HandPose } from "../../../testSupport/syntheticHand";
import { fromAxisAngle, multiply, quatLength, rotate, type Quat } from "../../math/quaternion.logic";
import { vec3 } from "../../math/vector3.logic";
import { FINGER_NAMES, type FingerName } from "../anatomy/handAnatomy";
import { reconstructHandAnatomy } from "../anatomy/reconstructHandAnatomy";
import type { BodySide } from "../../../perception/observations/landmarkObservations";
import { solveHandPose } from "./solveHandPose";
import type { SolvedHandPose } from "./solvedHandPose";
import type { Placement } from "../../../testSupport/syntheticHand";

const DEG = Math.PI / 180;

function solve(side: BodySide, pose: HandPose, placement?: Placement): SolvedHandPose {
  const result = reconstructHandAnatomy(handObservation(side, pose, placement));
  if (result.status !== "reconstructed") throw new Error(`degenerate: ${JSON.stringify(result.degeneracy)}`);
  return solveHandPose(result.anatomy);
}

/** Same rotation (q and -q are equal). */
function expectSameRotation(actual: Quat, expected: Quat, precision = 6) {
  const sign = actual.x * expected.x + actual.y * expected.y + actual.z * expected.z + actual.w * expected.w < 0 ? -1 : 1;
  expect(actual.x * sign).toBeCloseTo(expected.x, precision);
  expect(actual.y * sign).toBeCloseTo(expected.y, precision);
  expect(actual.z * sign).toBeCloseTo(expected.z, precision);
  expect(actual.w * sign).toBeCloseTo(expected.w, precision);
}

function expectRecoversPose(solved: SolvedHandPose, pose: HandPose) {
  const expected = poseRotations(pose);
  for (const finger of FINGER_NAMES) {
    solved.fingers[finger].joints.forEach((joint, i) => expectSameRotation(joint.rotation, expected[finger][i]!));
  }
}

const SIDES: readonly BodySide[] = ["left", "right"];
const NON_THUMB: readonly Exclude<FingerName, "thumb">[] = ["index", "middle", "ring", "little"];

describe("solveHandPose on synthetic poses", () => {
  for (const side of SIDES) {
    it(`${side}: flat hand has every joint at rest`, () => {
      const solved = solve(side, POSES.flat);
      for (const finger of FINGER_NAMES) {
        for (const joint of solved.fingers[finger].joints) expect(joint.bend).toBeCloseTo(0, 6);
      }
    });

    it(`${side}: fist recovers each joint's flexion`, () => {
      const solved = solve(side, POSES.fist);
      for (const finger of NON_THUMB) {
        const [mcp, pip, dip] = solved.fingers[finger].joints;
        expect(mcp.flexion! / DEG).toBeCloseTo(80, 5);
        expect(pip.flexion! / DEG).toBeCloseTo(100, 5);
        expect(dip.flexion! / DEG).toBeCloseTo(60, 5);
        expect(solved.fingers[finger].curl! / DEG).toBeCloseTo(240, 4);
      }
      expectRecoversPose(solved, POSES.fist);
    });

    it(`${side}: pointing has a straight index and curled others`, () => {
      const solved = solve(side, POSES.pointing);
      expect(solved.fingers.index.curl!).toBeCloseTo(0, 6);
      for (const finger of ["middle", "ring", "little"] as const) expect(solved.fingers[finger].curl! / DEG).toBeCloseTo(240, 4);
      expectRecoversPose(solved, POSES.pointing);
    });

    it(`${side}: spread fingers recover abduction toward the thumb side`, () => {
      const solved = solve(side, POSES.spread);
      expect(solved.fingers.index.joints[0].abduction! / DEG).toBeCloseTo(15, 5);
      expect(solved.fingers.middle.joints[0].abduction! / DEG).toBeCloseTo(0, 5);
      expect(solved.fingers.ring.joints[0].abduction! / DEG).toBeCloseTo(-10, 5);
      expect(solved.fingers.little.joints[0].abduction! / DEG).toBeCloseTo(-20, 5);
      expectRecoversPose(solved, POSES.spread);
    });

    it(`${side}: thumb opposition recovers all three thumb joints`, () => {
      const solved = solve(side, POSES.thumbOpposition);
      expect(solved.fingers.thumb.joints[0].bend).toBeGreaterThan(30 * DEG);
      expectRecoversPose(solved, POSES.thumbOpposition);
    });
  }

  it("mirrored left and right hands in mirrored poses solve identically", () => {
    for (const pose of Object.values(POSES)) {
      const left = solve("left", pose);
      const right = solve("right", pose);
      for (const finger of FINGER_NAMES) {
        left.fingers[finger].joints.forEach((joint, i) => expectSameRotation(joint.rotation, right.fingers[finger].joints[i]!.rotation));
      }
    }
  });

  it("is invariant to whole-hand rotation, translation and scale", () => {
    const placements: Placement[] = [
      { rotation: fromAxisAngle(vec3(0.3, 1, -0.4), 2.1) },
      { translation: vec3(0.4, -1.2, 3) },
      { scale: 1000 },
      { scale: 0.01 },
      { rotation: multiply(fromAxisAngle(vec3(1, 0, 0), 2.9), fromAxisAngle(vec3(0, 0, 1), -1.3)), translation: vec3(-5, 2, 0.5), scale: 7 },
    ];
    for (const side of SIDES) {
      const baseline = solve(side, POSES.fist);
      for (const placement of placements) {
        const moved = solve(side, POSES.fist, placement);
        for (const finger of FINGER_NAMES) {
          moved.fingers[finger].joints.forEach((joint, i) => expectSameRotation(joint.rotation, baseline.fingers[finger].joints[i]!.rotation));
        }
      }
    }
  });

  it("produces unit quaternions for every joint", () => {
    for (const side of SIDES) {
      for (const pose of Object.values(POSES)) {
        const solved = solve(side, pose, { rotation: fromAxisAngle(vec3(1, 2, 3), 1) });
        for (const finger of FINGER_NAMES) {
          for (const joint of solved.fingers[finger].joints) expect(quatLength(joint.rotation)).toBeCloseTo(1, 12);
        }
      }
    }
  });

  it("hinges discard sideways bend and report it as residual", () => {
    // Bend the index's middle segment sideways in the PIP's frame by moving its far end radially.
    const base = handObservation("right", POSES.flat);
    const observation = withWorldPoints(base, (points) => {
      const sideways = vec3(0.01, 0, 0); // world +x = radial for a right hand in the default placement
      return points.map((p, i) => (i === 7 || i === 8 ? vec3(p.x + sideways.x, p.y, p.z) : p));
    });
    const result = reconstructHandAnatomy(observation);
    if (result.status !== "reconstructed") throw new Error("degenerate");
    const pip = solveHandPose(result.anatomy).fingers.index.joints[1];
    expect(pip.flexion!).toBeCloseTo(0, 6);
    expect(pip.hingeResidual!).toBeGreaterThan(0.2);
    expect(rotate(pip.rotation, vec3(1, 0, 0)).x).toBeCloseTo(1, 6);
  });
});
