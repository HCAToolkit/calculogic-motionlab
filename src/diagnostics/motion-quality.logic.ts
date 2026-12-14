import { distribution, percentile, type Distribution } from "./distribution.logic";

/**
 * Motion-quality measurements of one channel: one scalar angle over time
 * (issue #29, docs/ARCHITECTURE.md "Motion-quality diagnostics").
 *
 * Independent of what produced the channel: a solver's joint angle today, a
 * filtered angle, another solver or another provider later. Pure and
 * timestamp-driven: the same samples always give the same measurements.
 *
 * What ends a segment, and what doesn't:
 * - a held or absent sample (a tracking discontinuity observed upstream) ends it;
 * - an invalid value (a fresh sample without a finite value: a channel-level
 *   discontinuity) ends it;
 * - an invalid timestamp (not finite, or not after the last valid one) ends it,
 *   and the sample is left out, so it never enters an interval, a derivative or
 *   a reference fit;
 * - skipped source frames and long intervals do NOT end it: they are missing
 *   observation opportunities, not evidence that tracking was lost. They are
 *   measured with their actual intervals and counted.
 * A source boundary is outside this module: a measurement session never spans two sources.
 */

/**
 * - fresh: produced from this frame's observation;
 * - held: an earlier value repeated by a hold policy, never a fresh observation;
 * - absent: no value this frame.
 */
export type SampleState = "fresh" | "held" | "absent";

export interface ChannelSample {
  /** Session timeline, in ms. Must be finite and strictly increasing; a sample that isn't is left out. */
  readonly timestampMs: number;
  readonly state: SampleState;
  /** Degrees. Read only for fresh samples; a fresh sample without a finite value is an invalid value. */
  readonly value?: number;
  /** Source frames reported missing just before this sample (missed observation opportunities). */
  readonly missedBefore?: number;
}

/**
 * The timeline precondition shared by every temporal measurement in the
 * motion-quality diagnostics (channel metrics, frame intervals, hold and gap
 * durations): a timestamp is valid when it is finite and later than the last
 * valid one. Frame sources already guarantee this; the diagnostics check it
 * anyway, so a broken timeline is counted instead of producing negative or
 * non-finite durations. Only a valid timestamp may enter a duration, an
 * interval, a derivative or a fit; counts of states don't depend on it.
 */
export function validTimestamps(timestamps: readonly number[]): boolean[] {
  let last: number | null = null;
  return timestamps.map((t) => {
    if (!Number.isFinite(t) || (last !== null && t <= last)) return false;
    last = t;
    return true;
  });
}

export interface MotionQualitySettings {
  /** The reference path at a sample is fitted through the other fresh samples of its segment within this distance. */
  readonly referenceHalfWindowMs: number;
  /** A sample is in an estimated low-motion window while the reference path's slope stays below this speed. */
  readonly lowMotionSpeedDegPerS: number;
  /** A low-motion window must last at least this long to be measured. */
  readonly lowMotionMinMs: number;
}

/** Starting values for the investigation, recorded in every report; not tuned conclusions. */
export const DEFAULT_MOTION_QUALITY_SETTINGS: MotionQualitySettings = {
  referenceHalfWindowMs: 150,
  lowMotionSpeedDegPerS: 30,
  lowMotionMinMs: 500,
};

export interface FreshPoint {
  /** The sample's position in the input sequence, so measurements can be related back to frames. */
  readonly index: number;
  readonly t: number;
  readonly v: number;
  readonly missedBefore: number;
}

export interface SampleCounts {
  readonly fresh: number;
  readonly held: number;
  readonly absent: number;
  /** Fresh samples without a finite value. */
  readonly invalidValue: number;
  /** Samples left out because their timestamp was not finite or not after the last valid one. */
  readonly invalidTimestamp: number;
}

export interface ChannelSegmentation {
  readonly segments: readonly (readonly FreshPoint[])[];
  readonly counts: SampleCounts;
}

