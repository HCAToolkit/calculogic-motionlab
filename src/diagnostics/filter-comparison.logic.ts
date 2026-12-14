import type { HandMotionSnapshot } from "../application/handMotionStage";
import { FINGER_NAMES } from "../motion/hand/anatomy/handAnatomy";
import type { FilteredHandOutput } from "../motion/hand/filters/hand-pose-filter.logic";
import { angularDistance, type Quat } from "../motion/math/quaternion.logic";
import { JOINT_NAMES } from "../motion/hand/solvers/solvedHandPose";
import type { BodySide } from "../perception/observations/landmarkObservations";
import {
  HAND_CHANNELS,
  channelAnglesDeg,
  channelSamples,
  handFrameOf,
  measureHandTracking,
  type CollectedFrame,
  type HandFrame,
  type HandTrackingMeasurements,
} from "./hand-motion-quality.logic";
import {
  DEFAULT_COMPARISON_SETTINGS,
  DEFAULT_MOTION_QUALITY_SETTINGS,
  compareChannels,
  estimateLowMotionWindows,
  standardDeviation,
  validTimestamps,
  type ChannelComparison,
  type ComparisonSettings,
  type MotionQualitySettings,
} from "./motion-quality.logic";

/**
 * Comparison of a filtered hand pose with the unfiltered one it was made from
 * (issue #49; docs/ARCHITECTURE.md, "Offline rotation filtering (One Euro)").
 *
 * Reads both versions of each frame; changes neither. The unfiltered frame is
 * exactly what the motion-quality report measures; the filtered frame has the
 * same evaluation, the filter's own output status, and channel angles derived
 * from the filtered rotations by the same derivation. Every measurement is
 * taken at frames chosen from the unfiltered version, so the version being
 * judged never chooses its own population.
 */

const DEG = 180 / Math.PI;

/** "index.MCP", "thumb.CMC", ...: the 15 joints, in finger and joint order. */
export const JOINT_KEYS: readonly string[] = FINGER_NAMES.flatMap((finger) => JOINT_NAMES[finger].map((name) => `${finger}.${name}`));

/** Both versions' joint rotations at one fresh frame, in JOINT_KEYS order. */
export interface FrameRotations {
  readonly unfiltered: readonly Quat[];
  readonly filtered: readonly Quat[];
  /** Rotation each joint constraint discarded, radians. */
  readonly discardedRad: readonly number[];
}

export interface ComparisonHandFrame {
  readonly unfiltered: HandFrame;
  readonly filtered: HandFrame;
  /** Fresh frames only. */
  readonly rotations?: FrameRotations;
  /** The filtered pose passed through unfiltered (the first fresh pose after a reset). */
  readonly passedThrough: boolean;
  /** Filtered flexion channels moved by 360° to the unfiltered value's branch in this frame. */
  readonly wrapAdjustments: number;
}

export interface ComparisonFrame extends Omit<CollectedFrame, "hands"> {
  readonly hands: Readonly<Record<BodySide, ComparisonHandFrame>>;
}

/**
 * Moves a filtered angle by whole turns to within 180° of the unfiltered one:
 * flexion is an angle in (−180°, 180°], and a filtered value on the other
 * branch is the same rotation, not a large difference.
 */
export function toUnfilteredBranch(filteredDeg: number, unfilteredDeg: number): number {
  let value = filteredDeg;
  while (value - unfilteredDeg > 180) value -= 360;
  while (value - unfilteredDeg < -180) value += 360;
  return value;
}

const FLEXION_KEYS = new Set(HAND_CHANNELS.filter((c) => c.component === "flexion").map((c) => c.key));

