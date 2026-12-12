import { distribution, type Distribution } from "./distribution.logic";

/**
 * Motion-quality measurements of one channel: one scalar angle over time
 * (issue #29, docs/ARCHITECTURE.md "Motion-quality diagnostics").
 *
 * Independent of what produced the channel: a solver's joint angle today, a
 * filtered angle, another solver or another provider later. Pure and
 * timestamp-driven: the same samples always give the same measurements.
 *
 * Only fresh samples are measured. A held or absent sample ends the current
 * segment, so no measurement spans a gap; the jump across a gap is reported
 * separately, as a discontinuity.
 */

/**
 * - fresh: produced from this frame's observation;
 * - held: an earlier value repeated by a hold policy, never a fresh observation;
 * - absent: no value this frame.
 */
export type SampleState = "fresh" | "held" | "absent";

export interface ChannelSample {
  /** Session timeline, in ms. Strictly increasing within one channel. */
  readonly timestampMs: number;
  readonly state: SampleState;
  /** Degrees. Read only for fresh samples; a fresh sample without a finite value counts as absent. */
  readonly value?: number;
}

export interface MotionQualitySettings {
  /** The reference path at a sample is fitted through the other fresh samples of its segment within this distance. */
  readonly referenceHalfWindowMs: number;
  /** A sample is stationary while the reference path's slope stays below this speed. */
  readonly stationarySpeedDegPerS: number;
  /** A stationary window must last at least this long to be measured. */
  readonly stationaryMinMs: number;
}

/** Starting values for the investigation, recorded in every report; not tuned conclusions. */
export const DEFAULT_MOTION_QUALITY_SETTINGS: MotionQualitySettings = {
  referenceHalfWindowMs: 150,
  stationarySpeedDegPerS: 30,
  stationaryMinMs: 500,
};

interface FreshPoint {
  readonly t: number;
  readonly v: number;
}

const isFresh = (sample: ChannelSample): sample is ChannelSample & { value: number } =>
  sample.state === "fresh" && typeof sample.value === "number" && Number.isFinite(sample.value);

