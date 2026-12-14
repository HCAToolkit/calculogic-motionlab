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
  periodicDifferenceDeg,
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
 *
 * Periodic channels. Flexion is a signed angle in (−180°, 180°]: near ±180°
 * a tiny rotation can change its value by almost 360°. The motion-quality
 * report (version 2) measures the scalar as it is, and keeps doing so. This
 * comparison gives each kind of measurement its own periodic meaning:
 * - same-frame differences (lag pairing, zero-lag difference): the shortest
 *   periodic difference (compareChannels with periodic);
 * - speeds, interpolation and window variation: continuous values within
 *   each segment (continuousVersions): each version continues from its own
 *   previous value, and the filtered version starts each segment on the
 *   branch of the same frame's unfiltered value;
 * - reacquisition jumps: the shortest periodic difference between the gap's
 *   two boundary frames (gapJumpDeg), whatever either version's branch.
 * Which frames are in a low-motion window is still decided on the
 * unfiltered scalar channel exactly as the motion-quality report decides it.
 * Abduction (within ±90°) and bends (0° to 180°) are not periodic.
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
  /** Joints whose filtered rotation is the solver's own: all of them in a passed-through pose, or one that restarted alone. */
  readonly passedThrough: readonly boolean[];
}

export interface ComparisonHandFrame {
  readonly unfiltered: HandFrame;
  readonly filtered: HandFrame;
  /** Fresh frames only. */
  readonly rotations?: FrameRotations;
  /** The whole filtered pose passed through unfiltered (the first fresh pose after a reset, or one at an invalid timestamp). */
  readonly passedThrough: boolean;
}

export interface ComparisonFrame extends Omit<CollectedFrame, "hands"> {
  readonly hands: Readonly<Record<BodySide, ComparisonHandFrame>>;
}

/** Moves an angle by whole turns to within 180° of a reference: the same rotation, on the reference's branch. */
export function toUnfilteredBranch(valueDeg: number, referenceDeg: number): number {
  let value = valueDeg;
  while (value - referenceDeg > 180) value -= 360;
  while (value - referenceDeg < -180) value += 360;
  return value;
}

/** The signed periodic channels: every flexion, in (−180°, 180°]. */
export const PERIODIC_CHANNEL_KEYS: ReadonlySet<string> = new Set(HAND_CHANNELS.filter((c) => c.component === "flexion").map((c) => c.key));

/** One hand's frame in both versions, from the stage's snapshot and the filter's output for it. */
export function comparisonHandFrame(hand: Pick<HandMotionSnapshot["hands"][BodySide], "evaluation" | "output">, filtered: FilteredHandOutput): ComparisonHandFrame {
  const unfiltered = handFrameOf(hand);
  const { evaluation } = hand;
  if (evaluation.status !== "solved" || filtered.status !== "solved") {
    const { anglesDeg: _angles, hingeResidualDeg: _residuals, ...state } = unfiltered;
    return { unfiltered, filtered: { ...state, output: filtered.status }, passedThrough: false };
  }
  const rotations: FrameRotations = {
    unfiltered: FINGER_NAMES.flatMap((finger) => evaluation.pose.fingers[finger].joints.map((j) => j.rotation)),
    filtered: FINGER_NAMES.flatMap((finger) => filtered.pose.fingers[finger].joints.map((j) => j.rotation)),
    discardedRad: FINGER_NAMES.flatMap((finger) => filtered.pose.fingers[finger].joints.map((j) => j.constraintDiscarded)),
    passedThrough: FINGER_NAMES.flatMap((finger) => filtered.pose.fingers[finger].joints.map((j) => j.passedThrough)),
  };
  return {
    unfiltered,
    filtered: { evaluation: "solved", output: "solved", anglesDeg: channelAnglesDeg(filtered.pose.fingers) },
    rotations,
    passedThrough: filtered.pose.passedThrough,
  };
}

/** One version of the frames, in the shape the motion-quality measurements read. */
export function versionFrames(frames: readonly ComparisonFrame[], version: "unfiltered" | "filtered"): CollectedFrame[] {
  return frames.map(({ hands, ...frame }) => ({ ...frame, hands: { left: hands.left[version], right: hands.right[version] } }));
}

export interface ContinuousVersions {
  readonly unfiltered: CollectedFrame[];
  readonly filtered: CollectedFrame[];
  /** Unfiltered flexion values moved by whole turns to continue from the hand's previous fresh value. */
  readonly unfilteredUnwrapped: number;
  /** Filtered flexion values moved by whole turns: onto the unfiltered branch at a segment's start, or to continue the segment. */
  readonly filteredAligned: number;
}

/**
 * Both versions of one hand with continuous flexion channels (see the module
 * comment). The unfiltered value continues from the previous fresh value of
 * the hand (across gaps too, which changes no measurement: nothing is paired
 * or differenced across a gap). The filtered value continues from its own
 * previous value within a segment, so its speeds are its own; at the first
 * value of a segment it takes the branch of the same frame's continuous
 * unfiltered value (without one, it continues from its last value). A
 * segment ends where segmentChannel ends one: a frame that isn't solved, an
 * invalid timestamp or a value that isn't finite. Only finite values move;
 * nothing else in the frames changes.
 */