export function segmentChannel(samples: readonly ChannelSample[]): ChannelSegmentation {
  const segments: FreshPoint[][] = [];
  const counts = { fresh: 0, held: 0, absent: 0, invalidValue: 0, invalidTimestamp: 0 };
  let current: FreshPoint[] = [];
  const close = () => {
    if (current.length > 0) segments.push(current);
    current = [];
  };
  const valid = validTimestamps(samples.map((sample) => sample.timestampMs));
  samples.forEach((sample, index) => {
    const t = sample.timestampMs;
    if (!valid[index]) {
      counts.invalidTimestamp++;
      close();
      return;
    }
    if (sample.state !== "fresh") {
      counts[sample.state]++;
      close();
    } else if (typeof sample.value === "number" && Number.isFinite(sample.value)) {
      counts.fresh++;
      current.push({ index, t, v: sample.value, missedBefore: sample.missedBefore ?? 0 });
    } else {
      counts.invalidValue++;
      close();
    }
  });
  close();
  return { segments, counts };
}

/** The raw measurement samples of one channel, kept so that channels can be pooled before summarizing. */
export interface ChannelMeasurements {
  readonly samples: SampleCounts;
  readonly segments: number;
  readonly intervalsMs: readonly number[];
  /** Intervals within a segment across which the source reported missing frames. */
  readonly intervalsSpanningMissedFrames: number;
  readonly missedFramesWithinSegments: number;
  readonly stepDeg: readonly number[];
  /** |θ₊ − 2θ + θ₋| per observation; not normalized by time. */
  readonly secondDifferenceDeg: readonly number[];
  readonly speedDegPerS: readonly number[];
  readonly accelerationDegPerS2: readonly number[];
  /** Departure from the derived local reference path: derived evidence, not ground truth, not necessarily noise. */
  readonly referenceResidualDeg: readonly number[];
  /** Estimated low-motion windows: a threshold on the derived reference's slope, not verified stationary poses. */
  readonly lowMotionWindows: number;
  /** Channel-time: elapsed time for one channel; for pooled channels, the sum over channels (not elapsed hand time). */
  readonly lowMotionChannelMs: number;
  readonly lowMotionStdDeg: readonly number[];
  readonly lowMotionRangeDeg: readonly number[];
}

interface ReferencePoint {
  readonly value: number;
  readonly slopeDegPerS: number;
}

/**
 * Straight-line least-squares fit through the other points of the segment
 * within the half window. Null unless there is a point on each side, so the
 * reference is never extrapolated.
 */
function referenceAt(segment: readonly FreshPoint[], index: number, halfWindowMs: number): ReferencePoint | null {
  const centre = segment[index]!;
  const xs: number[] = [];
  const ys: number[] = [];
  let before = false;
  let after = false;
  for (let j = index - 1; j >= 0 && centre.t - segment[j]!.t <= halfWindowMs; j--) {
    xs.push(segment[j]!.t - centre.t);
    ys.push(segment[j]!.v);
    before = true;
  }
  for (let j = index + 1; j < segment.length && segment[j]!.t - centre.t <= halfWindowMs; j++) {
    xs.push(segment[j]!.t - centre.t);
    ys.push(segment[j]!.v);
    after = true;
  }
  if (!before || !after) return null;
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let k = 0; k < n; k++) {
    sxx += (xs[k]! - meanX) ** 2;
    sxy += (xs[k]! - meanX) * (ys[k]! - meanY);
  }
  // Points on both sides of the centre have distinct times, so sxx > 0.
  const slopePerMs = sxy / sxx;
  return { value: meanY - slopePerMs * meanX, slopeDegPerS: slopePerMs * 1000 };
}

export function standardDeviation(values: readonly number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
}

/**
 * One segment's derived reference: each sample's residual from it, and the
 * estimated low-motion runs (consecutive samples whose reference slope stays
 * under the threshold, lasting at least the minimum).
 */
