import { describe, expect, it } from "vitest";
import { evaluateHand } from "../motion/hand/tracking/handTracking";
import { HandPoseFilter, type FilteredHandOutput } from "../motion/hand/filters/hand-pose-filter.logic";
import { curledBy, handObservation } from "../testSupport/syntheticHand";
import {
  comparisonHandFrame,
  JOINT_KEYS,
  measureFilterComparison,
  toUnfilteredBranch,
  continuousVersions,
  gapJumpDeg,
  PERIODIC_CHANNEL_KEYS,
  trackingCorresponds,
  versionFrames,
  type ComparisonFrame,
  type ComparisonHandFrame,
} from "./filter-comparison.logic";
import { channelSamples, HAND_CHANNELS, type HandFrame } from "./hand-motion-quality.logic";
import { estimateLowMotionWindows, periodicDifferenceDeg } from "./motion-quality.logic";
import { fromAxisAngle, IDENTITY_QUAT } from "../motion/math/quaternion.logic";

const DT = 66;
const KEY = "index.PIP.flexion";

/** A hand frame with every channel at `value` (solved), or a non-solved one. */
function handFrame(value: number | null, output: HandFrame["output"] = value === null ? "held" : "solved"): HandFrame {
  if (value === null) return { evaluation: "missing", output };
  return { evaluation: "solved", output, anglesDeg: Object.fromEntries(HAND_CHANNELS.map((c) => [c.key, value])) };
}

const absent: ComparisonHandFrame = { unfiltered: handFrame(null, "released"), filtered: handFrame(null, "released"), passedThrough: false };

/** Left-hand frames from per-frame unfiltered and filtered values (null: not solved). */
function frames(unfiltered: readonly (number | null)[], filtered: readonly (number | null | undefined)[] = unfiltered): ComparisonFrame[] {
  return unfiltered.map((u, i) => ({
    frameIndex: i,
    timestampMs: i * DT,
    basis: "recorded",
    missedSincePrevious: 0,
    recorderSkippedSincePrevious: 0,
    hands: {
      left: { unfiltered: handFrame(u), filtered: handFrame(filtered[i] ?? null), passedThrough: false },
      right: absent,
    },
  }));
}

/** Still with jitter of ±amplitude, 40 frames: a low-motion stretch. */
const jitter = (amplitude: number, centre = 20) => Array.from({ length: 40 }, (_, i) => centre + (i % 2 ? amplitude : -amplitude));

describe("branch adjustment", () => {
  it("moves a filtered angle by whole turns to within 180° of the unfiltered one", () => {
    expect(toUnfilteredBranch(179, -179)).toBe(-181);
    expect(toUnfilteredBranch(-179, 179)).toBe(181);
    expect(toUnfilteredBranch(10, 20)).toBe(10);
    expect(toUnfilteredBranch(10 + 720, 20)).toBe(10);
  });
});

describe("variation in fixed windows", () => {
  it("measures both versions at the unfiltered windows' frames: identical versions give ratio 1 and full coverage", () => {
    const m = measureFilterComparison(frames(jitter(1)), "left");
    const windows = m.channels[KEY]!.windows;
    expect(windows.length).toBeGreaterThan(0);
    for (const w of windows) {
      expect(w.paired).toBe(w.samples);
      expect(w.stdRatio).toBe(1);
    }
  });

  it("never lets the filtered version choose its own windows", () => {
    // The filtered version is perfectly still; the windows are still the unfiltered channel's.
    const unfiltered = jitter(1);
    const m = measureFilterComparison(frames(unfiltered, unfiltered.map(() => 20)), "left");
    const expected = estimateLowMotionWindows(channelSamples(versionFrames(frames(unfiltered), "unfiltered"), "left", KEY));
    expect(m.channels[KEY]!.windows.map((w) => w.samples)).toEqual(expected.map((w) => w.sampleIndices.length));
    for (const w of m.channels[KEY]!.windows) expect(w.stdRatio).toBe(0);
  });

  it("reports less variation as a ratio below 1", () => {
    const m = measureFilterComparison(frames(jitter(1), jitter(0.25)), "left");
    for (const w of m.channels[KEY]!.windows) expect(w.stdRatio).toBeCloseTo(0.25, 9);
  });

  it("reports paired coverage when the filtered channel lacks a value", () => {
    const filtered = jitter(1).map((v, i) => (i === 10 ? Number.NaN : v));
    const m = measureFilterComparison(frames(jitter(1), filtered), "left");
    const windows = m.channels[KEY]!.windows;
    expect(windows.reduce((n, w) => n + w.samples - w.paired, 0)).toBe(1);
  });
});

