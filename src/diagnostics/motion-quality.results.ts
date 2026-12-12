import type { BodySide } from "../perception/observations/landmarkObservations";
import {
  channelDerivatives,
  DEFAULT_MOTION_QUALITY_OPTIONS,
  segmentHand,
  SIDES,
  smoothReference,
  stationaryWindows,
  type ChannelKey,
  type DiscontinuityCause,
  type MotionQualityOptions,
  type MotionSample,
} from "./motion-quality.logic";

/** Nearest-rank summary of a set of samples, in the unit its field names. */
export interface Spread {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function spread(samples: readonly number[]): Spread | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
  return { count: sorted.length, p50: round(rank(0.5)), p95: round(rank(0.95)), max: round(sorted[sorted.length - 1]!) };
}

/** Temporal measurements of one channel, over every tracking segment of one hand. */
export interface ChannelMotion {
  readonly perObservationDeg: Spread | null;
  readonly speedDegPerS: Spread | null;
  readonly accelerationDegPerS2: Spread | null;
  /** Absolute residual from the derived smooth reference, degrees. */
  readonly referenceResidualDeg: Spread | null;
  /** Standard deviation within each stationary window, degrees. */
  readonly stationaryStdDeg: Spread | null;
}

export interface HandMotionQuality {
  /** Frames by this frame's evaluation, and by what the hold policy output. */
  readonly evaluations: { readonly solved: number; readonly missing: number; readonly degenerate: number };
  readonly outputs: { readonly solved: number; readonly held: number; readonly released: number };
  /** Intervals between consecutive fresh solves inside tracking segments. */
  readonly observationIntervalsMs: Spread | null;
  /** Stepped motion: intervals longer than 1.5 times the median interval. */
  readonly longIntervals: { readonly thresholdMs: number; readonly count: number; readonly share: number } | null;
  readonly segments: { readonly count: number; readonly durationMs: Spread | null };
  readonly discontinuities: {
    readonly count: number;
    readonly byCause: Readonly<Record<DiscontinuityCause, number>>;
    /** Largest channel change across each discontinuity, degrees. */
    readonly reacquisitionJumpDeg: Spread | null;
  };
  readonly stationary: { readonly windows: number; readonly totalMs: number };
  /** Per channel (`<finger>.<joint>.<quantity>`). */
  readonly channels: Readonly<Record<ChannelKey, ChannelMotion>>;
  /** Anatomical measures, kept apart from the temporal ones so smoothing cannot hide them. */
  readonly anatomy: {
    /** Per hinge joint (`<finger>.<joint>`), degrees. */
    readonly hingeResidualDeg: Readonly<Record<string, Spread | null>>;
    /** Per flexion channel: share of fresh solves hyperextended past the threshold. */
    readonly hyperextensionShare: Readonly<Record<ChannelKey, number>>;
  };
}

export interface MotionQualityReport {
  /** What the smooth reference is, stated in every report. */
  readonly reference: string;
  readonly options: MotionQualityOptions;
  readonly frames: number;
  readonly hands: Readonly<Record<BodySide, HandMotionQuality>>;
}