export function continuousVersions(frames: readonly ComparisonFrame[], side: BodySide): ContinuousVersions {
  const lastU = new Map<string, number>();
  const lastF = new Map<string, number>();
  /** Channels whose previous filtered value is in the current segment. */
  const inSegment = new Set<string>();
  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  let unfilteredUnwrapped = 0;
  let filteredAligned = 0;
  const move = (frame: HandFrame, edit: (anglesDeg: Record<string, number>) => void): HandFrame => {
    if (!frame.anglesDeg) return frame;
    const anglesDeg = { ...frame.anglesDeg };
    edit(anglesDeg);
    return { ...frame, anglesDeg };
  };
  const unfiltered: CollectedFrame[] = [];
  const filtered: CollectedFrame[] = [];
  frames.forEach(({ hands, ...frame }, index) => {
    const hand = hands[side];
    if (!valid[index] || hand.filtered.evaluation !== "solved") inSegment.clear();
    const u = move(hand.unfiltered, (angles) => {
      for (const key of PERIODIC_CHANNEL_KEYS) {
        const value = angles[key];
        if (value === undefined || !Number.isFinite(value)) continue;
        const previous = lastU.get(key);
        const moved = previous === undefined ? value : toUnfilteredBranch(value, previous);
        if (moved !== value) unfilteredUnwrapped++;
        angles[key] = moved;
        lastU.set(key, moved);
      }
    });
    const f = move(hand.filtered, (angles) => {
      for (const key of PERIODIC_CHANNEL_KEYS) {
        const value = angles[key];
        if (value === undefined || !Number.isFinite(value)) {
          inSegment.delete(key);
          continue;
        }
        const sameFrame = u.anglesDeg?.[key];
        const reference =
          inSegment.has(key) || sameFrame === undefined || !Number.isFinite(sameFrame) ? lastF.get(key) : sameFrame;
        const moved = reference === undefined ? value : toUnfilteredBranch(value, reference);
        if (moved !== value) filteredAligned++;
        angles[key] = moved;
        lastF.set(key, moved);
        if (valid[index]) inSegment.add(key);
      }
    });
    const other: BodySide = side === "left" ? "right" : "left";
    unfiltered.push({ ...frame, hands: { [side]: u, [other]: hands[other].unfiltered } as Record<BodySide, HandFrame> });
    filtered.push({ ...frame, hands: { [side]: f, [other]: hands[other].filtered } as Record<BodySide, HandFrame> });
  });
  return { unfiltered, filtered, unfilteredUnwrapped, filteredAligned };
}

/**
 * A reacquisition's jump: the largest change of any channel with a finite
 * value at both boundary frames, periodic channels by their shortest
 * periodic difference. Null when no channel has a value at both.
 */
export function gapJumpDeg(before: HandFrame, after: HandFrame): number | null {
  let jump: number | null = null;
  for (const channel of HAND_CHANNELS) {
    const a = before.anglesDeg?.[channel.key];
    const b = after.anglesDeg?.[channel.key];
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    const change = PERIODIC_CHANNEL_KEYS.has(channel.key) ? periodicDifferenceDeg(b, a) : b - a;
    jump = Math.max(jump ?? 0, Math.abs(change));
  }
  return jump;
}

/** One version's jump at one gap, identified by the gap's boundary frames. */
export interface GapJump {
  readonly lastSolvedPosition: number;
  readonly reacquiredPosition: number;
  readonly jumpDeg: number | null;
}

/**
 * Whether the filtered version made the same tracking decisions as the
 * unfiltered one at every frame: evaluation, degeneracy and output. Equal
 * counts alone wouldn't show that the events are the same events.
 */