/** Runs of consecutive fresh samples. Any other sample ends a run. */
export function segmentsOf(samples: readonly ChannelSample[]): FreshPoint[][] {
  const segments: FreshPoint[][] = [];
  let current: FreshPoint[] = [];
  for (const sample of samples) {
    if (isFresh(sample)) {
      current.push({ t: sample.timestampMs, v: sample.value });
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

/** The raw measurement samples of one channel, kept so that channels can be pooled before summarizing. */
export interface ChannelMeasurements {
  readonly freshSamples: number;
  readonly segments: number;
  readonly intervalsMs: readonly number[];
  readonly stepDeg: readonly number[];
  /** |θ₊ − 2θ + θ₋| per observation; not normalized by time. */
  readonly secondDifferenceDeg: readonly number[];
  readonly speedDegPerS: readonly number[];
  readonly accelerationDegPerS2: readonly number[];
  /** Distance from the derived reference path: derived evidence, not ground truth. */
  readonly referenceResidualDeg: readonly number[];
  readonly stationaryWindows: number;
  readonly stationaryMs: number;
  readonly stationaryStdDeg: readonly number[];
  readonly stationaryRangeDeg: readonly number[];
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
  const slopePerMs = sxx > 0 ? sxy / sxx : 0;
  return { value: meanY - slopePerMs * meanX, slopeDegPerS: slopePerMs * 1000 };
}

function standardDeviation(values: readonly number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
}

export function measureChannel(
  samples: readonly ChannelSample[],
  settings: MotionQualitySettings = DEFAULT_MOTION_QUALITY_SETTINGS,
): ChannelMeasurements {
  const segments = segmentsOf(samples);
  const intervalsMs: number[] = [];
  const stepDeg: number[] = [];
  const secondDifferenceDeg: number[] = [];
  const speedDegPerS: number[] = [];
  const accelerationDegPerS2: number[] = [];
  const referenceResidualDeg: number[] = [];
  const stationaryStdDeg: number[] = [];
  const stationaryRangeDeg: number[] = [];
  let stationaryWindows = 0;
  let stationaryMs = 0;
  let freshSamples = 0;

  for (const segment of segments) {
    freshSamples += segment.length;
    let previousVelocity: number | null = null;
    let previousInterval = 0;
    for (let i = 1; i < segment.length; i++) {
      const dt = segment[i]!.t - segment[i - 1]!.t;
      const dv = segment[i]!.v - segment[i - 1]!.v;
      intervalsMs.push(dt);
      stepDeg.push(Math.abs(dv));
      if (i >= 2) secondDifferenceDeg.push(Math.abs(segment[i]!.v - 2 * segment[i - 1]!.v + segment[i - 2]!.v));
      if (dt <= 0) {
        previousVelocity = null;
        continue;
      }
      const velocity = (dv / dt) * 1000;
      speedDegPerS.push(Math.abs(velocity));
      if (previousVelocity !== null) {
        accelerationDegPerS2.push(Math.abs(velocity - previousVelocity) / ((previousInterval + dt) / 2 / 1000));
      }
      previousVelocity = velocity;
      previousInterval = dt;
    }

    // Stationary windows: consecutive samples whose reference slope stays under the threshold.
    let run: FreshPoint[] = [];
    const closeRun = () => {
      if (run.length >= 2 && run[run.length - 1]!.t - run[0]!.t >= settings.stationaryMinMs) {
        const values = run.map((p) => p.v);
        stationaryWindows++;
        stationaryMs += run[run.length - 1]!.t - run[0]!.t;
        stationaryStdDeg.push(standardDeviation(values));
        stationaryRangeDeg.push(Math.max(...values) - Math.min(...values));
      }
      run = [];
    };
    for (let i = 0; i < segment.length; i++) {
      const reference = referenceAt(segment, i, settings.referenceHalfWindowMs);
      if (reference) referenceResidualDeg.push(Math.abs(segment[i]!.v - reference.value));
      if (reference && Math.abs(reference.slopeDegPerS) < settings.stationarySpeedDegPerS) run.push(segment[i]!);
      else closeRun();
    }
    closeRun();
  }

  return {
    freshSamples,
    segments: segments.length,
    intervalsMs,
    stepDeg,
    secondDifferenceDeg,
    speedDegPerS,
    accelerationDegPerS2,
    referenceResidualDeg,
    stationaryWindows,
    stationaryMs,
    stationaryStdDeg,
    stationaryRangeDeg,
  };
}

/** Pools channels (for example every joint of one hand) before summarizing. */
export function poolMeasurements(channels: readonly ChannelMeasurements[]): ChannelMeasurements {
  const all = <K extends keyof ChannelMeasurements>(key: K) =>
    channels.flatMap((c) => c[key] as readonly number[]);
  const sum = (key: "freshSamples" | "segments" | "stationaryWindows" | "stationaryMs") =>
    channels.reduce((total, c) => total + c[key], 0);
  return {
    freshSamples: sum("freshSamples"),
    segments: sum("segments"),
    intervalsMs: all("intervalsMs"),
    stepDeg: all("stepDeg"),
    secondDifferenceDeg: all("secondDifferenceDeg"),
    speedDegPerS: all("speedDegPerS"),
    accelerationDegPerS2: all("accelerationDegPerS2"),
    referenceResidualDeg: all("referenceResidualDeg"),
    stationaryWindows: sum("stationaryWindows"),
    stationaryMs: sum("stationaryMs"),
    stationaryStdDeg: all("stationaryStdDeg"),
    stationaryRangeDeg: all("stationaryRangeDeg"),
  };
}

export interface ChannelSummary {
  readonly freshSamples: number;
  readonly segments: number;
  readonly observationIntervalMs: Distribution | null;
  readonly stepDeg: Distribution | null;
  readonly secondDifferenceDeg: Distribution | null;
  readonly speedDegPerS: Distribution | null;
  readonly accelerationDegPerS2: Distribution | null;
  readonly referenceResidualDeg: Distribution | null;
  readonly stationary: {
    readonly windows: number;
    readonly totalMs: number;
    readonly stdDeg: Distribution | null;
    readonly rangeDeg: Distribution | null;
  };
}

export function summarizeChannel(m: ChannelMeasurements): ChannelSummary {
  return {
    freshSamples: m.freshSamples,
    segments: m.segments,
    observationIntervalMs: distribution(m.intervalsMs),
    stepDeg: distribution(m.stepDeg),
    secondDifferenceDeg: distribution(m.secondDifferenceDeg),
    speedDegPerS: distribution(m.speedDegPerS),
    accelerationDegPerS2: distribution(m.accelerationDegPerS2),
    referenceResidualDeg: distribution(m.referenceResidualDeg),
    stationary: {
      windows: m.stationaryWindows,
      totalMs: Math.round(m.stationaryMs),
      stdDeg: distribution(m.stationaryStdDeg),
      rangeDeg: distribution(m.stationaryRangeDeg),
    },
  };
}

/** A gap in one channel: from the last fresh sample before it to the first fresh sample after it. */
export interface Discontinuity {
  readonly gapMs: number;
  readonly jumpDeg: number;
}

export function discontinuitiesOf(samples: readonly ChannelSample[]): Discontinuity[] {
  const segments = segmentsOf(samples);
  const result: Discontinuity[] = [];
  for (let i = 1; i < segments.length; i++) {
    const last = segments[i - 1]![segments[i - 1]!.length - 1]!;
    const first = segments[i]![0]!;
    result.push({ gapMs: first.t - last.t, jumpDeg: Math.abs(first.v - last.v) });
  }
  return result;
}

// ---- comparison of two versions of one channel -------------------------------

export interface ComparisonSettings {
  /** Lags from 0 to this are tried: a candidate (e.g. a filter) is assumed to trail, never lead. */
  readonly maxLagMs: number;
  readonly lagStepMs: number;
  /** A lag counts only if at least this share of the candidate's fresh samples can be paired. */
  readonly minCoverage: number;
}

export const DEFAULT_COMPARISON_SETTINGS: ComparisonSettings = { maxLagMs: 300, lagStepMs: 5, minCoverage: 0.5 };

export interface ChannelComparison {
  /** Candidate fresh samples paired with the baseline at zero lag. */
  readonly pairedSamples: number;
  readonly meanAbsDifferenceDeg: number | null;
  /** The lag at which the candidate best matches the baseline; null when no lag had enough coverage. */
  readonly lagMs: number | null;
  readonly meanAbsDifferenceAtLagDeg: number | null;
  /** 95th-percentile angular speed of the candidate over the baseline's: how much fast movement survives. */
  readonly peakSpeedRatio: number | null;
}

/** The baseline, linearly interpolated within its segments; undefined outside them. */
function interpolator(samples: readonly ChannelSample[]): (t: number) => number | undefined {
  const points: { t: number; v: number; segment: number }[] = [];
  segmentsOf(samples).forEach((segment, index) => segment.forEach((p) => points.push({ ...p, segment: index })));
  return (t) => {
    let lo = 0;
    let hi = points.length - 1;
    if (hi < 0 || t < points[0]!.t || t > points[hi]!.t) return undefined;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid]!.t <= t) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo]!;
    if (a.t === t) return a.v;
    const b = points[lo + 1];
    if (!b || b.segment !== a.segment) return undefined;
    return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

export function compareChannels(
  baseline: readonly ChannelSample[],
  candidate: readonly ChannelSample[],
  settings: ComparisonSettings = DEFAULT_COMPARISON_SETTINGS,
): ChannelComparison {
  const base = interpolator(baseline);
  const points = segmentsOf(candidate).flat();
  const differenceAt = (lagMs: number) => {
    let total = 0;
    let paired = 0;
    for (const p of points) {
      const b = base(p.t - lagMs);
      if (b === undefined) continue;
      total += Math.abs(p.v - b);
      paired++;
    }
    return { paired, mean: paired > 0 ? total / paired : null };
  };

  const atZero = differenceAt(0);
  let best: { lag: number; mean: number } | null = null;
  for (let lag = 0; lag <= settings.maxLagMs; lag += settings.lagStepMs) {
    const { paired, mean } = differenceAt(lag);
    if (mean === null || points.length === 0 || paired / points.length < settings.minCoverage) continue;
    if (!best || mean < best.mean) best = { lag, mean };
  }

  const baseP95 = distribution(measureChannel(baseline).speedDegPerS)?.p95 ?? null;
  const candidateP95 = distribution(measureChannel(candidate).speedDegPerS)?.p95 ?? null;
  return {
    pairedSamples: atZero.paired,
    meanAbsDifferenceDeg: atZero.mean === null ? null : round(atZero.mean),
    lagMs: best?.lag ?? null,
    meanAbsDifferenceAtLagDeg: best ? round(best.mean) : null,
    peakSpeedRatio: baseP95 && candidateP95 !== null ? round(candidateP95 / baseP95) : null,
  };
}