/** One hand's frame in both versions, from the stage's snapshot and the filter's output for it. */
export function comparisonHandFrame(hand: HandMotionSnapshot["hands"][BodySide], filtered: FilteredHandOutput): ComparisonHandFrame {
  const unfiltered = handFrameOf(hand);
  const { evaluation } = hand;
  if (evaluation.status !== "solved" || filtered.status !== "solved") {
    const { anglesDeg: _angles, hingeResidualDeg: _residuals, ...state } = unfiltered;
    return { unfiltered, filtered: { ...state, output: filtered.status }, passedThrough: false, wrapAdjustments: 0 };
  }
  const anglesDeg = channelAnglesDeg(filtered.pose.fingers);
  let wrapAdjustments = 0;
  for (const key of Object.keys(anglesDeg)) {
    const reference = unfiltered.anglesDeg?.[key];
    if (!FLEXION_KEYS.has(key) || reference === undefined || !Number.isFinite(reference) || !Number.isFinite(anglesDeg[key]!)) continue;
    const adjusted = toUnfilteredBranch(anglesDeg[key]!, reference);
    if (adjusted !== anglesDeg[key]) wrapAdjustments++;
    anglesDeg[key] = adjusted;
  }
  const rotations: FrameRotations = {
    unfiltered: FINGER_NAMES.flatMap((finger) => evaluation.pose.fingers[finger].joints.map((j) => j.rotation)),
    filtered: FINGER_NAMES.flatMap((finger) => filtered.pose.fingers[finger].joints.map((j) => j.rotation)),
    discardedRad: FINGER_NAMES.flatMap((finger) => filtered.pose.fingers[finger].joints.map((j) => j.constraintDiscarded)),
  };
  return {
    unfiltered,
    filtered: { evaluation: "solved", output: "solved", anglesDeg },
    rotations,
    passedThrough: filtered.pose.passedThrough,
    wrapAdjustments,
  };
}

/** One version of the frames, in the shape the motion-quality measurements read. */
export function versionFrames(frames: readonly ComparisonFrame[], version: "unfiltered" | "filtered"): CollectedFrame[] {
  return frames.map(({ hands, ...frame }) => ({ ...frame, hands: { left: hands.left[version], right: hands.right[version] } }));
}

export interface FilterComparisonSettings {
  /** Low-motion windows are estimated on the unfiltered channel with these settings (the motion-quality report's). */
  readonly channel: MotionQualitySettings;
  readonly comparison: ComparisonSettings;
}

export const DEFAULT_FILTER_COMPARISON_SETTINGS: FilterComparisonSettings = {
  channel: DEFAULT_MOTION_QUALITY_SETTINGS,
  comparison: DEFAULT_COMPARISON_SETTINGS,
};

/** One unfiltered low-motion window, measured in both versions at its own frames. */
export interface WindowVariation {
  readonly samples: number;
  /** Frames of the window where the filtered channel has a finite value too: the population of both measurements. */
  readonly paired: number;
  /** Null unless at least two samples are paired. */
  readonly unfilteredStdDeg: number | null;
  readonly filteredStdDeg: number | null;
  readonly unfilteredRangeDeg: number | null;
  readonly filteredRangeDeg: number | null;
  /** filtered / unfiltered standard deviation; null when either is missing or the unfiltered one is 0. */
  readonly stdRatio: number | null;
}

export interface ChannelComparisonMeasurements {
  readonly windows: readonly WindowVariation[];
  readonly comparison: ChannelComparison;
}

export interface JointRotationMeasurements {
  /** Shortest-arc angle between the filtered and unfiltered rotation of the same fresh frame. */
  readonly distanceDeg: readonly number[];
  /** Rotation between consecutive fresh frames (both with valid timestamps), per version. */
  readonly unfilteredStepDeg: readonly number[];
  readonly filteredStepDeg: readonly number[];
  readonly discardedDeg: readonly number[];
}

export interface HandComparisonMeasurements {
  readonly tracking: {
    readonly unfiltered: HandTrackingMeasurements;
    readonly filtered: HandTrackingMeasurements;
    /** Evaluations, outputs, held runs, releases and reacquisitions agree. */
    readonly equal: boolean;
    /** Fresh filtered poses that passed through after a reset. */
    readonly passthroughs: number;
    /** Largest rotation between a passed-through filtered pose and the unfiltered one, degrees; null without passthroughs. */
    readonly passthroughMaxDistanceDeg: number | null;
  };
  readonly channels: Readonly<Record<string, ChannelComparisonMeasurements>>;
  readonly rotations: Readonly<Record<string, JointRotationMeasurements>>;
  readonly wrapAdjustments: number;
}

function trackingAgrees(a: HandTrackingMeasurements, b: HandTrackingMeasurements): boolean {
  const same = (x: Readonly<Record<string, number>>, y: Readonly<Record<string, number>>) =>
    Object.keys({ ...x, ...y }).every((k) => (x[k] ?? 0) === (y[k] ?? 0));
  return (
    same(a.evaluations, b.evaluations) &&
    same(a.outputs, b.outputs) &&
    a.heldRuns === b.heldRuns &&
    a.releases === b.releases &&
    a.reacquisitions.length === b.reacquisitions.length
  );
}