export function trackingCorresponds(unfiltered: readonly CollectedFrame[], filtered: readonly CollectedFrame[], side: BodySide): boolean {
  return (
    unfiltered.length === filtered.length &&
    unfiltered.every((frame, i) => {
      const a = frame.hands[side];
      const b = filtered[i]!.hands[side];
      return a.evaluation === b.evaluation && a.degeneracy === b.degeneracy && a.output === b.output;
    })
  );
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
    /** Every frame's evaluation, degeneracy and output agree (trackingCorresponds). */
    readonly equal: boolean;
    /** Each version's jump at each of its reacquisitions (gapJumpDeg), in order. */
    readonly gapJumps: { readonly unfiltered: readonly GapJump[]; readonly filtered: readonly GapJump[] };
    /**
     * Reacquisitions paired by their boundary frames: each version's jump at
     * the same gap. A reacquisition of either version without a counterpart is counted, not paired.
     */
    readonly reacquisitionPairs: readonly { readonly unfilteredJumpDeg: number | null; readonly filteredJumpDeg: number | null }[];
    readonly unpairedReacquisitions: number;
    /** Fresh filtered poses that passed through whole (after a reset, or at an invalid timestamp). */
    readonly passthroughs: number;
    /** Joints that restarted alone (a step that wasn't finite) in a pose that was otherwise filtered. */
    readonly jointRestarts: number;
    /**
     * Largest rotation between a passed-through joint and its unfiltered
     * rotation, over every joint that passed through (whole poses and
     * individual restarts), degrees; null when none did. Filtered joints don't enter it.
     */
    readonly passthroughMaxDistanceDeg: number | null;
  };
  readonly channels: Readonly<Record<string, ChannelComparisonMeasurements>>;
  readonly rotations: Readonly<Record<string, JointRotationMeasurements>>;
  readonly periodicChannels: { readonly unfilteredUnwrapped: number; readonly filteredAligned: number };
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
  // Window membership: the unfiltered scalar channel, exactly as the motion-quality report decides it.
  const scalarUnfiltered = versionFrames(frames, "unfiltered");
  const continuous = continuousVersions(frames, side);
  const scalarFiltered = versionFrames(frames, "filtered");
  const unfilteredTracking = measureHandTracking(scalarUnfiltered, side);
  const filteredTracking = measureHandTracking(scalarFiltered, side);

  const channels: Record<string, ChannelComparisonMeasurements> = {};
  for (const channel of HAND_CHANNELS) {
    const baseline = channelSamples(continuous.unfiltered, side, channel.key);
    const candidate = channelSamples(continuous.filtered, side, channel.key);
    const values = (samples: typeof baseline) => samples.map((s) => (s.state === "fresh" ? s.value : undefined));
    const u = values(baseline);
    const f = values(candidate);
    const windows = estimateLowMotionWindows(channelSamples(scalarUnfiltered, side, channel.key), settings.channel);
    channels[channel.key] = {
      windows: windows.map((w) => windowVariation(w.sampleIndices, u, f)),
      comparison: compareChannels(baseline, candidate, settings.comparison, PERIODIC_CHANNEL_KEYS.has(channel.key)),
    };
  }

  const jumpsOf = (tracking: HandTrackingMeasurements, version: "unfiltered" | "filtered"): GapJump[] =>
    tracking.reacquisitions.map(({ lastSolvedPosition, reacquiredPosition }) => ({
      lastSolvedPosition,
      reacquiredPosition,
      jumpDeg: gapJumpDeg(frames[lastSolvedPosition]!.hands[side][version], frames[reacquiredPosition]!.hands[side][version]),
    }));
  const gapJumps = { unfiltered: jumpsOf(unfilteredTracking, "unfiltered"), filtered: jumpsOf(filteredTracking, "filtered") };
  const filteredByGap = new Map(gapJumps.filtered.map((r) => [`${r.lastSolvedPosition}:${r.reacquiredPosition}`, r]));
  const reacquisitionPairs: { unfilteredJumpDeg: number | null; filteredJumpDeg: number | null }[] = [];
  for (const r of gapJumps.unfiltered) {
    const match = filteredByGap.get(`${r.lastSolvedPosition}:${r.reacquiredPosition}`);
    if (match) reacquisitionPairs.push({ unfilteredJumpDeg: r.jumpDeg, filteredJumpDeg: match.jumpDeg });
  }
  const unpairedReacquisitions = gapJumps.unfiltered.length + gapJumps.filtered.length - 2 * reacquisitionPairs.length;

  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  const rotations = JOINT_KEYS.map(() => ({ distanceDeg: [] as number[], unfilteredStepDeg: [] as number[], filteredStepDeg: [] as number[], discardedDeg: [] as number[] }));
  let passthroughs = 0;
  let jointRestarts = 0;
  let passthroughMaxDistanceDeg: number | null = null;
  let previous: FrameRotations | null = null;
  frames.forEach((frame, index) => {
    const hand = frame.hands[side];
    const current = valid[index] ? hand.rotations ?? null : null;
    if (hand.rotations) {
      const r = hand.rotations;
      const distances = r.unfiltered.map((q, j) => angularDistance(q, r.filtered[j]!) * DEG);
      distances.forEach((d, j) => {
        rotations[j]!.distanceDeg.push(d);
        rotations[j]!.discardedDeg.push(r.discardedRad[j]! * DEG);
      });
      if (hand.passedThrough) passthroughs++;
      r.passedThrough.forEach((passed, j) => {
        if (!passed) return;
        if (!hand.passedThrough) jointRestarts++;
        passthroughMaxDistanceDeg = Math.max(passthroughMaxDistanceDeg ?? 0, distances[j]!);
      });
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
      equal: trackingCorresponds(scalarUnfiltered, scalarFiltered, side),
      gapJumps,
      reacquisitionPairs,
      unpairedReacquisitions,
      passthroughs,
      jointRestarts,
      passthroughMaxDistanceDeg,
    },
    channels,
    rotations: Object.fromEntries(JOINT_KEYS.map((key, j) => [key, rotations[j]!])),
    periodicChannels: { unfilteredUnwrapped: continuous.unfilteredUnwrapped, filteredAligned: continuous.filteredAligned },
  };
}
