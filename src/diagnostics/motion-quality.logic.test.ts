import { describe, expect, it } from "vitest";
import {
  compareChannels,
  DEFAULT_COMPARISON_SETTINGS,
  DEFAULT_MOTION_QUALITY_SETTINGS,
  estimateLowMotionWindows,
  measureChannel,
  poolMeasurements,
  MAX_LAG_STEPS,
  segmentChannel,
  standardDeviation,
  summarizeChannel,
  validTimestamps,
  type ChannelSample,
} from "./motion-quality.logic";

const fresh = (timestampMs: number, value: number, missedBefore = 0): ChannelSample => ({ timestampMs, state: "fresh", value, missedBefore });
const series = (times: readonly number[], f: (t: number) => number) => times.map((t) => fresh(t, f(t)));
const every = (stepMs: number, count: number) => Array.from({ length: count }, (_, i) => i * stepMs);
const close = (values: readonly number[], expected: number) => values.forEach((v) => expect(v).toBeCloseTo(expected, 6));
const times = (segments: ReturnType<typeof segmentChannel>["segments"]) => segments.map((s) => s.map((p) => p.t));

describe("timestamp validity", () => {
  it("accepts finite timestamps later than the last valid one, and nothing else", () => {
    expect(validTimestamps([0, 50, Number.NaN, 100, 100, 90, 150, Number.POSITIVE_INFINITY, 200])).toEqual([
      true, true, false, true, false, false, true, false, true,
    ]);
    expect(validTimestamps([Number.NaN, 5])).toEqual([false, true]);
  });
});

describe("segment boundaries", () => {
  it("ends a segment at held and absent samples (tracking) and at invalid values (channel), counting each apart", () => {
    const { segments, counts } = segmentChannel([
      fresh(0, 1),
      fresh(50, 2),
      { timestampMs: 100, state: "held", value: 2 },
      fresh(150, 3),
      { timestampMs: 200, state: "fresh", value: Number.NaN },
      fresh(250, 4),
      { timestampMs: 300, state: "fresh" },
      { timestampMs: 350, state: "absent" },
    ]);
    expect(times(segments)).toEqual([[0, 50], [150], [250]]);
    expect(counts).toEqual({ fresh: 4, held: 1, absent: 1, invalidValue: 2, invalidTimestamp: 0 });
  });

  it("leaves out samples with invalid timestamps, so they never enter an interval, derivative or fit", () => {
    const { segments, counts } = segmentChannel([
      fresh(0, 0),
      fresh(50, 5),
      fresh(Number.NaN, 999),
      fresh(100, 10),
      fresh(100, 999), // duplicate
      fresh(90, 999), // goes back
      fresh(150, 15),
      fresh(Number.POSITIVE_INFINITY, 999),
    ]);
    expect(counts.invalidTimestamp).toBe(4);
    expect(times(segments)).toEqual([[0, 50], [100], [150]]);
    const m = measureChannel([fresh(0, 0), fresh(50, 5), fresh(50, 999), fresh(100, 10)]);
    expect(m.samples.invalidTimestamp).toBe(1);
    expect(Math.max(...m.stepDeg, 0)).toBeLessThan(10);
  });

  it("spans skipped source frames and long intervals (missing observations, not tracking loss), and counts them", () => {
    const m = measureChannel([fresh(0, 0), fresh(50, 3), fresh(450, 27, 11), fresh(500, 30)]);
    expect(m.segments).toBe(1);
    expect(m.intervalsMs).toEqual([50, 400, 50]);
    close(m.speedDegPerS, 60);
    expect(m.intervalsSpanningMissedFrames).toBe(1);
    expect(m.missedFramesWithinSegments).toBe(11);
  });
});