describe("tracking, discontinuities and lag", () => {
  const withGap = [...jitter(1, 10).slice(0, 20), null, null, ...jitter(1, 40).slice(0, 20)];

  it("finds the tracking of both versions equal when only angles differ", () => {
    const m = measureFilterComparison(frames(withGap, withGap.map((v) => (v === null ? null : v + 0.5))), "left");
    expect(m.tracking.equal).toBe(true);
    expect(m.tracking.unfiltered.reacquisitions).toHaveLength(1);
  });

  it("measures each version's reacquisition jump separately", () => {
    // The filtered value before the gap lags (still near 10); after it, the first pose passes through.
    const filtered = withGap.map((v, i) => (v === null ? null : i === 19 ? 5 : v));
    const m = measureFilterComparison(frames(withGap, filtered), "left");
    const u = m.tracking.unfiltered.reacquisitions[0]!.maxJumpDeg!;
    const f = m.tracking.filtered.reacquisitions[0]!.maxJumpDeg!;
    expect(u).toBeCloseTo(28, 9); // 11 before the gap, 39 after
    expect(f).toBeGreaterThan(u);
  });

  it("finds tracking unequal when the filtered output state differs", () => {
    const f = frames(withGap);
    const broken = f.map((frame, i) =>
      i === 20 ? { ...frame, hands: { ...frame.hands, left: { ...frame.hands.left, filtered: handFrame(null, "released") } } } : frame,
    );
    expect(measureFilterComparison(broken, "left").tracking.equal).toBe(false);
  });

  it("keeps unidentifiable lags explicit", () => {
    const m = measureFilterComparison(frames(jitter(0.01)), "left");
    expect(m.channels[KEY]!.comparison.lag).toEqual({ status: "unidentifiable", reason: "baseline-low-motion" });
  });
});

describe("frames from the filter", () => {
  const solvedAt = (i: number, amount: number) => evaluateHand("left", handObservation("left", curledBy(amount), {}, { frameIndex: i, timestampMs: i * DT }));

  it("derives filtered channels from the filtered pose and keeps the unfiltered frame as the motion-quality report reads it", () => {
    const filter = new HandPoseFilter({ minCutoffHz: 1, beta: 0, derivativeCutoffHz: 1 });
    const first = solvedAt(0, 0);
    if (first.status !== "solved") throw new Error("expected solved");
    filter.update(first, { status: "solved", pose: first.pose }, 0);
    const evaluation = solvedAt(1, 1);
    if (evaluation.status !== "solved") throw new Error("expected solved");
    const output = { status: "solved", pose: evaluation.pose } as const;
    const filtered = filter.update(evaluation, output, DT);
    const frame = comparisonHandFrame({ evaluation, output }, filtered);
    if (filtered.status !== "solved") throw new Error("expected solved");
    expect(frame.unfiltered.hingeResidualDeg).toBeDefined();
    expect(frame.filtered.hingeResidualDeg).toBeUndefined();
    expect(frame.filtered.anglesDeg![KEY]).toBeCloseTo((filtered.pose.fingers.index.joints[1].flexion! * 180) / Math.PI, 9);
    expect(frame.filtered.anglesDeg![KEY]).toBeLessThan(frame.unfiltered.anglesDeg![KEY]!);
    expect(frame.rotations!.unfiltered).toHaveLength(JOINT_KEYS.length);
    expect(frame.passedThrough).toBe(false);
  });

  it("keeps the filtered pose's own angles: branch handling belongs to the comparison, not the frame", () => {
    const evaluation = solvedAt(0, 1);
    if (evaluation.status !== "solved") throw new Error("expected solved");
    const filter = new HandPoseFilter({ minCutoffHz: 1, beta: 0, derivativeCutoffHz: 1 });
    const out = filter.update(evaluation, { status: "solved", pose: evaluation.pose }, 0);
    if (out.status !== "solved") throw new Error("expected solved");
    const index = out.pose.fingers.index;
    const turned: FilteredHandOutput = {
      status: "solved",
      pose: {
        ...out.pose,
        fingers: { ...out.pose.fingers, index: { ...index, joints: [index.joints[0], { ...index.joints[1], flexion: index.joints[1].flexion! - 2 * Math.PI }, index.joints[2]] } },
      },
    };
    const frame = comparisonHandFrame({ evaluation, output: { status: "solved", pose: evaluation.pose } }, turned);
    expect(frame.filtered.anglesDeg![KEY]).toBeCloseTo(frame.unfiltered.anglesDeg![KEY]! - 360, 6);
    const versions = continuousVersions([{ frameIndex: 0, timestampMs: 0, basis: "recorded", missedSincePrevious: 0, recorderSkippedSincePrevious: 0, hands: { left: frame, right: absent } }], "left");
    expect(versions.filteredAligned).toBe(1);
    expect(versions.filtered[0]!.hands.left.anglesDeg![KEY]).toBeCloseTo(frame.unfiltered.anglesDeg![KEY]!, 6);
  });

  it("keeps a non-solved hand's evaluation and takes the filter's output status", () => {
    const frame = comparisonHandFrame({ evaluation: { status: "missing", side: "left" }, output: { status: "held", pose: null as never, cause: "missing", ageMs: 10 } }, { status: "held", pose: null });
    expect(frame.filtered).toEqual({ evaluation: "missing", output: "held" });
    expect(frame.rotations).toBeUndefined();
  });
});