function windowVariation(indices: readonly number[], unfiltered: readonly (number | undefined)[], filtered: readonly (number | undefined)[]): WindowVariation {
  const u: number[] = [];
  const f: number[] = [];
  for (const i of indices) {
    const a = unfiltered[i];
    const b = filtered[i];
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    u.push(a);
    f.push(b);
  }
  if (u.length < 2) {
    return { samples: indices.length, paired: u.length, unfilteredStdDeg: null, filteredStdDeg: null, unfilteredRangeDeg: null, filteredRangeDeg: null, stdRatio: null };
  }
  const uStd = standardDeviation(u);
  const fStd = standardDeviation(f);
  return {
    samples: indices.length,
    paired: u.length,
    unfilteredStdDeg: uStd,
    filteredStdDeg: fStd,
    unfilteredRangeDeg: Math.max(...u) - Math.min(...u),
    filteredRangeDeg: Math.max(...f) - Math.min(...f),
    stdRatio: uStd > 0 ? fStd / uStd : null,
  };
}

export function measureFilterComparison(
  frames: readonly ComparisonFrame[],
  side: BodySide,
  settings: FilterComparisonSettings = DEFAULT_FILTER_COMPARISON_SETTINGS,
): HandComparisonMeasurements {
  const unfilteredFrames = versionFrames(frames, "unfiltered");
  const filteredFrames = versionFrames(frames, "filtered");
  const unfilteredTracking = measureHandTracking(unfilteredFrames, side);
  const filteredTracking = measureHandTracking(filteredFrames, side);

  const channels: Record<string, ChannelComparisonMeasurements> = {};
  for (const channel of HAND_CHANNELS) {
    const baseline = channelSamples(unfilteredFrames, side, channel.key);
    const candidate = channelSamples(filteredFrames, side, channel.key);
    const values = (samples: typeof baseline) => samples.map((s) => (s.state === "fresh" ? s.value : undefined));
    const u = values(baseline);
    const f = values(candidate);
    channels[channel.key] = {
      windows: estimateLowMotionWindows(baseline, settings.channel).map((w) => windowVariation(w.sampleIndices, u, f)),
      comparison: compareChannels(baseline, candidate, settings.comparison),
    };
  }

  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  const rotations = JOINT_KEYS.map(() => ({ distanceDeg: [] as number[], unfilteredStepDeg: [] as number[], filteredStepDeg: [] as number[], discardedDeg: [] as number[] }));
  let passthroughs = 0;
  let passthroughMaxDistanceDeg: number | null = null;
  let wrapAdjustments = 0;
  let previous: FrameRotations | null = null;
  frames.forEach((frame, index) => {
    const hand = frame.hands[side];
    wrapAdjustments += hand.wrapAdjustments;
    const current = valid[index] ? hand.rotations ?? null : null;
    if (hand.rotations) {
      const r = hand.rotations;
      const distances = r.unfiltered.map((q, j) => angularDistance(q, r.filtered[j]!) * DEG);
      distances.forEach((d, j) => {
        rotations[j]!.distanceDeg.push(d);
        rotations[j]!.discardedDeg.push(r.discardedRad[j]! * DEG);
      });
      if (hand.passedThrough) {
        passthroughs++;
        passthroughMaxDistanceDeg = Math.max(passthroughMaxDistanceDeg ?? 0, ...distances);
      }
    }
    // Steps only between consecutive fresh frames with valid timestamps: never across a gap or a broken timeline.
    if (previous && current) {
      for (let j = 0; j < JOINT_KEYS.length; j++) {
        rotations[j]!.unfilteredStepDeg.push(angularDistance(previous.unfiltered[j]!, current.unfiltered[j]!) * DEG);
        rotations[j]!.filteredStepDeg.push(angularDistance(previous.filtered[j]!, current.filtered[j]!) * DEG);
      }
    }
    previous = current;
  });

  return {
    tracking: {
      unfiltered: unfilteredTracking,
      filtered: filteredTracking,
      equal: trackingAgrees(unfilteredTracking, filteredTracking),
      passthroughs,
      passthroughMaxDistanceDeg,
    },
    channels,
    rotations: Object.fromEntries(JOINT_KEYS.map((key, j) => [key, rotations[j]!])),
    wrapAdjustments,
  };
}