describe("channel measurements", () => {
  it("a still angle: no movement, no residual, one estimated low-motion window", () => {
    const m = measureChannel(series(every(50, 21), () => 12));
    close(m.stepDeg, 0);
    close(m.speedDegPerS, 0);
    close(m.referenceResidualDeg, 0);
    expect(m.lowMotionWindows).toBe(1);
    // The first and last samples have no reference (never extrapolated), so the window is 50..950 ms.
    expect(m.lowMotionChannelMs).toBe(900);
    close(m.lowMotionStdDeg, 0);
  });

  it("a steady 60°/s movement: speed from the timestamps, no acceleration, no residual, no low-motion window", () => {
    const m = measureChannel(series(every(50, 21), (t) => 0.06 * t));
    close(m.speedDegPerS, 60);
    close(m.accelerationDegPerS2, 0);
    close(m.referenceResidualDeg, 0);
    expect(m.lowMotionWindows).toBe(0);
  });

  it("normalizes by time: irregular intervals change the step per observation, not the speed", () => {
    const m = measureChannel(series([0, 30, 130, 160, 300, 333, 480], (t) => 0.06 * t));
    expect(m.intervalsMs).toEqual([30, 100, 30, 140, 33, 147]);
    close(m.speedDegPerS, 60);
    close(m.accelerationDegPerS2, 0);
    expect(Math.max(...m.stepDeg)).toBeCloseTo(8.82, 6);
  });

  it("alternating noise on a still angle: second difference, residual and low-motion variation all show it", () => {
    const m = measureChannel(series(every(50, 21), (t) => 20 + ((t / 50) % 2 === 0 ? 1 : -1)));
    close(m.secondDifferenceDeg, 4);
    close(m.speedDegPerS, 40);
    expect(Math.min(...m.referenceResidualDeg)).toBeGreaterThan(1);
    expect(m.lowMotionWindows).toBe(1);
    // 19 samples (an odd count) in the window, so slightly under 1.
    m.lowMotionStdDeg.forEach((v) => expect(v).toBeCloseTo(1, 2));
    close(m.lowMotionRangeDeg, 2);
  });

  it("gives the reference only where there are samples on both sides within the window", () => {
    expect(measureChannel(series(every(200, 5), () => 1)).referenceResidualDeg).toEqual([]);
    expect(measureChannel(series(every(50, 5), () => 1)).referenceResidualDeg).toHaveLength(3);
  });

  it("pools low-motion time as channel-time: the sum over channels, not elapsed time", () => {
    const still = measureChannel(series(every(50, 21), () => 12));
    const pooled = summarizeChannel(poolMeasurements([still, still, still]));
    expect(pooled.estimatedLowMotion).toMatchObject({ windows: 3, channelTimeMs: 2700 });
    expect(pooled.samples.fresh).toBe(63);
  });

  it("is deterministic and reports an empty channel as no measurement, never as zero", () => {
    const samples = series(every(50, 30), (t) => Math.sin(t / 100) * 30);
    expect(measureChannel(samples)).toEqual(measureChannel(samples));
    const empty = summarizeChannel(measureChannel([{ timestampMs: 0, state: "absent" }]));
    expect(empty.speedDegPerS).toBeNull();
    expect(empty.referenceResidualDeg).toBeNull();
    expect(empty.samples.fresh).toBe(0);
  });
});