/** Wrapped to (−180°, 180°], as the solver reports flexion. */
const wrap = (deg: number) => {
  const w = deg - 360 * Math.floor((deg + 180) / 360);
  return w === -180 ? 180 : w;
};

describe("periodic channels near ±180°", () => {
  // 45°/s through the branch boundary: 150° to about 240°, reported as 150..180, then −180..−120.
  const ramp = Array.from({ length: 40 }, (_, i) => 150 + 3 * i);
  const unfiltered = ramp.map(wrap);

  it("measures a crossing as the small rotation it is: speeds, peak speed and same-frame differences", () => {
    const m = measureFilterComparison(frames(unfiltered), "left");
    const c = m.channels[KEY]!.comparison;
    expect(c.zeroLag.meanAbsDifferenceDeg).toBe(0);
    expect(c.peakSpeedRatio).toBe(1);
    expect(c.lag).toMatchObject({ status: "measured", lagMs: 0 });
    expect(m.periodicChannels.unfilteredUnwrapped).toBeGreaterThan(0);
  });

  it("measures a same-frame difference across the boundary as the short way round", () => {
    const filtered = unfiltered.map((v) => wrap(v + 1)); // 1° ahead: 179.x becomes −179.x at some frames
    const c = measureFilterComparison(frames(unfiltered, filtered), "left").channels[KEY]!.comparison;
    expect(c.zeroLag.meanAbsDifferenceDeg).toBeCloseTo(1, 6);
  });

  it("estimates a lag across the boundary from continuous values", () => {
    const delayed = ramp.map((_, i) => wrap(ramp[Math.max(0, i - 2)]!)); // two frames (132 ms) behind
    const c = measureFilterComparison(frames(unfiltered, delayed), "left").channels[KEY]!.comparison;
    expect(c.lag.status).toBe("measured");
    if (c.lag.status === "measured") {
      expect(c.lag.lagMs).toBeGreaterThanOrEqual(125);
      expect(c.lag.lagMs).toBeLessThanOrEqual(140);
      // Continuous and linear: only the 5 ms search step separates it from the true 132 ms (at most 0.15° at 45°/s).
      expect(c.lag.meanAbsDifferenceDeg!).toBeLessThan(0.15);
    }
  });

  it("measures a jump across a gap as the shortest angular change", () => {
    const gap = [...Array(10).fill(179), null, null, ...Array(10).fill(-179)];
    const m = measureFilterComparison(frames(gap), "left");
    // Every channel holds the same value here; flexion channels change by 2°, the others (not periodic) by 358°.
    const flexionJump = Math.abs(toUnfilteredBranch(-179, 179) - 179);
    expect(flexionJump).toBe(2);
    expect(m.tracking.reacquisitionPairs).toHaveLength(1);
    const scalar = measureFilterComparison(frames(gap.map((v) => (v === null ? null : v === 179 ? 10 : 12))), "left");
    expect(scalar.tracking.reacquisitionPairs[0]!.unfilteredJumpDeg).toBe(2);
  });

  it("decides window membership on the unfiltered scalar, as the motion-quality report does, and measures continuous values in it", () => {
    // Still at the boundary: the scalar alternates 179.8 / −179.8; continuous, it moves 0.4° back and forth.
    const still = Array.from({ length: 40 }, (_, i) => (i % 2 ? 179.8 : -179.8));
    const m = measureFilterComparison(frames(still), "left");
    const scalarWindows = estimateLowMotionWindows(channelSamples(versionFrames(frames(still), "unfiltered"), "left", KEY));
    expect(m.channels[KEY]!.windows.map((w) => w.samples)).toEqual(scalarWindows.map((w) => w.sampleIndices.length));
    expect(m.channels[KEY]!.windows.length).toBeGreaterThan(0);
    for (const w of m.channels[KEY]!.windows) expect(w.unfilteredStdDeg!).toBeLessThan(0.21);
    expect(m.channels[KEY]!.comparison.lag).toEqual({ status: "unidentifiable", reason: "baseline-low-motion" });
  });
});

