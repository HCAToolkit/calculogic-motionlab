import { describe, expect, it } from "vitest";
import { POSES, handObservation, withWorldPoints } from "../../../testSupport/syntheticHand";
import { vec3 } from "../../math/vector3.logic";
import { HandHoldPolicy } from "./handHoldPolicy";
import { evaluateHand } from "./handTracking";

const at = (timestampMs: number) => handObservation("left", POSES.fist, {}, { timestampMs, frameIndex: timestampMs });

describe("evaluateHand", () => {
  it("separates missing, degenerate and solved", () => {
    expect(evaluateHand("left", undefined)).toEqual({ status: "missing", side: "left" });
    const collapsed = withWorldPoints(at(0), (p) => p.map(() => vec3(0, 0, 0)));
    expect(evaluateHand("left", collapsed)).toMatchObject({ status: "degenerate", degeneracy: { code: "palm-collapsed" } });
    expect(evaluateHand("left", at(0)).status).toBe("solved");
  });
});

describe("HandHoldPolicy", () => {
  it("outputs a fresh solve as solved", () => {
    const policy = new HandHoldPolicy({ holdMs: 300 });
    expect(policy.update(evaluateHand("left", at(0)), 0)).toMatchObject({ status: "solved" });
  });

  it("holds the last solved pose through a short dropout, then releases it", () => {
    const policy = new HandHoldPolicy({ holdMs: 300 });
    const solved = policy.update(evaluateHand("left", at(1000)), 1000);
    const held = policy.update(evaluateHand("left", undefined), 1200);
    expect(held).toMatchObject({ status: "held", cause: "missing", ageMs: 200 });
    expect(held.status === "held" && solved.status === "solved" && held.pose === solved.pose).toBe(true);
    expect(policy.update(evaluateHand("left", undefined), 1300)).toMatchObject({ status: "held", ageMs: 300 });
    expect(policy.update(evaluateHand("left", undefined), 1301)).toEqual({ status: "released", cause: "missing" });
    // Released stays released, even within holdMs of the old solve's time.
    expect(policy.update(evaluateHand("left", undefined), 1100)).toEqual({ status: "released", cause: "missing" });
  });

  it("holds through degenerate frames and records the cause", () => {
    const policy = new HandHoldPolicy({ holdMs: 300 });
    policy.update(evaluateHand("left", at(0)), 0);
    const collapsed = withWorldPoints(at(33), (p) => p.map(() => vec3(0, 0, 0)));
    expect(policy.update(evaluateHand("left", collapsed), 33)).toMatchObject({ status: "held", cause: "degenerate" });
  });

  it("releases immediately when nothing was ever solved", () => {
    expect(new HandHoldPolicy().update(evaluateHand("right", undefined), 0)).toEqual({ status: "released", cause: "missing" });
  });

  it("tracks sides independently and forgets everything on reset", () => {
    const policy = new HandHoldPolicy({ holdMs: 300 });
    policy.update(evaluateHand("left", at(0)), 0);
    expect(policy.update(evaluateHand("right", undefined), 10)).toMatchObject({ status: "released" });
    expect(policy.update(evaluateHand("left", undefined), 10)).toMatchObject({ status: "held" });
    policy.reset();
    expect(policy.update(evaluateHand("left", undefined), 20)).toMatchObject({ status: "released" });
  });

  it("does not hold across a timeline that went backwards (new source without reset)", () => {
    const policy = new HandHoldPolicy({ holdMs: 300 });
    policy.update(evaluateHand("left", at(5000)), 5000);
    expect(policy.update(evaluateHand("left", undefined), 0)).toMatchObject({ status: "released" });
  });
});
