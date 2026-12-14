import { describe, expect, it } from "vitest";
import { curledBy, handObservation, type HandPose } from "../../../testSupport/syntheticHand";
import { angularDistance, normalizeQuat } from "../../math/quaternion.logic";
import { FINGER_NAMES } from "../anatomy/handAnatomy";
import type { BodySide } from "../../../perception/observations/landmarkObservations";
import { HandHoldPolicy } from "../tracking/handHoldPolicy";
import { evaluateHand, type HandEvaluation } from "../tracking/handTracking";
import { validTimestamps } from "../../../diagnostics/motion-quality.logic";
import type { FilteredHandPose, OneEuroRotationParameters } from "./filtered-hand-pose.contracts";
import { HandPoseFilter, type FilteredHandOutput } from "./hand-pose-filter.logic";
import { jointAnglesOf } from "./joint-model.logic";

const P: OneEuroRotationParameters = { minCutoffHz: 1, beta: 0, derivativeCutoffHz: 1 };
const DT = 1000 / 30;

function solved(side: BodySide, pose: HandPose, frameIndex: number): HandEvaluation {
  return evaluateHand(side, handObservation(side, pose, {}, { frameIndex, timestampMs: frameIndex * DT }));
}

/** Drives evaluation → hold policy → filter, as the offline coordinator does. */
function driver(params = P, holdMs = 100) {
  const hold = new HandHoldPolicy({ holdMs });
  const filter = new HandPoseFilter(params);
  return {
    filter,
    step(evaluation: HandEvaluation, frameIndex: number): { output: ReturnType<HandHoldPolicy["update"]>; filtered: FilteredHandOutput } {
      const t = frameIndex * DT;
      const output = hold.update(evaluation, t);
      return { output, filtered: filter.update(evaluation, output, t) };
    },
  };
}

const flexionOf = (out: FilteredHandOutput) => (out.status === "solved" ? out.pose.fingers.index.joints[1].flexion! : Number.NaN);

