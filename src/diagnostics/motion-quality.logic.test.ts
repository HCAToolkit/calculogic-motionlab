import { describe, expect, it } from "vitest";
import { HandMotionStage } from "../application/handMotionStage";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import { handObservation, POSES } from "../testSupport/syntheticHand";
import {
  channelDerivatives,
  compareSeries,
  DEFAULT_MOTION_QUALITY_OPTIONS,
  motionSample,
  segmentHand,
  smoothReference,
  stationaryWindows,
  type HandSample,
  type MotionSample,
  type TimedValue,
} from "./motion-quality.logic";
import { motionQualityReport } from "./motion-quality.results";

const KEY = "index.PIP.flexion";
const absent: HandSample = { evaluation: "missing", output: "released", channels: null, hingeResidual: null };
const solved = (value: number, residual = 0): HandSample => ({
  evaluation: "solved",
  output: "solved",
  channels: { [KEY]: value },
  hingeResidual: { "index.PIP": residual },
});
const sample = (frameIndex: number, timestampMs: number, left: HandSample, right: HandSample = absent): MotionSample => ({
  frameIndex,
  timestampMs,
  hands: { left, right },
});
/** Left hand only, one channel, from a function of time. */
const series = (times: readonly number[], f: (t: number) => number) => times.map((t, i) => sample(i, t, solved(f(t))));
const every = (stepMs: number, count: number, start = 0) => Array.from({ length: count }, (_, i) => start + i * stepMs);

describe("motion samples", () => {
  const frame = (frameIndex: number, timestampMs: number, withLeft: boolean): PerceptionFrame => ({
    frameIndex,
    timestampMs,
    provider: { id: "synthetic", model: "synthetic hand" },
    inferenceMs: 0,
    observations: withLeft ? [handObservation("left", POSES.fist)] : [],
    source: { format: "none", output: null },
  });

  it("measure fresh solves only: a held pose carries its state but no angles", () => {
    const stage = new HandMotionStage();
    const fresh = motionSample(stage.process(frame(0, 0, true)));
    const held = motionSample(stage.process(frame(1, 66, false)));
    expect(fresh.hands.left.evaluation).toBe("solved");
    expect(fresh.hands.left.channels?.["index.PIP.flexion"]).toBeCloseTo(100, 0);
    expect(fresh.hands.left.channels?.["index.MCP.abduction"]).toBeCloseTo(0, 0);
    expect(fresh.hands.left.channels?.["thumb.CMC.bend"]).toBeGreaterThan(0);
    expect(fresh.hands.left.channels?.["thumb.CMC.flexion"]).toBeUndefined();
    expect(fresh.hands.left.hingeResidual?.["index.PIP"]).toBeCloseTo(0, 3);
    expect(held.hands.left).toEqual({ evaluation: "missing", output: "held", channels: null, hingeResidual: null });
    expect(fresh.hands.right.channels).toBeNull();
  });
});

describe("tracking segments", () => {
  it("never difference across missing frames, long intervals or a timestamp that does not increase", () => {
    const samples = [
      sample(0, 0, solved(10)),
      sample(1, 66, solved(12)),
      sample(2, 133, { evaluation: "missing", output: "held", channels: null, hingeResidual: null }),
      sample(3, 200, solved(40)),
      sample(4, 266, solved(41)),
      sample(5, 900, solved(41)),
      sample(6, 900, solved(70)),
    ];
    const { segments, discontinuities } = segmentHand(samples, "left");
    expect(segments.map((s) => s.map((p) => p.frameIndex))).toEqual([[0, 1], [3, 4], [5], [6]]);
    expect(discontinuities.map((d) => d.cause)).toEqual(["not-solved", "interval", "timestamp"]);
    expect(discontinuities[0]).toMatchObject({ fromFrameIndex: 1, toFrameIndex: 3, durationMs: 134, reacquisitionJumpDeg: 28 });
    expect(discontinuities[0]!.between).toEqual({ missing: 1, degenerate: 0, held: 1, released: 0 });
    // Nothing differenced across the gap: the largest per-observation change stays within segments.
    const changes = segments.flatMap((s) => channelDerivatives(s, KEY).perObservationDeg);
    expect(Math.max(...changes)).toBe(2);
  });
});

describe("channel derivatives", () => {
  it("use the actual irregular intervals", () => {
    const [segment] = segmentHand(series([0, 50, 150, 200], (t) => t / 10), "left").segments;
    const d = channelDerivatives(segment!, KEY);
    expect(d.intervalsMs).toEqual([50, 100, 50]);
    expect(d.perObservationDeg).toEqual([5, 10, 5]);
    // 100 °/s throughout: change per observation varies with the interval, speed does not.
    expect(d.speedDegPerS.map((v) => Math.round(v))).toEqual([100, 100, 100]);
    expect(d.accelerationDegPerS2.map((v) => Math.round(v))).toEqual([0, 0]);
  });
});

