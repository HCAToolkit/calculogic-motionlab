import { describe, expect, it } from "vitest";
import { fromAxisAngle } from "../motion/math/quaternion.logic";
import { DISTAL } from "../motion/hand/anatomy/handAnatomy";
import { oneEuroParameterSetId, type OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { HINGE_AXIS, angleAbout } from "../motion/hand/filters/joint-model.logic";
import { stepJointFilter, type JointFilterState } from "../motion/hand/filters/one-euro-rotation.logic";
import { HAND_FILTER_SHORTLIST } from "./hand-filter-shortlist.knowledge";

describe("hand filter shortlist", () => {
  it("holds exactly the three adopted parameter sets, in order from stronger to lighter", () => {
    expect(HAND_FILTER_SHORTLIST.map((c) => [c.role, oneEuroParameterSetId(c.parameters)])).toEqual([
      ["stronger", "one-euro-mc0.5-b0.02-dc1"],
      ["middle", "one-euro-mc1-b0.05-dc1"],
      ["lighter", "one-euro-mc2-b0.1-dc1"],
    ]);
  });
});

/**
 * The timing tendencies docs/ARCHITECTURE.md lists for the shortlisted sets
 * ("Lifecycle", "Time"), checked rather than assumed. One hinge joint moves at
 * 60°/s, 30 fps, then takes one more 2° step over a shorter or longer interval.
 */
describe("timing tendencies of the shortlisted sets", () => {
  const DEG = Math.PI / 180;
  const FRAME_MS = 1000 / 30;
  const lastStep = (parameters: OneEuroRotationParameters, intervalMs: number) => {
    let state: JointFilterState | null = null;
    let t = 0;
    for (let i = 0; i < 10; i++, t += FRAME_MS) {
      state = stepJointFilter(state, fromAxisAngle(HINGE_AXIS, 2 * i * DEG), t, parameters, "hinge", DISTAL).state;
    }
    const before = angleAbout(state!.output, HINGE_AXIS) / DEG;
    const step = stepJointFilter(state, fromAxisAngle(HINGE_AXIS, 20 * DEG), t - FRAME_MS + intervalMs, parameters, "hinge", DISTAL);
    const after = angleAbout(step.output.rotation, HINGE_AXIS) / DEG;
    return { passedThrough: step.passedThrough, speed: step.state.speedDegPerS, covered: (after - before) / (20 - before) };
  };

  for (const { role, parameters } of HAND_FILTER_SHORTLIST) {
    it(`${role}: a very short interval raises the speed estimate, yet the step moves the output less than a regular one`, () => {
      const regular = lastStep(parameters, FRAME_MS);
      const bunched = lastStep(parameters, 2);
      expect(bunched.passedThrough).toBe(false);
      expect(bunched.speed).toBeGreaterThan(regular.speed);
      expect(bunched.covered).toBeLessThan(regular.covered);
    });

    it(`${role}: a long interval moves the output most of the way, without being a passthrough`, () => {
      const covered = [FRAME_MS, 300, 1000, 3000].map((ms) => lastStep(parameters, ms));
      for (let i = 1; i < covered.length; i++) expect(covered[i]!.covered).toBeGreaterThan(covered[i - 1]!.covered);
      expect(covered[2]!.covered).toBeGreaterThan(0.8);
      expect(covered.every((c) => !c.passedThrough && c.covered < 1)).toBe(true);
    });
  }
});