function referenceOfSegment(
  segment: readonly FreshPoint[],
  settings: MotionQualitySettings,
): { readonly residualsDeg: number[]; readonly lowMotionRuns: FreshPoint[][] } {
  const residualsDeg: number[] = [];
  const lowMotionRuns: FreshPoint[][] = [];
  let run: FreshPoint[] = [];
  const closeRun = () => {
    if (run.length >= 2 && run[run.length - 1]!.t - run[0]!.t >= settings.lowMotionMinMs) lowMotionRuns.push(run);
    run = [];
  };
  for (let i = 0; i < segment.length; i++) {
    const reference = referenceAt(segment, i, settings.referenceHalfWindowMs);
    if (reference) residualsDeg.push(Math.abs(segment[i]!.v - reference.value));
    if (reference && Math.abs(reference.slopeDegPerS) < settings.lowMotionSpeedDegPerS) run.push(segment[i]!);
    else closeRun();
  }
  closeRun();
  return { residualsDeg, lowMotionRuns };
}

/** An estimated low-motion window of one channel: the positions of its samples in the input sequence. */
export interface LowMotionWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly sampleIndices: readonly number[];
}

/**
 * The estimated low-motion windows measureChannel measures, as positions in
 * the input. A comparison can then measure another version of the channel
 * at the same frames, so the version being judged never chooses its own windows.
 */
export function estimateLowMotionWindows(
  samples: readonly ChannelSample[],
  settings: MotionQualitySettings = DEFAULT_MOTION_QUALITY_SETTINGS,
): LowMotionWindow[] {
  return segmentChannel(samples).segments.flatMap((segment) =>
    referenceOfSegment(segment, settings).lowMotionRuns.map((run) => ({
      startMs: run[0]!.t,
      endMs: run[run.length - 1]!.t,
      sampleIndices: run.map((p) => p.index),
    })),
  );
}

export function measureChannel(
  samples: readonly ChannelSample[],
  settings: MotionQualitySettings = DEFAULT_MOTION_QUALITY_SETTINGS,
): ChannelMeasurements {
  const { segments, counts } = segmentChannel(samples);
  const intervalsMs: number[] = [];
  const stepDeg: number[] = [];
  const secondDifferenceDeg: number[] = [];
  const speedDegPerS: number[] = [];
  const accelerationDegPerS2: number[] = [];
  const referenceResidualDeg: number[] = [];
  const lowMotionStdDeg: number[] = [];
  const lowMotionRangeDeg: number[] = [];
  let intervalsSpanningMissedFrames = 0;
  let missedFramesWithinSegments = 0;
  let lowMotionWindows = 0;
  let lowMotionChannelMs = 0;

  for (const segment of segments) {
    let previousVelocity: number | null = null;
    let previousInterval = 0;
    for (let i = 1; i < segment.length; i++) {
      // Timestamps are strictly increasing within a segment (segmentChannel), so dt > 0.
      const dt = segment[i]!.t - segment[i - 1]!.t;
      const dv = segment[i]!.v - segment[i - 1]!.v;
      intervalsMs.push(dt);
      if (segment[i]!.missedBefore > 0) {
        intervalsSpanningMissedFrames++;
        missedFramesWithinSegments += segment[i]!.missedBefore;
      }
      stepDeg.push(Math.abs(dv));
      if (i >= 2) secondDifferenceDeg.push(Math.abs(segment[i]!.v - 2 * segment[i - 1]!.v + segment[i - 2]!.v));
      const velocity = (dv / dt) * 1000;
      speedDegPerS.push(Math.abs(velocity));
      if (previousVelocity !== null) {
        accelerationDegPerS2.push(Math.abs(velocity - previousVelocity) / ((previousInterval + dt) / 2 / 1000));
      }
      previousVelocity = velocity;
      previousInterval = dt;
    }

    const reference = referenceOfSegment(segment, settings);
    referenceResidualDeg.push(...reference.residualsDeg);
    for (const run of reference.lowMotionRuns) {
      const values = run.map((p) => p.v);
      lowMotionWindows++;
      lowMotionChannelMs += run[run.length - 1]!.t - run[0]!.t;
      lowMotionStdDeg.push(standardDeviation(values));
      lowMotionRangeDeg.push(Math.max(...values) - Math.min(...values));
    }
  }

  return {
    samples: counts,
    segments: segments.length,
    intervalsMs,
    intervalsSpanningMissedFrames,
    missedFramesWithinSegments,
    stepDeg,
    secondDifferenceDeg,
    speedDegPerS,
    accelerationDegPerS2,
    referenceResidualDeg,
    lowMotionWindows,
    lowMotionChannelMs,
    lowMotionStdDeg,
    lowMotionRangeDeg,
  };
}