describe("tracking correspondence", () => {
  it("finds equal counts of different events unequal, and pairs no reacquisition across them", () => {
    const values = Array.from({ length: 30 }, (_, i) => 20 + i);
    const unfiltered = values.map((v, i) => (i === 10 || i === 11 ? null : v));
    const filtered = values.map((v, i) => (i === 14 || i === 15 ? null : v));
    const f = frames(unfiltered, filtered);
    const m = measureFilterComparison(f, "left");
    expect(m.tracking.unfiltered.reacquisitions).toHaveLength(1);
    expect(m.tracking.filtered.reacquisitions).toHaveLength(1);
    expect(m.tracking.unfiltered.evaluations).toEqual(m.tracking.filtered.evaluations);
    expect(m.tracking.equal).toBe(false);
    expect(trackingCorresponds(versionFrames(f, "unfiltered"), versionFrames(f, "filtered"), "left")).toBe(false);
    expect(m.tracking.reacquisitionPairs).toEqual([]);
    expect(m.tracking.unpairedReacquisitions).toBe(2);
  });

  it("pairs each reacquisition with the other version's at the same boundary frames", () => {
    const gappy = Array.from({ length: 30 }, (_, i) => (i === 10 || i === 20 ? null : 20 + i));
    const m = measureFilterComparison(frames(gappy), "left");
    expect(m.tracking.equal).toBe(true);
    expect(m.tracking.reacquisitionPairs).toHaveLength(2);
    expect(m.tracking.unpairedReacquisitions).toBe(0);
  });
});

/** Left-hand frames where only the flexion channels carry the values (null: not solved); every other channel stays at 0. */
function flexionFrames(unfiltered: readonly (number | null)[], filtered: readonly (number | null)[]): ComparisonFrame[] {
  const frame = (value: number | null): HandFrame =>
    value === null
      ? { evaluation: "missing", output: "held" }
      : { evaluation: "solved", output: "solved", anglesDeg: Object.fromEntries(HAND_CHANNELS.map((c) => [c.key, PERIODIC_CHANNEL_KEYS.has(c.key) ? value : 0])) };
  return frames(unfiltered, filtered).map((f, i) => ({ ...f, hands: { ...f.hands, left: { ...f.hands.left, unfiltered: frame(unfiltered[i]!), filtered: frame(filtered[i]!) } } }));
}

