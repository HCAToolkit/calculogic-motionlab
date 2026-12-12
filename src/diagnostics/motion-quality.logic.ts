import type { HandMotionSnapshot } from "../application/handMotionStage";
import { FINGER_NAMES, type FingerName } from "../motion/hand/anatomy/handAnatomy";
import { JOINT_NAMES, type SolvedHandPose } from "../motion/hand/solvers/solvedHandPose";
import type { BodySide } from "../perception/observations/landmarkObservations";

/**
 * Motion-quality measurements over solved finger poses (issue #28,
 * docs/ARCHITECTURE.md "Motion-quality diagnostics"). Pure: it reads samples
 * taken from hand snapshots and never changes what is output.
 *
 * Only fresh solves are measured; a held pose is not an observation.
 * Differences never cross a discontinuity. Time is each frame's own
 * timestamp, so a replayed clip measures the same however it is paced.
 * The smooth reference is derived evidence, not ground truth.
 */

export type ChannelQuantity = "flexion" | "abduction" | "bend";

/** `<finger>.<joint>.<quantity>`, e.g. `index.PIP.flexion`. */
export type ChannelKey = string;

/** One hand in one frame: its tracking state, and its joint angles in degrees only when solved this frame. */
export interface HandSample {
  readonly evaluation: "missing" | "degenerate" | "solved";
  readonly output: "solved" | "held" | "released";
  /** Fresh solves only: temporal channels in degrees. Null for missing, degenerate and held frames. */
  readonly channels: Readonly<Record<ChannelKey, number>> | null;
  /** Fresh solves only: hinge residual per hinge joint (`<finger>.<joint>`), degrees. An anatomical measure, not a temporal one. */
  readonly hingeResidual: Readonly<Record<string, number>> | null;
}

/** Image-free and small: safe to retain for a session. */
export interface MotionSample {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly hands: Readonly<Record<BodySide, HandSample>>;
}

export interface MotionQualityOptions {
  /** An interval longer than this splits a tracking segment (the hold policy's default hold). */
  readonly maxIntervalMs: number;
  /** Width of the local linear fit that forms the derived smooth reference. */
  readonly smoothWindowMs: number;
  /** A sample is slow when every channel's reference speed is at most this. */
  readonly stationarySpeedDegPerS: number;
  /** Slow samples form a stationary window when they last at least this long. */
  readonly stationaryMinMs: number;
  /** Flexion below minus this counts as hyperextension. */
  readonly hyperextensionDeg: number;
}

export const DEFAULT_MOTION_QUALITY_OPTIONS: MotionQualityOptions = {
  maxIntervalMs: 400,
  smoothWindowMs: 250,
  stationarySpeedDegPerS: 30,
  stationaryMinMs: 500,
  hyperextensionDeg: 10,
};

export const SIDES: readonly BodySide[] = ["left", "right"];

const deg = (radians: number) => (radians * 180) / Math.PI;

export function channelKey(finger: FingerName, joint: string, quantity: ChannelQuantity): ChannelKey {
  return `${finger}.${joint}.${quantity}`;
}

function poseChannels(pose: SolvedHandPose): { channels: Record<ChannelKey, number>; hingeResidual: Record<string, number> } {
  const channels: Record<ChannelKey, number> = {};
  const hingeResidual: Record<string, number> = {};
  for (const finger of FINGER_NAMES) {
    pose.fingers[finger].joints.forEach((joint, i) => {
      const name = JOINT_NAMES[finger][i]!;
      channels[channelKey(finger, name, "bend")] = deg(joint.bend);
      if (joint.flexion !== undefined) channels[channelKey(finger, name, "flexion")] = deg(joint.flexion);
      if (joint.abduction !== undefined) channels[channelKey(finger, name, "abduction")] = deg(joint.abduction);
      if (joint.hingeResidual !== undefined) hingeResidual[`${finger}.${name}`] = deg(joint.hingeResidual);
    });
  }
  return { channels, hingeResidual };
}