/** Pools channels (for example every joint of one hand) before summarizing. Counts and channel-time add up. */
export function poolMeasurements(channels: readonly ChannelMeasurements[]): ChannelMeasurements {
  const all = (key: "intervalsMs" | "stepDeg" | "secondDifferenceDeg" | "speedDegPerS" | "accelerationDegPerS2" | "referenceResidualDeg" | "lowMotionStdDeg" | "lowMotionRangeDeg") =>
    channels.flatMap((c) => c[key]);
  const sum = (key: "segments" | "intervalsSpanningMissedFrames" | "missedFramesWithinSegments" | "lowMotionWindows" | "lowMotionChannelMs") =>
    channels.reduce((total, c) => total + c[key], 0);
  const samples = (key: keyof SampleCounts) => channels.reduce((total, c) => total + c.samples[key], 0);
  return {
    samples: {
      fresh: samples("fresh"),
      held: samples("held"),
      absent: samples("absent"),
      invalidValue: samples("invalidValue"),
      invalidTimestamp: samples("invalidTimestamp"),
    },
    segments: sum("segments"),
    intervalsMs: all("intervalsMs"),
    intervalsSpanningMissedFrames: sum("intervalsSpanningMissedFrames"),
    missedFramesWithinSegments: sum("missedFramesWithinSegments"),
    stepDeg: all("stepDeg"),
    secondDifferenceDeg: all("secondDifferenceDeg"),
    speedDegPerS: all("speedDegPerS"),
    accelerationDegPerS2: all("accelerationDegPerS2"),
    referenceResidualDeg: all("referenceResidualDeg"),
    lowMotionWindows: sum("lowMotionWindows"),
    lowMotionChannelMs: sum("lowMotionChannelMs"),
    lowMotionStdDeg: all("lowMotionStdDeg"),
    lowMotionRangeDeg: all("lowMotionRangeDeg"),
  };
}

export interface ChannelSummary {
  readonly samples: SampleCounts;
  readonly segments: number;
  readonly observationIntervalMs: Distribution | null;
  readonly intervalsSpanningMissedFrames: number;
  readonly missedFramesWithinSegments: number;
  readonly stepDeg: Distribution | null;
  readonly secondDifferenceDeg: Distribution | null;
  readonly speedDegPerS: Distribution | null;
  readonly accelerationDegPerS2: Distribution | null;
  readonly referenceResidualDeg: Distribution | null;
  readonly estimatedLowMotion: {
    readonly windows: number;
    /** Channel-time: for a pooled summary, the sum over its channels, not elapsed time. */
    readonly channelTimeMs: number;
    readonly stdDeg: Distribution | null;
    readonly rangeDeg: Distribution | null;
  };
}

export function summarizeChannel(m: ChannelMeasurements): ChannelSummary {
  return {
    samples: m.samples,
    segments: m.segments,
    observationIntervalMs: distribution(m.intervalsMs),
    intervalsSpanningMissedFrames: m.intervalsSpanningMissedFrames,
    missedFramesWithinSegments: m.missedFramesWithinSegments,
    stepDeg: distribution(m.stepDeg),
    secondDifferenceDeg: distribution(m.secondDifferenceDeg),
    speedDegPerS: distribution(m.speedDegPerS),
    accelerationDegPerS2: distribution(m.accelerationDegPerS2),
    referenceResidualDeg: distribution(m.referenceResidualDeg),
    estimatedLowMotion: {
      windows: m.lowMotionWindows,
      channelTimeMs: Math.round(m.lowMotionChannelMs),
      stdDeg: distribution(m.lowMotionStdDeg),
      rangeDeg: distribution(m.lowMotionRangeDeg),
    },
  };
}

// ---- comparison of two versions of one channel -------------------------------