describe("periodic semantics by measurement", () => {
  it("takes the shortest periodic difference as a same-frame difference", () => {
    expect(periodicDifferenceDeg(170, -30)).toBe(-160);
    expect(periodicDifferenceDeg(-170, 170)).toBe(20);
    expect(periodicDifferenceDeg(30 + 720, 0)).toBe(30);
    expect(periodicDifferenceDeg(180, 0)).toBe(180);
    expect(periodicDifferenceDeg(0, 180)).toBe(180);
  });

  it("measures each version's reacquisition jump as the shortest change between the gap's boundary frames", () => {
    // Before the gap: unfiltered 0°, filtered −30°. After it both are 170° (the filtered pose passes through).
    const m = measureFilterComparison(flexionFrames([0, 0, 0, 0, null, null, 170, 170], [0, -10, -20, -30, null, null, 170, 170]), "left");
    expect(m.tracking.reacquisitionPairs).toEqual([{ unfilteredJumpDeg: 170, filteredJumpDeg: 160 }]);
    expect(m.tracking.gapJumps.filtered).toEqual([{ lastSolvedPosition: 3, reacquiredPosition: 6, jumpDeg: 160 }]);
  });

  it("measures a gap jump of a non-periodic channel as its plain change", () => {
    const before: HandFrame = { evaluation: "solved", output: "solved", anglesDeg: { "thumb.MCP.bend": 10, [KEY]: 179 } };
    const after: HandFrame = { evaluation: "solved", output: "solved", anglesDeg: { "thumb.MCP.bend": 15, [KEY]: -179 } };
    expect(gapJumpDeg(before, after)).toBe(5);
  });

  it("keeps the filtered sequence continuous within a segment when its difference from the unfiltered one passes 180°", () => {
    // Unfiltered 0, 100, 200, 300 (reported 0, 100, −160, −60); filtered 0, 10, 20, 30, falling behind past 180°.
    const unfiltered = [0, 100, -160, -60];
    const filtered = [0, 10, 20, 30];
    const versions = continuousVersions(flexionFrames(unfiltered, filtered), "left");
    expect(versions.filtered.map((f) => f.hands.left.anglesDeg![KEY])).toEqual([0, 10, 20, 30]);
    expect(versions.unfiltered.map((f) => f.hands.left.anglesDeg![KEY])).toEqual([0, 100, 200, 300]);
    const c = measureFilterComparison(flexionFrames(unfiltered, filtered), "left").channels[KEY]!.comparison;
    expect(c.peakSpeedRatio).toBeCloseTo(0.1, 6);
    // Same-frame differences the short way round: 0, 90, 180, 90.
    expect(c.zeroLag.meanAbsDifferenceDeg).toBe(90);
  });

  it("starts each filtered segment on the branch of the same frame's unfiltered value", () => {
    // The filtered segment after the gap starts at the unfiltered value's branch, not where its own last value would put it.
    const versions = continuousVersions(flexionFrames([170, 175, null, -175, -170], [170, 175, null, -175, -170]), "left");
    expect(versions.unfiltered.map((f) => f.hands.left.anglesDeg?.[KEY])).toEqual([170, 175, undefined, 185, 190]);
    expect(versions.filtered.map((f) => f.hands.left.anglesDeg?.[KEY])).toEqual([170, 175, undefined, 185, 190]);
  });
});

describe("passthrough population", () => {
  const turned = fromAxisAngle({ x: 1, y: 0, z: 0 }, Math.PI / 6);
  /** One solved frame whose joint 0 passed through and the others were filtered 30° away. */
  const withRotations = (wholePose: boolean, jointPassed: readonly boolean[]): ComparisonFrame[] =>
    frames([10, 20]).map((f) => ({
      ...f,
      hands: {
        ...f.hands,
        left: {
          ...f.hands.left,
          passedThrough: wholePose,
          rotations: {
            unfiltered: JOINT_KEYS.map(() => IDENTITY_QUAT),
            filtered: JOINT_KEYS.map((_, j) => (jointPassed[j] ? IDENTITY_QUAT : turned)),
            discardedRad: JOINT_KEYS.map(() => 0),
            passedThrough: jointPassed,
          },
        },
      },
    }));

  it("counts a joint that restarted alone apart from a whole-pose passthrough, and measures only joints that passed through", () => {
    const m = measureFilterComparison(withRotations(false, JOINT_KEYS.map((_, j) => j === 0)), "left");
    expect(m.tracking.passthroughs).toBe(0);
    expect(m.tracking.jointRestarts).toBe(2);
    expect(m.tracking.passthroughMaxDistanceDeg).toBe(0);
  });

  it("measures a whole-pose passthrough over all its joints and counts no restarts", () => {
    const m = measureFilterComparison(withRotations(true, JOINT_KEYS.map(() => true)), "left");
    expect(m.tracking.passthroughs).toBe(2);
    expect(m.tracking.jointRestarts).toBe(0);
    expect(m.tracking.passthroughMaxDistanceDeg).toBe(0);
  });

  it("reports nothing when no joint passed through", () => {
    const m = measureFilterComparison(withRotations(false, JOINT_KEYS.map(() => false)), "left");
    expect(m.tracking.passthroughs).toBe(0);
    expect(m.tracking.jointRestarts).toBe(0);
    expect(m.tracking.passthroughMaxDistanceDeg).toBeNull();
  });
});