describe("HandPoseFilter", () => {
  it("passes the first pose through: it equals the unfiltered pose", () => {
    const d = driver();
    const evaluation = solved("left", curledBy(0.5), 0);
    const { filtered } = d.step(evaluation, 0);
    if (filtered.status !== "solved" || evaluation.status !== "solved") throw new Error("expected solved");
    expect(filtered.pose.passedThrough).toBe(true);
    for (const finger of FINGER_NAMES) {
      filtered.pose.fingers[finger].joints.forEach((joint, i) => {
        const raw = evaluation.pose.fingers[finger].joints[i]!;
        expect(angularDistance(joint.rotation, raw.rotation)).toBeLessThan(1e-6);
        expect(joint.bend).toBeCloseTo(raw.bend, 6);
        if (raw.flexion !== undefined) expect(joint.flexion).toBeCloseTo(raw.flexion, 6);
      });
    }
  });

  it("filters later poses and keeps its scalars consistent with its own rotations", () => {
    const d = driver();
    d.step(solved("left", curledBy(0), 0), 0);
    const { filtered } = d.step(solved("left", curledBy(1), 1), 1);
    if (filtered.status !== "solved") throw new Error("expected solved");
    expect(filtered.pose.passedThrough).toBe(false);
    const flex = filtered.pose.fingers.index.joints[1].flexion!;
    expect(flex).toBeGreaterThan(0);
    expect(flex).toBeLessThan(100 * (Math.PI / 180));
    for (const finger of FINGER_NAMES) {
      const f = filtered.pose.fingers[finger];
      f.joints.forEach((joint, i) => {
        const derived = jointAnglesOf(finger, i as 0 | 1 | 2, joint.rotation);
        expect(joint.bend).toBe(derived.bend);
        expect(joint.flexion).toBe(derived.flexion);
        expect(joint.abduction).toBe(derived.abduction);
        expect("hingeResidual" in joint).toBe(false);
      });
      if (finger !== "thumb") expect(f.curl).toBeCloseTo(f.joints.reduce((s, j) => s + j.flexion!, 0), 12);
      else expect(f.curl).toBeUndefined();
    }
  });

  it("does not change the unfiltered evaluation or the hold policy's output", () => {
    const d = driver();
    const evaluation = solved("left", curledBy(0.3), 0);
    const before = JSON.stringify(evaluation);
    const { output } = d.step(evaluation, 0);
    expect(JSON.stringify(evaluation)).toBe(before);
    expect(output.status).toBe("solved");
  });

  it("keeps each hand's state independent", () => {
    const both = driver();
    const leftOnly = driver();
    for (let i = 0; i < 10; i++) {
      const left = solved("left", curledBy(i / 10), i);
      const a = both.step(left, i).filtered;
      both.step(solved("right", curledBy(1 - i / 10), i), i);
      const b = leftOnly.step(left, i).filtered;
      expect(flexionOf(a)).toBe(flexionOf(b));
    }
  });

  it("keeps each joint's state independent: a still finger stays still while another moves", () => {
    const d = driver();
    for (let i = 0; i < 10; i++) {
      const moving: HandPose = { ...curledBy(0), fingers: { ...curledBy(0).fingers, index: curledBy(i / 10).fingers.index } };
      const { filtered } = d.step(solved("left", moving, i), i);
      if (filtered.status !== "solved") throw new Error("expected solved");
      expect(filtered.pose.fingers.middle.joints[1].flexion!).toBeCloseTo(0, 9);
    }
  });

  it("holds the last filtered pose without feeding the filter, then resumes with a passthrough", () => {
    const d = driver(P, 200);
    let last: FilteredHandOutput | undefined;
    for (let i = 0; i < 5; i++) last = d.step(solved("left", curledBy(i / 5), i), i).filtered;
    const held = d.step({ status: "missing", side: "left" }, 5).filtered;
    expect(held.status).toBe("held");
    if (held.status !== "held" || last?.status !== "solved") throw new Error("expected held");
    expect(held.pose).toBe(last.pose);
    expect(d.step({ status: "missing", side: "left" }, 6).filtered).toEqual(held);

    const evaluation = solved("left", curledBy(1), 7);
    const resumed = d.step(evaluation, 7).filtered;
    if (resumed.status !== "solved" || evaluation.status !== "solved") throw new Error("expected solved");
    expect(resumed.pose.passedThrough).toBe(true);
    expect(resumed.pose.fingers.index.joints[1].flexion).toBeCloseTo(evaluation.pose.fingers.index.joints[1].flexion!, 6);
  });

  it("resets on a degenerate evaluation too", () => {
    const d = driver();
    d.step(solved("left", curledBy(0), 0), 0);
    const degenerate: HandEvaluation = { status: "degenerate", side: "left", observation: handObservation("left", curledBy(0)), degeneracy: { reason: "test" } as never };
    d.step(degenerate, 1);
    const { filtered } = d.step(solved("left", curledBy(1), 2), 2);
    if (filtered.status !== "solved") throw new Error("expected solved");
    expect(filtered.pose.passedThrough).toBe(true);
  });

  it("releases with the hold policy, and stays released", () => {
    const d = driver(P, 50);
    d.step(solved("left", curledBy(0.2), 0), 0);
    expect(d.step({ status: "missing", side: "left" }, 1).filtered.status).toBe("held");
    expect(d.step({ status: "missing", side: "left" }, 3).filtered).toEqual({ status: "released" });
    expect(d.step({ status: "missing", side: "left" }, 4).filtered).toEqual({ status: "released" });
  });

  it("starts over after reset(): no state and no retained output", () => {
    const hold = new HandHoldPolicy({ holdMs: 1000 });
    const filter = new HandPoseFilter(P);
    const first = solved("left", curledBy(0), 0);
    filter.update(first, hold.update(first, 0), 0);
    filter.reset();
    const missing: HandEvaluation = { status: "missing", side: "left" };
    expect(filter.update(missing, hold.update(missing, DT), DT)).toEqual({ status: "held", pose: null });
    const next = solved("left", curledBy(1), 2);
    const out = filter.update(next, hold.update(next, 2 * DT), 2 * DT);
    if (out.status !== "solved") throw new Error("expected solved");
    expect(out.pose.passedThrough).toBe(true);
  });

  it("is deterministic and refuses invalid parameters", () => {
    const run = () => {
      const d = driver({ minCutoffHz: 2, beta: 0.02, derivativeCutoffHz: 1 });
      return Array.from({ length: 12 }, (_, i) => flexionOf(d.step(solved("left", curledBy((i % 5) / 4), i), i).filtered));
    };
    expect(run()).toEqual(run());
    expect(() => new HandPoseFilter({ minCutoffHz: 0, beta: 0, derivativeCutoffHz: 1 })).toThrow(RangeError);
  });

  it("follows the diagnostics' timestamp rule: an invalid timestamp never becomes filter history", () => {
    const filter = new HandPoseFilter(P);
    const times = [100, 90, 95, 110, 120];
    const results = times.map((t, i) => {
      const evaluation = evaluateHand("left", handObservation("left", curledBy(i / 5), {}, { frameIndex: i, timestampMs: t }));
      if (evaluation.status !== "solved") throw new Error("expected solved");
      const out = filter.update(evaluation, { status: "solved", pose: evaluation.pose }, t);
      if (out.status !== "solved") throw new Error("expected solved");
      return { out: out.pose, raw: evaluation.pose };
    });
    expect(results.map((r) => r.out.timestampValid)).toEqual(validTimestamps(times));
    // 100 initializes; 90 and 95 are invalid (pass through, keep no state); 110 initializes again; 120 filters.
    expect(results.map((r) => r.out.passedThrough)).toEqual([true, true, true, true, false]);
    for (const { out, raw } of results.slice(0, 4)) {
      expect(out.fingers.index.joints[1].rotation).toEqual(normalizeQuat(raw.fingers.index.joints[1].rotation));
    }
  });

  it("marks the whole pose passed through only when it is; a joint that restarts alone is marked on the joint", () => {
    const filter = new HandPoseFilter(P);
    const at = (pose: HandPose, i: number, t: number) => {
      const evaluation = evaluateHand("left", handObservation("left", pose, {}, { frameIndex: i, timestampMs: t }));
      if (evaluation.status !== "solved") throw new Error("expected solved");
      const out = filter.update(evaluation, { status: "solved", pose: evaluation.pose }, t);
      if (out.status !== "solved") throw new Error("expected solved");
      return { out: out.pose, raw: evaluation.pose };
    };
    const joints = (pose: FilteredHandPose) =>
      FINGER_NAMES.flatMap((finger) => pose.fingers[finger].joints.map((j) => j.passedThrough));
    const first = at(curledBy(0), 0, 0);
    expect(first.out.passedThrough).toBe(true);
    expect(joints(first.out).every(Boolean)).toBe(true);
    // A subnormal interval: moving joints get an infinite speed and restart alone; joints that didn't move stay filtered.
    const tiny = at(curledBy(0.5), 1, 1e-320);
    expect(tiny.out.passedThrough).toBe(false);
    const restarted = joints(tiny.out);
    expect(restarted.some(Boolean)).toBe(true);
    expect(restarted.every(Boolean)).toBe(false);
    for (const finger of FINGER_NAMES) {
      tiny.out.fingers[finger].joints.forEach((joint, i) => {
        if (joint.passedThrough) expect(joint.rotation).toEqual(normalizeQuat(tiny.raw.fingers[finger].joints[i]!.rotation));
      });
    }
    const ordinary = at(curledBy(0.6), 2, 1e-320 + DT);
    expect(ordinary.out.passedThrough).toBe(false);
    expect(joints(ordinary.out).some(Boolean)).toBe(false);
  });

  it("keeps the timeline per hand through frames that aren't solved, and forgets it on reset()", () => {
    const filter = new HandPoseFilter(P);
    const hold = new HandHoldPolicy({ holdMs: 1000 });
    const step = (evaluation: HandEvaluation, t: number) => filter.update(evaluation, hold.update(evaluation, t), t);
    step(solved("left", curledBy(0), 3), 3 * DT);
    step({ status: "missing", side: "left" }, 5 * DT);
    // Earlier than the missing frame's valid timestamp: invalid, though later than the last solved one.
    const out = step(solved("left", curledBy(0.5), 4), 4 * DT);
    expect(out.status === "solved" && out.pose.timestampValid).toBe(false);
    filter.reset();
    const after = step(solved("left", curledBy(0.5), 1), DT);
    expect(after.status === "solved" && after.pose.timestampValid).toBe(true);
  });
});