/**
 * Settings for comparing a candidate (for example a filtered channel) with its
 * baseline (the unfiltered channel).
 *
 * Assumptions and limits:
 * - trailing only: lags 0..maxLagMs are tried, the candidate is assumed to
 *   trail the baseline, never to lead it;
 * - segment-aware pairing: a candidate sample at time t is paired with the
 *   baseline at t − lag only inside the baseline segment that contains t, so
 *   no lag pairs samples across a tracking discontinuity. Different lags can
 *   therefore pair different sample populations; the selected lag reports
 *   its own paired count and coverage;
 * - a baseline with little motion cannot reveal a lag: any shift matches it
 *   about equally, so the lag is reported unidentifiable, not zero.
 */
export interface ComparisonSettings {
  readonly maxLagMs: number;
  /** Must be positive. */
  readonly lagStepMs: number;
  /** A lag counts only if at least this share (0..1] of the candidate's fresh samples can be paired. */
  readonly minCoverage: number;
  /** Below this 95th-percentile baseline speed, a lag is unidentifiable. */
  readonly minBaselineSpeedDegPerS: number;
}

/** At most this many lags are tried: each pairs every candidate sample, so the count bounds the comparison's cost. */
export const MAX_LAG_STEPS = 1_000;

export const DEFAULT_COMPARISON_SETTINGS: ComparisonSettings = {
  maxLagMs: 300,
  lagStepMs: 5,
  minCoverage: 0.5,
  minBaselineSpeedDegPerS: 30,
};

/** Throws RangeError for settings that would make the comparison meaningless or never finish. */
export function validateComparisonSettings(settings: ComparisonSettings): void {
  if (!Number.isFinite(settings.maxLagMs) || settings.maxLagMs < 0) throw new RangeError("maxLagMs must be finite and not negative.");
  if (!Number.isFinite(settings.lagStepMs) || settings.lagStepMs <= 0) throw new RangeError("lagStepMs must be finite and positive.");
  if (!(settings.minCoverage > 0 && settings.minCoverage <= 1)) throw new RangeError("minCoverage must be in (0, 1].");
  const lags = Math.floor(settings.maxLagMs / settings.lagStepMs) + 1;
  if (!Number.isFinite(lags) || lags > MAX_LAG_STEPS) throw new RangeError(`maxLagMs / lagStepMs must give at most ${MAX_LAG_STEPS} lags.`);
  if (!Number.isFinite(settings.minBaselineSpeedDegPerS) || settings.minBaselineSpeedDegPerS < 0) {
    throw new RangeError("minBaselineSpeedDegPerS must be finite and not negative.");
  }
}

export interface PairedDifference {
  readonly pairedSamples: number;
  /** Paired samples over the candidate's fresh samples. */
  readonly coverage: number;
  readonly meanAbsDifferenceDeg: number | null;
}

export type LagEstimate =
  | ({ readonly status: "measured"; readonly lagMs: number } & PairedDifference)
  | {
      readonly status: "unidentifiable";
      /**
       * - baseline-low-motion: the baseline barely moves, so no lag can show;
       * - insufficient-coverage: no lag paired enough of the candidate;
       * - at-search-limit: the best match is at maxLagMs, so the real lag may be larger.
       */
      readonly reason: "baseline-low-motion" | "insufficient-coverage" | "at-search-limit";
    };

export interface ChannelComparison {
  readonly candidateSamples: number;
  readonly zeroLag: PairedDifference;
  readonly lag: LagEstimate;
  /** 95th-percentile speed of the candidate over the baseline's: how much fast movement survives. */
  readonly peakSpeedRatio: number | null;
}

/**
 * Segment-aware pairing: the candidate sample at time t is paired with the
 * baseline at t − lag only within the baseline segment whose span contains t,
 * linearly interpolated. A shifted time that falls in an earlier segment, or
 * in the gap before this one, is not paired: a lag never pairs samples across
 * a tracking discontinuity. Undefined when no pairing exists.
 */
