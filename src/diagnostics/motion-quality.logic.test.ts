import { describe, expect, it } from "vitest";
import {
  compareChannels,
  discontinuitiesOf,
  measureChannel,
  segmentsOf,
  summarizeChannel,
  type ChannelSample,
} from "./motion-quality.logic";

const fresh = (timestampMs: number, value: number): ChannelSample => ({ timestampMs, state: "fresh", value });
const series = (times: readonly number[], f: (t: number) => number) => times.map((t) => fresh(t, f(t)));
const every = (stepMs: number, count: number) => Array.from({ length: count }, (_, i) => i * stepMs);
const close = (values: readonly number[], expected: number) => values.forEach((v) => expect(v).toBeCloseTo(expected, 6));

describe("segments", () => {
  it("ends a segment at every held or absent sample, and at a fresh sample without a finite value", () => {
    const samples: ChannelSample[] = [
      fresh(0, 1),
      fresh(50, 2),
      { timestampMs: 100, state: "held", value: 2 },
      fresh(150, 3),
      { timestampMs: 200, state: "fresh", value: Number.NaN },
      fresh(250, 4),
      { timestampMs: 300, state: "absent" },
    ];
    expect(segmentsOf(samples).map((s) => s.map((p) => p.t))).toEqual([[0, 50], [150], [250]]);
  });

  it("never measures across a gap, and reports the jump across it as a discontinuity", () => {
    const samples: ChannelSample[] = [fresh(0, 10), fresh(50, 10), { timestampMs: 100, state: "held", value: 10 }, fresh(400, 40), fresh(450, 40)];
    const m = measureChannel(samples);
    expect(m.intervalsMs).toEqual([50, 50]);
    expect(m.stepDeg).toEqual([0, 0]);
    expect(discontinuitiesOf(samples)).toEqual([{ gapMs: 350, jumpDeg: 30 }]);
  });
});

describe("channel measurements", () => {
  it("a still angle: no movement, no residual, one stationary window", () => {
    const m = measureChannel(series(every(50, 21), () => 12));
    close(m.stepDeg, 0);
    close(m.speedDegPerS, 0);
    close(m.referenceResidualDeg, 0);
    expect(m.stationaryWindows).toBe(1);
    // The first and last samples have no reference (never extrapolated), so the window is 50..950 ms.
    expect(m.stationaryMs).toBe(900);
    close(m.stationaryStdDeg, 0);
  });

  it("a steady 60°/s movement: speed from the timestamps, no acceleration, no residual, not stationary", () => {
    const m = measureChannel(series(every(50, 21), (t) => 0.06 * t));
    close(m.speedDegPerS, 60);
    close(m.accelerationDegPerS2, 0);
    close(m.referenceResidualDeg, 0);
    expect(m.stationaryWindows).toBe(0);
  });

  it("normalizes by time: irregular intervals change the step per observation, not the speed", () => {
    const times = [0, 30, 130, 160, 300, 333, 480];
    const m = measureChannel(series(times, (t) => 0.06 * t));
    expect(m.intervalsMs).toEqual([30, 100, 30, 140, 33, 147]);
    close(m.speedDegPerS, 60);
    close(m.accelerationDegPerS2, 0);
    expect(Math.max(...m.stepDeg)).toBeCloseTo(8.82, 6);
  });

  it("alternating noise on a still angle: second difference, residual and stationary variation all show it", () => {
    const m = measureChannel(series(every(50, 21), (t) => 20 + ((t / 50) % 2 === 0 ? 1 : -1)));
    close(m.secondDifferenceDeg, 4);
    close(m.speedDegPerS, 40);
    expect(Math.min(...m.referenceResidualDeg)).toBeGreaterThan(1);
    expect(m.stationaryWindows).toBe(1);
    // 19 samples (an odd count) in the window, so slightly under 1.
    m.stationaryStdDeg.forEach((v) => expect(v).toBeCloseTo(1, 2));
    close(m.stationaryRangeDeg, 2);
  });

  it("gives the reference only where there are samples on both sides within the window", () => {
    // 200 ms apart: no other sample within ±150 ms, so nothing has a reference.
    expect(measureChannel(series(every(200, 5), () => 1)).referenceResidualDeg).toEqual([]);
    expect(measureChannel(series(every(50, 5), () => 1)).referenceResidualDeg).toHaveLength(3);
  });

  it("is deterministic and reports an empty channel as no measurement, never as zero", () => {
    const samples = series(every(50, 30), (t) => Math.sin(t / 100) * 30);
    expect(measureChannel(samples)).toEqual(measureChannel(samples));
    const empty = summarizeChannel(measureChannel([{ timestampMs: 0, state: "absent" }]));
    expect(empty.speedDegPerS).toBeNull();
    expect(empty.referenceResidualDeg).toBeNull();
    expect(empty.freshSamples).toBe(0);
  });
});

describe("comparison of two versions of a channel", () => {
  const times = every(20, 200);
  const baseline = series(times, (t) => 30 * Math.sin((2 * Math.PI * t) / 1000));

  it("finds no lag and keeps every fast movement for an identical channel", () => {
    expect(compareChannels(baseline, baseline)).toEqual({
      pairedSamples: 200,
      meanAbsDifferenceDeg: 0,
      lagMs: 0,
      meanAbsDifferenceAtLagDeg: 0,
      peakSpeedRatio: 1,
    });
  });

  it("estimates the lag of a delayed channel", () => {
    const delayed = series(times, (t) => 30 * Math.sin((2 * Math.PI * (t - 100)) / 1000));
    const c = compareChannels(baseline, delayed);
    expect(c.lagMs).toBe(100);
    expect(c.meanAbsDifferenceAtLagDeg).toBeLessThan(0.1);
    expect(c.meanAbsDifferenceDeg!).toBeGreaterThan(10);
  });

  it("reports lost fast movement for an attenuated channel", () => {
    const attenuated = series(times, (t) => 15 * Math.sin((2 * Math.PI * t) / 1000));
    expect(compareChannels(baseline, attenuated).peakSpeedRatio).toBeCloseTo(0.5, 1);
  });
});