/** Takes the fresh solve from a snapshot; a held pose contributes its state but no angles. */
export function motionSample(snapshot: HandMotionSnapshot): MotionSample {
  const hands = {} as Record<BodySide, HandSample>;
  for (const side of SIDES) {
    const { evaluation, output } = snapshot.hands[side];
    const fresh = evaluation.status === "solved" ? poseChannels(evaluation.pose) : null;
    hands[side] = {
      evaluation: evaluation.status,
      output: output.status,
      channels: fresh?.channels ?? null,
      hingeResidual: fresh?.hingeResidual ?? null,
    };
  }
  return { frameIndex: snapshot.frameIndex, timestampMs: snapshot.timestampMs, hands };
}

// ---- tracking segments and discontinuities ----------------------------------

export interface SegmentPoint {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly channels: Readonly<Record<ChannelKey, number>>;
}

/** Consecutive fresh solves of one hand with no discontinuity between them. */
export type TrackingSegment = readonly SegmentPoint[];

/**
 * Why two fresh solves are not differenced:
 * - "not-solved": frames between them were missing, degenerate (and so held or released);
 * - "interval": the interval exceeds `maxIntervalMs`;
 * - "timestamp": the timestamp did not increase (a restarted or reordered timeline).
 */
export type DiscontinuityCause = "not-solved" | "interval" | "timestamp";

export interface Discontinuity {
  readonly cause: DiscontinuityCause;
  /** Last fresh solve before, and first after. */
  readonly fromFrameIndex: number;
  readonly toFrameIndex: number;
  readonly durationMs: number;
  /** Frames between the two solves, by evaluation and by output. */
  readonly between: { readonly missing: number; readonly degenerate: number; readonly held: number; readonly released: number };
  /** Largest absolute change of any channel across the gap, degrees: the jump at reacquisition. */
  readonly reacquisitionJumpDeg: number;
}

export interface SegmentedHand {
  readonly segments: readonly TrackingSegment[];
  readonly discontinuities: readonly Discontinuity[];
}

function largestChange(a: Readonly<Record<ChannelKey, number>>, b: Readonly<Record<ChannelKey, number>>): number {
  let largest = 0;
  for (const key of Object.keys(a)) {
    const other = b[key];
    if (other !== undefined) largest = Math.max(largest, Math.abs(other - a[key]!));
  }
  return largest;
}

export function segmentHand(
  samples: readonly MotionSample[],
  side: BodySide,
  options: MotionQualityOptions = DEFAULT_MOTION_QUALITY_OPTIONS,
): SegmentedHand {
  const segments: SegmentPoint[][] = [];
  const discontinuities: Discontinuity[] = [];
  let current: SegmentPoint[] | null = null;
  let between = { missing: 0, degenerate: 0, held: 0, released: 0 };
  for (const sample of samples) {
    const hand = sample.hands[side];
    if (!hand.channels) {
      if (hand.evaluation === "missing") between.missing++;
      if (hand.evaluation === "degenerate") between.degenerate++;
      if (hand.output === "held") between.held++;
      if (hand.output === "released") between.released++;
      continue;
    }
    const point: SegmentPoint = { frameIndex: sample.frameIndex, timestampMs: sample.timestampMs, channels: hand.channels };
    const last = current?.[current.length - 1];
    if (last) {
      const intervalMs = point.timestampMs - last.timestampMs;
      const gapFrames = between.missing + between.degenerate;
      const cause: DiscontinuityCause | null =
        intervalMs <= 0 ? "timestamp" : gapFrames > 0 ? "not-solved" : intervalMs > options.maxIntervalMs ? "interval" : null;
      if (cause) {
        discontinuities.push({
          cause,
          fromFrameIndex: last.frameIndex,
          toFrameIndex: point.frameIndex,
          durationMs: intervalMs,
          between,
          reacquisitionJumpDeg: largestChange(last.channels, point.channels),
        });
        current = null;
      }
    }
    if (!current) {
      current = [];
      segments.push(current);
    }
    current.push(point);
    between = { missing: 0, degenerate: 0, held: 0, released: 0 };
  }
  return { segments, discontinuities };
}

// ---- channel derivatives -----------------------------------------------------