function handQuality(samples: readonly MotionSample[], side: BodySide, options: MotionQualityOptions): HandMotionQuality {
  const evaluations = { solved: 0, missing: 0, degenerate: 0 };
  const outputs = { solved: 0, held: 0, released: 0 };
  const hinge = new Map<string, number[]>();
  const flexionCounts = new Map<ChannelKey, { hyper: number; total: number }>();
  const keys = new Set<ChannelKey>();
  for (const sample of samples) {
    const hand = sample.hands[side];
    evaluations[hand.evaluation]++;
    outputs[hand.output]++;
    for (const [joint, value] of Object.entries(hand.hingeResidual ?? {})) {
      if (!hinge.has(joint)) hinge.set(joint, []);
      hinge.get(joint)!.push(Math.abs(value));
    }
    for (const [key, value] of Object.entries(hand.channels ?? {})) {
      keys.add(key);
      if (!key.endsWith(".flexion")) continue;
      const counts = flexionCounts.get(key) ?? { hyper: 0, total: 0 };
      counts.total++;
      if (value < -options.hyperextensionDeg) counts.hyper++;
      flexionCounts.set(key, counts);
    }
  }

  const { segments, discontinuities } = segmentHand(samples, side, options);
  const channelKeys = [...keys].sort();
  const intervals: number[] = [];
  for (const segment of segments) {
    for (let i = 1; i < segment.length; i++) intervals.push(segment[i]!.timestampMs - segment[i - 1]!.timestampMs);
  }
  const windows = segments.flatMap((segment) => stationaryWindows(segment, channelKeys, options));

  const channels: Record<ChannelKey, ChannelMotion> = {};
  for (const key of channelKeys) {
    const perObservation: number[] = [];
    const speed: number[] = [];
    const acceleration: number[] = [];
    const residual: number[] = [];
    for (const segment of segments) {
      const d = channelDerivatives(segment, key);
      perObservation.push(...d.perObservationDeg);
      speed.push(...d.speedDegPerS);
      acceleration.push(...d.accelerationDegPerS2);
      for (const point of smoothReference(segment, key, options.smoothWindowMs)) if (point) residual.push(Math.abs(point.residual));
    }
    channels[key] = {
      perObservationDeg: spread(perObservation),
      speedDegPerS: spread(speed),
      accelerationDegPerS2: spread(acceleration),
      referenceResidualDeg: spread(residual),
      stationaryStdDeg: spread(windows.map((w) => w.channelStdDeg[key]).filter((v): v is number => v !== undefined)),
    };
  }

  const intervalSpread = spread(intervals);
  const thresholdMs = intervalSpread ? round(intervalSpread.p50 * 1.5) : 0;
  const longCount = intervals.filter((i) => i > thresholdMs).length;
  const byCause: Record<DiscontinuityCause, number> = { "not-solved": 0, interval: 0, timestamp: 0 };
  for (const d of discontinuities) byCause[d.cause]++;

  return {
    evaluations,
    outputs,
    observationIntervalsMs: intervalSpread,
    longIntervals: intervalSpread ? { thresholdMs, count: longCount, share: round(longCount / intervals.length) } : null,
    segments: { count: segments.length, durationMs: spread(segments.map((s) => s[s.length - 1]!.timestampMs - s[0]!.timestampMs)) },
    discontinuities: {
      count: discontinuities.length,
      byCause,
      reacquisitionJumpDeg: spread(discontinuities.map((d) => d.reacquisitionJumpDeg)),
    },
    stationary: { windows: windows.length, totalMs: round(windows.reduce((sum, w) => sum + w.durationMs, 0)) },
    channels,
    anatomy: {
      hingeResidualDeg: Object.fromEntries([...hinge].sort(([a], [b]) => a.localeCompare(b)).map(([joint, values]) => [joint, spread(values)])),
      hyperextensionShare: Object.fromEntries(
        [...flexionCounts].sort(([a], [b]) => a.localeCompare(b)).map(([key, c]) => [key, round(c.hyper / c.total)]),
      ),
    },
  };
}

export function motionQualityReport(
  samples: readonly MotionSample[],
  options: MotionQualityOptions = DEFAULT_MOTION_QUALITY_OPTIONS,
): MotionQualityReport {
  const hands = {} as Record<BodySide, HandMotionQuality>;
  for (const side of SIDES) hands[side] = handQuality(samples, side, options);
  return {
    reference:
      `Derived, not ground truth: a local linear fit over ${options.smoothWindowMs} ms of fresh solves within one tracking segment. ` +
      `Stationary windows: every channel's reference slower than ${options.stationarySpeedDegPerS}°/s for at least ${options.stationaryMinMs} ms.`,
    options,
    frames: samples.length,
    hands,
  };
}