describe("comparison of two versions of a channel", () => {
  const t = every(20, 200);
  const sine = (amplitude: number, delayMs = 0) => series(t, (x) => amplitude * Math.sin((2 * Math.PI * (x - delayMs)) / 1000));
  const baseline = sine(30);

  it("measures zero lag for an identical moving channel, with its coverage", () => {
    expect(compareChannels(baseline, baseline)).toEqual({
      candidateSamples: 200,
      zeroLag: { pairedSamples: 200, coverage: 1, meanAbsDifferenceDeg: 0 },
      lag: { status: "measured", lagMs: 0, pairedSamples: 200, coverage: 1, meanAbsDifferenceDeg: 0 },
      peakSpeedRatio: 1,
    });
  });

  it("estimates the lag of a delayed channel, with the paired samples and coverage of that lag", () => {
    const c = compareChannels(baseline, sine(30, 100));
    expect(c.lag).toMatchObject({ status: "measured", lagMs: 100, pairedSamples: 195, coverage: 0.98 });
    if (c.lag.status === "measured") expect(c.lag.meanAbsDifferenceDeg!).toBeLessThan(0.1);
    expect(c.zeroLag.meanAbsDifferenceDeg!).toBeGreaterThan(10);
  });

  it("does not report a still baseline's best match as zero lag", () => {
    const still = series(t, () => 5);
    expect(compareChannels(still, still).lag).toEqual({ status: "unidentifiable", reason: "baseline-low-motion" });
  });

  it("does not report a best match at the search limit as a measured lag", () => {
    expect(compareChannels(baseline, sine(30, 400)).lag).toEqual({ status: "unidentifiable", reason: "at-search-limit" });
  });

  it("reports insufficient coverage when the channels barely overlap", () => {
    const late = series(every(20, 200).map((x) => x + 3000), (x) => 30 * Math.sin((2 * Math.PI * x) / 1000));
    expect(compareChannels(baseline, late).lag).toEqual({ status: "unidentifiable", reason: "insufficient-coverage" });
  });

  it("reports lost fast movement for an attenuated channel, from unrounded speeds", () => {
    expect(compareChannels(baseline, sine(15)).peakSpeedRatio).toBeCloseTo(0.5, 2);
    // Speeds of 0.004 and 0.002 °/s would both round to 0 before division.
    const slow = series(t, (x) => 0.000004 * x);
    const slower = series(t, (x) => 0.000002 * x);
    expect(compareChannels(slow, slower).peakSpeedRatio).toBe(0.5);
  });

  it("rejects settings that would never finish or mean nothing", () => {
    for (const change of [
      { lagStepMs: 0 },
      { lagStepMs: -5 },
      { lagStepMs: Number.NaN },
      { lagStepMs: Number.MIN_VALUE }, // finite and positive, but 300 / it is infinite
      { lagStepMs: 0.001 }, // 300,001 lags
      { maxLagMs: 1e9, lagStepMs: 1 },
      { maxLagMs: -1 },
      { maxLagMs: Number.POSITIVE_INFINITY },
      { minCoverage: 0 },
      { minCoverage: 1.5 },
    ]) {
      expect(() => compareChannels(baseline, baseline, { ...DEFAULT_COMPARISON_SETTINGS, ...change })).toThrow(RangeError);
    }
    // The bound itself is accepted.
    expect(() => compareChannels(baseline, baseline, { ...DEFAULT_COMPARISON_SETTINGS, maxLagMs: MAX_LAG_STEPS - 1, lagStepMs: 1 })).not.toThrow();
  });
});

describe("estimated low-motion windows", () => {
  it("are the windows measureChannel measures, as positions in the input", () => {
    // Still, moving, still again, with an absent sample inside the second still part.
    const samples: ChannelSample[] = every(50, 61).map((t) => {
      if (t === 2600) return { timestampMs: t, state: "absent" };
      const v = t < 1000 ? 10 + (t % 100 === 0 ? 0.5 : -0.5) : t < 1500 ? 10 + (t - 1000) * 0.2 : 110 + (t % 100 === 0 ? 0.3 : -0.3);
      return fresh(t, v);
    });
    const windows = estimateLowMotionWindows(samples);
    const measured = measureChannel(samples);
    expect(windows).toHaveLength(measured.lowMotionWindows);
    expect(windows.length).toBeGreaterThanOrEqual(2);
    windows.forEach((w, i) => {
      const values = w.sampleIndices.map((index) => samples[index]!.value!);
      expect(samples[w.sampleIndices[0]!]!.timestampMs).toBe(w.startMs);
      expect(samples[w.sampleIndices.at(-1)!]!.timestampMs).toBe(w.endMs);
      expect(standardDeviation(values)).toBe(measured.lowMotionStdDeg[i]);
      expect(w.sampleIndices).not.toContain(52);
    });
    expect(windows.reduce((ms, w) => ms + (w.endMs - w.startMs), 0)).toBe(measured.lowMotionChannelMs);
    expect(estimateLowMotionWindows(samples, DEFAULT_MOTION_QUALITY_SETTINGS)).toEqual(windows);
  });
});

describe("segment-aware pairing", () => {
  const t = every(20, 200);
  const withGap = (delayMs: number): ChannelSample[] =>
    t.map((x) => (x === 2000 ? { timestampMs: x, state: "absent" } : fresh(x, 30 * Math.sin((2 * Math.PI * (x - delayMs)) / 1000))));

  it("never pairs a candidate sample with the baseline across a tracking discontinuity", () => {
    const c = compareChannels(withGap(0), withGap(100));
    // Segments 0..1980 and 2020..3980; at lag 100 a sample pairs only if t − 100 is in its own segment:
    // 100..1980 (95 samples) and 2120..3980 (94), not 2040..2100, whose shifted times fall before the gap.
    expect(c.lag).toMatchObject({ status: "measured", lagMs: 100, pairedSamples: 189 });
    expect(c.candidateSamples).toBe(199);
    expect(c.zeroLag.pairedSamples).toBe(199);
  });
});