export interface ChannelDerivatives {
  /** Interval before each difference, ms. */
  readonly intervalsMs: readonly number[];
  /** Absolute change per observation, degrees. */
  readonly perObservationDeg: readonly number[];
  /** Absolute velocity over each actual interval, degrees per second. */
  readonly speedDegPerS: readonly number[];
  /** Absolute change of velocity over the mean of the two intervals, degrees per second squared. */
  readonly accelerationDegPerS2: readonly number[];
}

/** Differences within one segment, using the actual irregular intervals. */
export function channelDerivatives(segment: TrackingSegment, key: ChannelKey): ChannelDerivatives {
  const intervalsMs: number[] = [];
  const perObservationDeg: number[] = [];
  const speedDegPerS: number[] = [];
  const accelerationDegPerS2: number[] = [];
  let previousVelocity: number | null = null;
  let previousIntervalMs = 0;
  for (let i = 1; i < segment.length; i++) {
    const a = segment[i - 1]!.channels[key];
    const b = segment[i]!.channels[key];
    const dt = segment[i]!.timestampMs - segment[i - 1]!.timestampMs;
    if (a === undefined || b === undefined || dt <= 0) {
      previousVelocity = null;
      continue;
    }
    const velocity = ((b - a) / dt) * 1000;
    intervalsMs.push(dt);
    perObservationDeg.push(Math.abs(b - a));
    speedDegPerS.push(Math.abs(velocity));
    if (previousVelocity !== null) {
      accelerationDegPerS2.push(Math.abs(((velocity - previousVelocity) / ((dt + previousIntervalMs) / 2)) * 1000));
    }
    previousVelocity = velocity;
    previousIntervalMs = dt;
  }
  return { intervalsMs, perObservationDeg, speedDegPerS, accelerationDegPerS2 };
}

// ---- derived smooth reference -----------------------------------------------

/** The derived reference at one sample: a local linear fit. Not ground truth. */
export interface ReferencePoint {
  readonly value: number;
  readonly slopeDegPerS: number;
  /** Observed minus reference, degrees. */
  readonly residual: number;
}

/**
 * Local linear least-squares fit centred on each sample, over samples within
 * half the window on either side, in the same segment. Null where fewer than
 * three samples fall in the window, or where the samples do not reach at
 * least a quarter window on both sides: a one-sided fit near a segment's ends
 * would absorb the noise it is meant to expose.
 */
export function smoothReference(segment: TrackingSegment, key: ChannelKey, windowMs: number): (ReferencePoint | null)[] {
  const half = windowMs / 2;
  return segment.map((centre) => {
    const observed = centre.channels[key];
    if (observed === undefined) return null;
    let n = 0;
    let st = 0;
    let sx = 0;
    let stt = 0;
    let stx = 0;
    let earliest = 0;
    let latest = 0;
    for (const p of segment) {
      const x = p.channels[key];
      const t = (p.timestampMs - centre.timestampMs) / 1000;
      if (x === undefined || Math.abs(t * 1000) > half) continue;
      n++;
      st += t;
      sx += x;
      stt += t * t;
      stx += t * x;
      earliest = Math.min(earliest, t * 1000);
      latest = Math.max(latest, t * 1000);
    }
    if (n < 3 || earliest > -half / 2 || latest < half / 2) return null;
    const denominator = n * stt - st * st;
    const slope = denominator === 0 ? 0 : (n * stx - st * sx) / denominator;
    const value = (sx - slope * st) / n;
    return { value, slopeDegPerS: slope, residual: observed - value };
  });
}

// ---- stationary windows ------------------------------------------------------

export interface StationaryWindow {
  readonly fromFrameIndex: number;
  readonly toFrameIndex: number;
  readonly durationMs: number;
  /** Population standard deviation of each channel's observed values in the window, degrees. */
  readonly channelStdDeg: Readonly<Record<ChannelKey, number>>;
}

/**
 * Runs of samples where every channel's derived reference moves no faster
 * than `stationarySpeedDegPerS`, lasting at least `stationaryMinMs`. The
 * variation inside is temporal noise on a pose that is, by this derived
 * criterion, held still.
 */