function segmentPairing(segments: readonly (readonly FreshPoint[])[]): (t: number, lagMs: number) => number | undefined {
  const spans = segments.filter((s) => s.length > 0);
  const valueIn = (segment: readonly FreshPoint[], t: number): number | undefined => {
    let lo = 0;
    let hi = segment.length - 1;
    if (t < segment[0]!.t || t > segment[hi]!.t) return undefined;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segment[mid]!.t <= t) lo = mid;
      else hi = mid - 1;
    }
    const a = segment[lo]!;
    if (a.t === t) return a.v;
    const b = segment[lo + 1]!;
    return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  };
  return (t, lagMs) => {
    // Segments are in time order and don't overlap (segmentChannel), so at most one contains t.
    let lo = 0;
    let hi = spans.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const segment = spans[mid]!;
      if (t < segment[0]!.t) hi = mid - 1;
      else if (t > segment[segment.length - 1]!.t) lo = mid + 1;
      else return valueIn(segment, t - lagMs);
    }
    return undefined;
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** a − b as the shortest angular change, in (−180°, 180°]: the difference of two periodic angles, whatever their branches. */
export function periodicDifferenceDeg(a: number, b: number): number {
  const d = (a - b) % 360;
  if (d > 180) return d - 360;
  if (d <= -180) return d + 360;
  return d;
}

/**
 * Compares a candidate channel with a baseline. With `periodic`, the channel
 * is an angle with period 360°: each paired difference is the shortest
 * periodic difference. Speeds and interpolation read the values as given, so
 * a periodic channel must be continuous within each segment.
 */
export function compareChannels(
  baseline: readonly ChannelSample[],
  candidate: readonly ChannelSample[],
  settings: ComparisonSettings = DEFAULT_COMPARISON_SETTINGS,
  periodic = false,
): ChannelComparison {
  validateComparisonSettings(settings);
  const baseSegments = segmentChannel(baseline).segments;
  const base = segmentPairing(baseSegments);
  const points = segmentChannel(candidate).segments.flat();
  const differenceAt = (lagMs: number): { paired: number; total: number } => {
    let total = 0;
    let paired = 0;
    for (const p of points) {
      const b = base(p.t, lagMs);
      if (b === undefined) continue;
      total += Math.abs(periodic ? periodicDifferenceDeg(p.v, b) : p.v - b);
      paired++;
    }
    return { paired, total };
  };
  const reported = ({ paired, total }: { paired: number; total: number }): PairedDifference => ({
    pairedSamples: paired,
    coverage: points.length > 0 ? round(paired / points.length) : 0,
    meanAbsDifferenceDeg: paired > 0 ? round(total / paired) : null,
  });

  const speeds = (segments: readonly (readonly FreshPoint[])[]) =>
    segments.flatMap((s) => s.slice(1).map((p, i) => (Math.abs(p.v - s[i]!.v) / (p.t - s[i]!.t)) * 1000));
  const baseP95 = percentile(speeds(baseSegments), 0.95);
  const candidateP95 = percentile(speeds(segmentChannel(candidate).segments), 0.95);

  let lag: LagEstimate;
  if (baseP95 === null || baseP95 < settings.minBaselineSpeedDegPerS) {
    lag = { status: "unidentifiable", reason: "baseline-low-motion" };
  } else {
    let best: { lag: number; paired: number; total: number } | null = null;
    // Integer step count, so floating-point accumulation never skips or repeats a lag.
    const steps = Math.floor(settings.maxLagMs / settings.lagStepMs);
    for (let k = 0; k <= steps; k++) {
      const lagMs = k * settings.lagStepMs;
      const d = differenceAt(lagMs);
      if (points.length === 0 || d.paired / points.length < settings.minCoverage) continue;
      if (!best || d.total / d.paired < best.total / best.paired) best = { lag: lagMs, ...d };
    }
    if (!best) lag = { status: "unidentifiable", reason: "insufficient-coverage" };
    else if (steps > 0 && best.lag === steps * settings.lagStepMs) lag = { status: "unidentifiable", reason: "at-search-limit" };
    else lag = { status: "measured", lagMs: best.lag, ...reported(best) };
  }

  return {
    candidateSamples: points.length,
    zeroLag: reported(differenceAt(0)),
    lag,
    peakSpeedRatio: baseP95 && candidateP95 !== null ? round(candidateP95 / baseP95) : null,
  };
}
