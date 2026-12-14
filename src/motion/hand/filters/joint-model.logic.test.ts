import { describe, expect, it } from "vitest";
import { POSES, handObservation, type HandPose } from "../../../testSupport/syntheticHand";
import { angularDistance, fromAxisAngle, fromTwoVectors, multiply, rotate } from "../../math/quaternion.logic";
import { dot, normalize, vec3 } from "../../math/vector3.logic";
import { DISTAL, FINGER_NAMES, PALMAR, RADIAL } from "../anatomy/handAnatomy";
import { reconstructHandAnatomy } from "../anatomy/reconstructHandAnatomy";
import { SOLVER_ASSUMPTIONS, solveHandPose } from "../solvers/solveHandPose";
import type { JointIndex } from "../solvers/solvedHandPose";
import { HINGE_AXIS, angleAbout, constrainToJointModel, jointAnglesOf, jointModelOf, restDirectionOf, wrapAngle } from "./joint-model.logic";

const DEG = Math.PI / 180;
const THUMB_REST = SOLVER_ASSUMPTIONS.thumbRestDirection;

function solve(pose: HandPose) {
  const result = reconstructHandAnatomy(handObservation("left", pose));
  if (result.status !== "reconstructed") throw new Error("degenerate");
  return solveHandPose(result.anatomy);
}

/** Twist of q about the direction: the rotation left after removing the swing that carries it. */
function twistAbout(q: ReturnType<typeof fromAxisAngle>, direction: typeof DISTAL): number {
  const swing = fromTwoVectors(direction, rotate(q, direction));
  return angularDistance(q, swing);
}

describe("joint models and rest directions", () => {
  it("follow the solver: swings for the thumb and MCPs, hinges for PIP and DIP", () => {
    expect(jointModelOf("thumb", 1)).toBe("swing");
    expect(jointModelOf("index", 0)).toBe("swing");
    expect(jointModelOf("index", 1)).toBe("hinge");
    expect(jointModelOf("little", 2)).toBe("hinge");
    expect(restDirectionOf("thumb", SOLVER_ASSUMPTIONS)).toEqual(THUMB_REST);
    expect(restDirectionOf("ring", SOLVER_ASSUMPTIONS)).toEqual(DISTAL);
  });

  it("wraps angles to (−π, π]", () => {
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(3 * Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 12);
    expect(angleAbout(fromAxisAngle(HINGE_AXIS, 200 * DEG), HINGE_AXIS)).toBeCloseTo(-160 * DEG, 10);
  });
});

describe("constrainToJointModel", () => {
  it("leaves a hinge rotation unchanged and projects off-axis rotation onto the hinge", () => {
    const hinge = fromAxisAngle(HINGE_AXIS, 70 * DEG);
    const unchanged = constrainToJointModel("hinge", hinge, DISTAL);
    expect(unchanged.discarded).toBeLessThan(1e-7);
    expect(angularDistance(unchanged.rotation, hinge)).toBeLessThan(1e-7);

    const offAxis = multiply(fromAxisAngle(DISTAL, 8 * DEG), hinge);
    const projected = constrainToJointModel("hinge", offAxis, DISTAL);
    expect(projected.discarded).toBeGreaterThan(5 * DEG);
    const axisDot = Math.abs(dot(normalize(vec3(projected.rotation.x, projected.rotation.y, projected.rotation.z))!, HINGE_AXIS));
    expect(axisDot).toBeCloseTo(1, 10);
    expect(projected.discarded).toBeCloseTo(angularDistance(offAxis, projected.rotation), 12);
  });

  it("is sign-independent: q and −q project to the same rotation", () => {
    const q = multiply(fromAxisAngle(DISTAL, 5 * DEG), fromAxisAngle(HINGE_AXIS, 40 * DEG));
    const negated = { x: -q.x, y: -q.y, z: -q.z, w: -q.w };
    for (const model of ["hinge", "swing"] as const) {
      expect(angularDistance(constrainToJointModel(model, q, DISTAL).rotation, constrainToJointModel(model, negated, DISTAL).rotation)).toBeLessThan(1e-9);
    }
  });

  for (const [label, rest] of [["finger MCP (distal rest)", DISTAL], ["thumb (thumbRestDirection)", THUMB_REST]] as const) {
    it(`removes twist about the rest direction for a ${label} swing, keeping where the rest direction points`, () => {
      const swing = fromTwoVectors(rest, normalize(vec3(0.6, 0.3, 0.7))!);
      expect(constrainToJointModel("swing", swing, rest).discarded).toBeLessThan(1e-7);

      const twisted = multiply(swing, fromAxisAngle(rest, 25 * DEG));
      const projected = constrainToJointModel("swing", twisted, rest);
      expect(projected.discarded).toBeCloseTo(25 * DEG, 8);
      expect(twistAbout(projected.rotation, rest)).toBeLessThan(1e-7);
      const pointed = rotate(projected.rotation, rest);
      const expected = rotate(twisted, rest);
      expect(dot(pointed, expected)).toBeCloseTo(1, 10);
    });
  }

  it("uses the thumb's own rest direction: a distal-rest swing isn't zero-twist about thumbRestDirection", () => {
    const distalSwing = fromTwoVectors(DISTAL, normalize(vec3(0.2, 0.9, 0.4))!);
    expect(twistAbout(distalSwing, THUMB_REST)).toBeGreaterThan(1e-3);
    expect(twistAbout(constrainToJointModel("swing", distalSwing, THUMB_REST).rotation, THUMB_REST)).toBeLessThan(1e-7);
  });
});

describe("jointAnglesOf", () => {
  for (const [name, pose] of Object.entries(POSES)) {
    it(`reproduces the solver's stored angles for the ${name} pose`, () => {
      const solved = solve(pose);
      for (const finger of FINGER_NAMES) {
        let curl = 0;
        solved.fingers[finger].joints.forEach((joint, i) => {
          const derived = jointAnglesOf(finger, i as JointIndex, joint.rotation);
          expect(derived.bend).toBeCloseTo(joint.bend, 9);
          if (joint.flexion === undefined) expect(derived.flexion).toBeUndefined();
          else expect(derived.flexion).toBeCloseTo(joint.flexion, 9);
          if (joint.abduction === undefined) expect(derived.abduction).toBeUndefined();
          else expect(derived.abduction).toBeCloseTo(joint.abduction, 9);
          curl += derived.flexion ?? 0;
        });
        if (solved.fingers[finger].curl !== undefined) expect(curl).toBeCloseTo(solved.fingers[finger].curl!, 9);
      }
    });
  }

  it("derives MCP flexion and abduction from where the distal axis points", () => {
    const direction = normalize(vec3(Math.cos(20 * DEG) * Math.cos(30 * DEG), Math.sin(20 * DEG), Math.cos(20 * DEG) * Math.sin(30 * DEG)))!;
    const angles = jointAnglesOf("index", 0, fromTwoVectors(DISTAL, direction));
    expect(angles.flexion).toBeCloseTo(30 * DEG, 10);
    expect(angles.abduction).toBeCloseTo(20 * DEG, 10);
    expect(RADIAL.y).toBe(1);
    expect(PALMAR.z).toBe(1);
  });
});