describe("derived smooth reference", () => {
  it("follows a steady ramp exactly and isolates alternating noise as residual", () => {
    const times = every(33, 30);
    const [ramp] = segmentHand(series(times, (t) => t / 20), "left").segments;
    for (const point of smoothReference(ramp!, KEY, 250)) {
      if (!point) continue;
      expect(point.residual).toBeCloseTo(0, 6);
      expect(point.slopeDegPerS).toBeCloseTo(50, 6);
    }
    const [noisy] = segmentHand(series(times, (t) => 20 + (Math.round(t / 33) % 2 ? 2 : -2)), "left").segments;
    const residuals = smoothReference(noisy!, KEY, 250).filter((p) => p !== null).map((p) => Math.abs(p!.residual));
    expect(Math.min(...residuals)).toBeGreaterThan(1.5);
    expect(Math.max(...residuals)).toBeLessThan(2.5);
  });
});

describe("stationary windows", () => {
  it("find a held-still stretch and measure its variation, but not a deliberate movement", () => {
    const times = every(33, 60);
    // Still with ±1° noise for ~1 s, then a 90°/s movement.
    const f = (t: number) => (t < 1000 ? 30 + (Math.round(t / 33) % 2 ? 1 : -1) : 30 + ((t - 1000) * 90) / 1000);
    const [segment] = segmentHand(series(times, f), "left").segments;
    const windows = stationaryWindows(segment!, [KEY]);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.fromFrameIndex).toBeLessThanOrEqual(4);
    expect(windows[0]!.durationMs).toBeGreaterThanOrEqual(DEFAULT_MOTION_QUALITY_OPTIONS.stationaryMinMs);
    expect(windows[0]!.channelStdDeg[KEY]).toBeCloseTo(1, 1);
    expect(windows[0]!.toFrameIndex).toBeLessThan(32);
  });
});

describe("series comparison", () => {
  it("estimates how far a candidate trails the reference", () => {
    const wave = (t: number) => 40 * Math.sin((2 * Math.PI * t) / 1000);
    const reference: TimedValue[] = every(10, 300).map((t) => ({ timestampMs: t, value: wave(t) }));
    const delayed: TimedValue[] = every(10, 300).map((t) => ({ timestampMs: t, value: wave(t - 60) }));
    const result = compareSeries(reference, delayed)!;
    expect(result.lagMs).toBe(60);
    expect(result.rmsAtLagDeg).toBeLessThan(0.5);
    expect(result.rmsUnshiftedDeg).toBeGreaterThan(5);
    expect(compareSeries(reference, reference)!.lagMs).toBe(0);
    expect(compareSeries(reference, [])).toBeNull();
  });
});

describe("motion-quality report", () => {
  it("is the same whatever the replay pacing, because it uses each frame's timestamps", () => {
    const times = [0, 33, 70, 100, 140, 166, 200, 233, 270, 300];
    const samples = series(times, (t) => Math.sin(t / 50) * 10);
    expect(motionQualityReport(samples)).toEqual(motionQualityReport(samples.map((s) => ({ ...s }))));
  });

  it("keeps temporal, stepped, discontinuity and anatomical evidence apart, and labels the reference as derived", () => {
    const samples = [
      ...every(33, 25).map((t, i) => sample(i, t, solved(30 + (i % 2 ? 1 : -1), 12))),
      sample(25, 860, { evaluation: "degenerate", output: "held", channels: null, hingeResidual: null }),
      sample(26, 920, solved(-15, 3)),
      sample(27, 1020, solved(-15, 3)),
      sample(28, 1053, solved(-15, 3)),
    ];
    const report = motionQualityReport(samples);
    expect(report.reference).toMatch(/^Derived, not ground truth/);
    const left = report.hands.left;
    expect(left.evaluations).toEqual({ solved: 28, missing: 0, degenerate: 1 });
    expect(left.outputs).toEqual({ solved: 28, held: 1, released: 0 });
    expect(left.segments.count).toBe(2);
    expect(left.discontinuities).toMatchObject({ count: 1, byCause: { "not-solved": 1, interval: 0, timestamp: 0 } });
    expect(left.discontinuities.reacquisitionJumpDeg?.max).toBe(44);
    expect(left.longIntervals).toMatchObject({ thresholdMs: 49.5, count: 1 });
    expect(left.stationary.windows).toBe(1);
    expect(left.channels[KEY]!.stationaryStdDeg?.p50).toBeCloseTo(1, 1);
    expect(left.channels[KEY]!.perObservationDeg?.p50).toBe(2);
    expect(left.anatomy.hingeResidualDeg["index.PIP"]).toMatchObject({ count: 28, p50: 12, max: 12 });
    expect(left.anatomy.hyperextensionShare[KEY]).toBe(0.11);
    expect(report.hands.right.segments.count).toBe(0);
    expect(report.hands.right.observationIntervalsMs).toBeNull();
  });
});