export function stationaryWindows(
  segment: TrackingSegment,
  keys: readonly ChannelKey[],
  options: MotionQualityOptions = DEFAULT_MOTION_QUALITY_OPTIONS,
): StationaryWindow[] {
  const references = keys.map((key) => smoothReference(segment, key, options.smoothWindowMs));
  const slow = segment.map((_, i) =>
    references.every((reference) => {
      const point = reference[i];
      return point !== null && point !== undefined && Math.abs(point.slopeDegPerS) <= options.stationarySpeedDegPerS;
    }),
  );
  const windows: StationaryWindow[] = [];
  let start = -1;
  const close = (end: number) => {
    const first = segment[start]!;
    const last = segment[end]!;
    const durationMs = last.timestampMs - first.timestampMs;
    if (durationMs >= options.stationaryMinMs) {
      const channelStdDeg: Record<ChannelKey, number> = {};
      for (const key of keys) {
        const values = segment.slice(start, end + 1).map((p) => p.channels[key]).filter((v): v is number => v !== undefined);
        const mean = values.reduce((s, v) => s + v, 0) / values.length;
        channelStdDeg[key] = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
      }
      windows.push({ fromFrameIndex: first.frameIndex, toFrameIndex: last.frameIndex, durationMs, channelStdDeg });
    }
  };
  slow.forEach((isSlow, i) => {
    if (isSlow && start < 0) start = i;
    if (!isSlow && start >= 0) {
      close(i - 1);
      start = -1;
    }
  });
  if (start >= 0) close(segment.length - 1);
  return windows;
}

// ---- comparing two series of one channel ------------------------------------

export interface TimedValue {
  readonly timestampMs: number;
  readonly value: number;
}

export interface SeriesComparison {
  /** Shift of the candidate that best matches the reference; positive means the candidate trails it. */
  readonly lagMs: number;
  /** Root-mean-square difference at that lag and with no shift, degrees. */
  readonly rmsAtLagDeg: number;
  readonly rmsUnshiftedDeg: number;
  /** Reference samples that overlapped the shifted candidate at the best lag. */
  readonly overlap: number;
}

function valueAt(series: readonly TimedValue[], t: number): number | null {
  if (series.length === 0 || t < series[0]!.timestampMs || t > series[series.length - 1]!.timestampMs) return null;
  let lo = 0;
  let hi = series.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid]!.timestampMs <= t) lo = mid;
    else hi = mid;
  }
  const a = series[lo]!;
  const b = series[hi]!;
  if (b.timestampMs === a.timestampMs) return a.value;
  return a.value + ((b.value - a.value) * (t - a.timestampMs)) / (b.timestampMs - a.timestampMs);
}

function rmsAt(reference: readonly TimedValue[], candidate: readonly TimedValue[], lagMs: number): { rms: number; overlap: number } {
  let sum = 0;
  let overlap = 0;
  for (const r of reference) {
    const c = valueAt(candidate, r.timestampMs + lagMs);
    if (c === null) continue;
    sum += (c - r.value) ** 2;
    overlap++;
  }
  return { rms: overlap ? Math.sqrt(sum / overlap) : Number.NaN, overlap };
}

/**
 * Compares two series of the same channel on one timeline, for example the
 * unfiltered solve and a filtered one, or two solvers. The candidate is
 * linearly interpolated at the reference's timestamps shifted by each lag in
 * [0, maxLagMs]; the lag with the smallest difference estimates how far the
 * candidate trails.
 */
export function compareSeries(
  reference: readonly TimedValue[],
  candidate: readonly TimedValue[],
  maxLagMs = 300,
  stepMs = 5,
): SeriesComparison | null {
  const unshifted = rmsAt(reference, candidate, 0);
  if (!unshifted.overlap) return null;
  let best = { lagMs: 0, ...unshifted };
  for (let lag = stepMs; lag <= maxLagMs; lag += stepMs) {
    const at = rmsAt(reference, candidate, lag);
    if (at.overlap >= Math.max(3, unshifted.overlap / 2) && at.rms < best.rms) best = { lagMs: lag, ...at };
  }
  return { lagMs: best.lagMs, rmsAtLagDeg: best.rms, rmsUnshiftedDeg: unshifted.rms, overlap: best.overlap };
}
