import { describe, expect, it } from "vitest";
import { curledBy, handObservation, SYNTHETIC_RECORDING_PROVIDER } from "../testSupport/syntheticHand";
import type { BodySide, PerceptionFrame } from "../perception/observations/landmarkObservations";
import type { OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { HandMotionStage, type HandMotionSnapshot } from "./handMotionStage";

const DT = 66;
const P: OneEuroRotationParameters = { minCutoffHz: 1, beta: 0.05, derivativeCutoffHz: 1 };
const Q: OneEuroRotationParameters = { minCutoffHz: 2, beta: 0.1, derivativeCutoffHz: 1 };

/** A perception frame at frame i with the given hands curled by `amount` (a hand not listed is missing). */
function frame(i: number, hands: Partial<Record<BodySide, number>>): PerceptionFrame {
  return {
    frameIndex: i,
    timestampMs: i * DT,
    provider: SYNTHETIC_RECORDING_PROVIDER,
    inferenceMs: 0,
    observations: Object.entries(hands).map(([side, amount]) =>
      handObservation(side as BodySide, curledBy(amount!), {}, { frameIndex: i, timestampMs: i * DT }),
    ),
    source: { format: "test", output: null },
  };
}

const passedThrough = (snapshot: HandMotionSnapshot, side: BodySide = "left") => {
  const filtered = snapshot.hands[side].filtered;
  return filtered?.status === "solved" ? filtered.pose.passedThrough : null;
};

describe("HandMotionStage optional filter", () => {
  it("adds nothing while off, and leaves the evaluation and hold output the same when on", () => {
    const off = new HandMotionStage();
    const on = new HandMotionStage();
    on.configureFilter(P);
    const script = [0, 0.2, 0.4, null, 0.5, 0.6];
    script.forEach((amount, i) => {
      const f = frame(i, amount === null ? {} : { left: amount });
      const a = off.process(f);
      const b = on.process(f);
      for (const side of ["left", "right"] as const) {
        expect(a.hands[side].filtered).toBeNull();
        expect(b.hands[side].evaluation).toEqual(a.hands[side].evaluation);
        expect(b.hands[side].output).toEqual(a.hands[side].output);
      }
    });
    expect(off.filterParameters).toBeNull();
  });

  it("treats identical parameters as a no-op that keeps the filter's state", () => {
    const stage = new HandMotionStage();
    expect(stage.configureFilter(P)).toBe(true);
    expect(passedThrough(stage.process(frame(0, { left: 0 })))).toBe(true);
    expect(stage.configureFilter({ ...P })).toBe(false);
    expect(passedThrough(stage.process(frame(1, { left: 0.3 })))).toBe(false);
  });

  it("starts a fresh filter for different parameters, and discards it when turned off", () => {
    const stage = new HandMotionStage();
    stage.configureFilter(P);
    stage.process(frame(0, { left: 0 }));
    expect(stage.configureFilter(Q)).toBe(true);
    expect(stage.filterParameters).toEqual(Q);
    expect(passedThrough(stage.process(frame(1, { left: 0.3 })))).toBe(true);
    expect(stage.configureFilter(null)).toBe(true);
    expect(stage.configureFilter(null)).toBe(false);
    expect(stage.process(frame(2, { left: 0.4 })).hands.left.filtered).toBeNull();
  });

  it("resets the filter's state with the source, keeping its configuration", () => {
    const stage = new HandMotionStage();
    stage.configureFilter(P);
    stage.process(frame(0, { left: 0 }));
    expect(passedThrough(stage.process(frame(1, { left: 0.2 })))).toBe(false);
    stage.reset();
    expect(stage.filterParameters).toEqual(P);
    // A later, valid timestamp: only the reset explains the passthrough, not the timestamp rule.
    expect(passedThrough(stage.process(frame(2, { left: 0.3 })))).toBe(true);
  });

  it("refuses invalid parameters and keeps the configuration it had", () => {
    const stage = new HandMotionStage();
    stage.configureFilter(P);
    expect(() => stage.configureFilter({ ...P, minCutoffHz: 0 })).toThrow(RangeError);
    expect(stage.filterParameters).toEqual(P);
  });

  it("gives the filter's held and released decisions beside the hold policy's", () => {
    const stage = new HandMotionStage();
    stage.configureFilter(P);
    stage.process(frame(0, { left: 0.2 }));
    const held = stage.process(frame(1, {}));
    expect(held.hands.left.output.status).toBe("held");
    expect(held.hands.left.filtered?.status).toBe("held");
    const released = stage.process(frame(30, {}));
    expect(released.hands.left.output.status).toBe("released");
    expect(released.hands.left.filtered).toEqual({ status: "released" });
  });
});
