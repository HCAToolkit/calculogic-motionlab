import type { HandMotionSnapshot } from "../application/handMotionStage";
import type { TimestampBasis } from "../capture/capturedFrame";
import { FINGER_NAMES, type FingerName, type HandDegeneracy } from "../motion/hand/anatomy/handAnatomy";
import { JOINT_NAMES } from "../motion/hand/solvers/solvedHandPose";
import type { BodySide } from "../perception/observations/landmarkObservations";
import {
  DEFAULT_MOTION_QUALITY_SETTINGS,
  measureChannel,
  validTimestamps,
  type ChannelMeasurements,
  type ChannelSample,
  type MotionQualitySettings,
} from "./motion-quality.logic";

/**
 * Hand motion quality (issue #29): builds joint-angle channels from hand
 * motion snapshots and measures them, next to the tracking, fit and anatomy
 * evidence that smoothing must not hide.
 *
 * Reads the solved, unfiltered pose and the hold policy's decision; changes
 * neither. A held pose is recorded as held, never as a fresh observation.
 */

const DEG = 180 / Math.PI;

/** One channel: a scalar joint angle of one hand, e.g. "index.MCP.flexion" or "thumb.CMC.bend". */
export interface HandChannel {
  readonly key: string;
  readonly finger: FingerName;
  readonly joint: 0 | 1 | 2;
  readonly component: "flexion" | "abduction" | "bend";
}

/**
 * Fingers: MCP flexion and abduction, PIP and DIP flexion. Thumb: the bend of
 * each joint, because its swings have no flexion axis. Bend is an unsigned
 * magnitude from the rest direction: it doesn't show the direction of a swing,
 * a change of direction at the same magnitude is invisible, and near zero
 * noise is folded upward, so its variation there is biased.
 */
export const HAND_CHANNELS: readonly HandChannel[] = FINGER_NAMES.flatMap((finger): HandChannel[] => {
  const names = JOINT_NAMES[finger];
  const channel = (joint: 0 | 1 | 2, component: HandChannel["component"]): HandChannel => ({
    key: `${finger}.${names[joint]}.${component}`,
    finger,
    joint,
    component,
  });
  if (finger === "thumb") return [channel(0, "bend"), channel(1, "bend"), channel(2, "bend")];
  return [channel(0, "flexion"), channel(0, "abduction"), channel(1, "flexion"), channel(2, "flexion")];
});

/** The angles a channel reads: a solved finger's, or a filtered finger's derived from its own rotations. */
export interface ChannelSourceFinger {
  readonly joints: readonly { readonly bend: number; readonly flexion?: number; readonly abduction?: number }[];
}

function channelValueDeg(finger: ChannelSourceFinger, channel: HandChannel): number | undefined {
  const joint = finger.joints[channel.joint]!;
  const radians = channel.component === "bend" ? joint.bend : joint[channel.component];
  return radians === undefined ? undefined : radians * DEG;
}

/** Channel key -> degrees, for every channel the fingers give a value for. One derivation for every pose measured. */
export function channelAnglesDeg(fingers: Readonly<Record<FingerName, ChannelSourceFinger>>): Record<string, number> {
  const anglesDeg: Record<string, number> = {};
  for (const channel of HAND_CHANNELS) {
    const value = channelValueDeg(fingers[channel.finger], channel);
    if (value !== undefined) anglesDeg[channel.key] = value;
  }
  return anglesDeg;
}

/** What one hand did in one frame, reduced to the values measured here. Image- and landmark-free. */
export interface HandFrame {
  readonly evaluation: "solved" | "degenerate" | "missing";
  readonly degeneracy?: HandDegeneracy["code"];
  readonly output: "solved" | "held" | "released";
  /** Fresh frames only: channel key -> degrees. */
  readonly anglesDeg?: Readonly<Record<string, number>>;
  /** Fresh frames only: finger -> hinge residual of PIP and DIP, degrees. */
  readonly hingeResidualDeg?: Readonly<Partial<Record<FingerName, readonly number[]>>>;
}

export interface CollectedFrame {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly basis: TimestampBasis;
  /** Frames the source reported missing before this one. */
  readonly missedSincePrevious: number;
  /**
   * Frames perception saw before this one that the analysed sequence lacks
   * because the recorder left them out. Only offline analysis of a recording
   * can have them; in the app it is always 0.
   */
  readonly recorderSkippedSincePrevious: number;
  readonly hands: Readonly<Record<BodySide, HandFrame>>;
}

export const HAND_SIDES: readonly BodySide[] = ["left", "right"];

/** Reads only the unfiltered evaluation and hold output: the motion-quality report describes the unfiltered pose. */
export function handFrameOf(side: Pick<HandMotionSnapshot["hands"][BodySide], "evaluation" | "output">): HandFrame {
  const { evaluation, output } = side;
  if (evaluation.status !== "solved") {
    return {
      evaluation: evaluation.status,
      ...(evaluation.status === "degenerate" ? { degeneracy: evaluation.degeneracy.code } : {}),
      output: output.status,
    };
  }
  const anglesDeg = channelAnglesDeg(evaluation.pose.fingers);
  const hingeResidualDeg: Partial<Record<FingerName, number[]>> = {};
  for (const finger of FINGER_NAMES) {
    const residuals = evaluation.pose.fingers[finger].joints
      .map((joint) => joint.hingeResidual)
      .filter((r): r is number => r !== undefined)
      .map((r) => r * DEG);
    if (residuals.length > 0) hingeResidualDeg[finger] = residuals;
  }
  return { evaluation: "solved", output: output.status, anglesDeg, hingeResidualDeg };
}

/** The bound on what one session retains (docs/ARCHITECTURE.md, "Motion-quality diagnostics"). */
export interface CollectionLimit {
  readonly maxFrames: number;
}

/**
 * About 6 minutes at 15 processed frames per second, 13.6 at 6.6. Measured
 * (container, Node 22, both hands solved every frame): about 9 MB retained at
 * the limit, and about 0.4 s to build the report from it; see the PR for #29.
 */
export const DEFAULT_COLLECTION_LIMIT: CollectionLimit = { maxFrames: 5_400 };

/** The largest limit accepted: the scale measured for #29 (about 31 MB retained, about 1.3 s to build its report). */
export const MAX_COLLECTION_FRAMES = 18_000;

/** Throws RangeError unless the limit is a whole number of frames in 1..MAX_COLLECTION_FRAMES. */
export function validateCollectionLimit(limit: CollectionLimit): void {
  if (!Number.isInteger(limit.maxFrames) || limit.maxFrames < 1 || limit.maxFrames > MAX_COLLECTION_FRAMES) {
    throw new RangeError(`maxFrames must be a whole number from 1 to ${MAX_COLLECTION_FRAMES}.`);
  }
}

/**
 * Collects one session's frames, up to its limit. Holds derived angles only
 * (no landmarks, no images), in memory, until the collector is discarded.
 */
export class HandMotionQualityCollector {
  private readonly collected: CollectedFrame[] = [];

  readonly limit: CollectionLimit;

  constructor(limit: CollectionLimit = DEFAULT_COLLECTION_LIMIT) {
    validateCollectionLimit(limit);
    this.limit = { maxFrames: limit.maxFrames };
  }

  /** False once the limit is reached: the frame is not kept. */
  add(
    snapshot: HandMotionSnapshot,
    frame: { readonly basis: TimestampBasis; readonly missedSincePrevious: number; readonly recorderSkippedSincePrevious: number },
  ): boolean {
    if (this.full) return false;
    this.collected.push({
      frameIndex: snapshot.frameIndex,
      timestampMs: snapshot.timestampMs,
      basis: frame.basis,
      missedSincePrevious: frame.missedSincePrevious,
      recorderSkippedSincePrevious: frame.recorderSkippedSincePrevious,
      hands: { left: handFrameOf(snapshot.hands.left), right: handFrameOf(snapshot.hands.right) },
    });
    return true;
  }

  get full(): boolean {
    return this.collected.length >= this.limit.maxFrames;
  }

  get frames(): readonly CollectedFrame[] {
    return this.collected;
  }
}

/**
 * One channel's samples. Fresh only when the solver produced a pose this frame;
 * a solved hand without a finite value for this channel stays fresh with that
 * value, and the channel metrics count it as an invalid value, not as tracking loss.
 */
export function channelSamples(frames: readonly CollectedFrame[], side: BodySide, key: string): ChannelSample[] {
  return frames.map((frame) => {
    const hand = frame.hands[side];
    // Both kinds are observations the analysed sequence lacks; the report counts them apart.
    const base = { timestampMs: frame.timestampMs, missedBefore: frame.missedSincePrevious + frame.recorderSkippedSincePrevious };
    if (hand.evaluation === "solved") return { ...base, state: "fresh", value: hand.anglesDeg?.[key] };
    return { ...base, state: hand.output === "held" ? "held" : "absent" };
  });
}

/**
 * A hand-level tracking gap: from the last solved frame before it to the first
 * solved frame after it. Channel jumps are taken at exactly those two frames.
 */
export interface Reacquisition {
  /** Positions in the measured frame sequence of the gap's two boundary frames: which event this is. */
  readonly lastSolvedPosition: number;
  readonly reacquiredPosition: number;
  /** Null when that frame's timestamp is invalid (see validTimestamps). */
  readonly lastSolvedMs: number | null;
  readonly reacquiredMs: number | null;
  /** Null unless both boundary timestamps are valid: no duration is made up. */
  readonly gapMs: number | null;
  /** Whether the hand was released during the gap. */
  readonly released: boolean;
  /** Largest change of any channel with a finite value at both frames; null when none has. */
  readonly maxJumpDeg: number | null;
  readonly channelsMeasured: number;
  /** Channels without a finite value at either frame: their jump is not measured. */
  readonly channelsWithoutValue: number;
}

export interface HandTrackingMeasurements {
  readonly evaluations: Readonly<Record<HandFrame["evaluation"], number>>;
  readonly outputs: Readonly<Record<HandFrame["output"], number>>;
  readonly degenerateReasons: Readonly<Record<string, number>>;
  /** Runs of held frames. */
  readonly heldRuns: number;
  /** Longest hold age in each run with valid timing, ms: from the last solved frame to a held frame, both with valid timestamps. */
  readonly heldRunMs: readonly number[];
  /** Transitions into released. */
  readonly releases: number;
  /** Solved frames that follow a held or absent frame after an earlier solved frame. Skipped source frames are not gaps. */
  readonly reacquisitions: readonly Reacquisition[];
}

/**
 * Evidence about the solver's representation and the configured anatomical
 * threshold, not verified solver error or anatomical impossibility.
 */
export interface HandFitMeasurements {
  /** Departure from the hinge representation: the sideways bend the PIP and DIP hinges discard. */
  readonly hingeResidualDeg: Readonly<Partial<Record<FingerName, readonly number[]>>>;
  /** Per joint (e.g. "index.PIP"): fresh frames with a finite flexion, and those extended beyond the configured threshold. */
  readonly extension: Readonly<Record<string, { readonly frames: number; readonly beyondThreshold: number }>>;
}

export interface HandQualityMeasurements {
  readonly tracking: HandTrackingMeasurements;
  readonly fit: HandFitMeasurements;
  readonly channels: Readonly<Record<string, ChannelMeasurements>>;
}

export interface HandQualitySettings {
  readonly channel: MotionQualitySettings;
  /** A finger joint counts as extended beyond the threshold when its flexion is below minus this, in degrees. A configured threshold, not an anatomical limit. */
  readonly extensionThresholdDeg: number;
}

export const DEFAULT_HAND_QUALITY_SETTINGS: HandQualitySettings = {
  channel: DEFAULT_MOTION_QUALITY_SETTINGS,
  extensionThresholdDeg: 10,
};

function trackingOf(
  frames: readonly CollectedFrame[],
  side: BodySide,
  valid: readonly boolean[],
): Omit<HandTrackingMeasurements, "reacquisitions"> {
  const evaluations = { solved: 0, degenerate: 0, missing: 0 };
  const outputs = { solved: 0, held: 0, released: 0 };
  const degenerateReasons: Record<string, number> = {};
  const heldRunMs: number[] = [];
  let heldRuns = 0;
  let releases = 0;
  let inHeldRun = false;
  let heldRunAge: number | null = null;
  let previousOutput: HandFrame["output"] | null = null;
  /** The last solved frame's timestamp, or null if it was invalid or there was none. */
  let lastSolvedMs: number | null = null;
  const closeHeldRun = () => {
    if (inHeldRun && heldRunAge !== null) heldRunMs.push(heldRunAge);
    inHeldRun = false;
    heldRunAge = null;
  };
  frames.forEach((frame, index) => {
    const hand = frame.hands[side];
    // State counts never depend on timing.
    evaluations[hand.evaluation]++;
    outputs[hand.output]++;
    if (hand.degeneracy) degenerateReasons[hand.degeneracy] = (degenerateReasons[hand.degeneracy] ?? 0) + 1;
    if (hand.output === "held") {
      if (!inHeldRun) heldRuns++;
      inHeldRun = true;
      if (valid[index] && lastSolvedMs !== null) heldRunAge = Math.max(heldRunAge ?? 0, frame.timestampMs - lastSolvedMs);
    } else closeHeldRun();
    if (hand.output === "released" && previousOutput !== null && previousOutput !== "released") releases++;
    if (hand.evaluation === "solved") lastSolvedMs = valid[index] ? frame.timestampMs : null;
    previousOutput = hand.output;
  });
  closeHeldRun();
  return { evaluations, outputs, degenerateReasons, heldRuns, heldRunMs, releases };
}

/** Hand-level gaps, from tracking transitions, with each channel's jump at the gap's two boundary frames. */
function reacquisitionsOf(frames: readonly CollectedFrame[], side: BodySide, valid: readonly boolean[]): Reacquisition[] {
  const result: Reacquisition[] = [];
  let lastSolved: CollectedFrame | null = null;
  let lastSolvedPosition = -1;
  let lastSolvedValid = false;
  let inGap = false;
  let released = false;
  frames.forEach((frame, index) => {
    const hand = frame.hands[side];
    if (hand.evaluation !== "solved") {
      if (lastSolved) {
        inGap = true;
        released ||= hand.output === "released";
      }
      return;
    }
    if (inGap && lastSolved) {
      const before = lastSolved.hands[side].anglesDeg ?? {};
      const after = hand.anglesDeg ?? {};
      let maxJumpDeg: number | null = null;
      let channelsMeasured = 0;
      for (const channel of HAND_CHANNELS) {
        const a = before[channel.key];
        const b = after[channel.key];
        if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
        channelsMeasured++;
        maxJumpDeg = Math.max(maxJumpDeg ?? 0, Math.abs(b - a));
      }
      const lastSolvedMs = lastSolvedValid ? lastSolved.timestampMs : null;
      const reacquiredMs = valid[index] ? frame.timestampMs : null;
      result.push({
        lastSolvedPosition,
        reacquiredPosition: index,
        lastSolvedMs,
        reacquiredMs,
        gapMs: lastSolvedMs !== null && reacquiredMs !== null ? reacquiredMs - lastSolvedMs : null,
        released,
        maxJumpDeg,
        channelsMeasured,
        channelsWithoutValue: HAND_CHANNELS.length - channelsMeasured,
      });
    }
    lastSolved = frame;
    lastSolvedPosition = index;
    lastSolvedValid = valid[index]!;
    inGap = false;
    released = false;
  });
  return result;
}

/** A hand's tracking measurements alone: counts, holds, releases and reacquisitions with their jumps. */
export function measureHandTracking(frames: readonly CollectedFrame[], side: BodySide): HandTrackingMeasurements {
  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  return { ...trackingOf(frames, side, valid), reacquisitions: reacquisitionsOf(frames, side, valid) };
}

export function measureHand(
  frames: readonly CollectedFrame[],
  side: BodySide,
  settings: HandQualitySettings = DEFAULT_HAND_QUALITY_SETTINGS,
): HandQualityMeasurements {
  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  const channels: Record<string, ChannelMeasurements> = {};
  for (const channel of HAND_CHANNELS) channels[channel.key] = measureChannel(channelSamples(frames, side, channel.key), settings.channel);

  const hingeResidualDeg: Partial<Record<FingerName, number[]>> = {};
  const extension: Record<string, { frames: number; beyondThreshold: number }> = {};
  for (const frame of frames) {
    const hand = frame.hands[side];
    if (hand.evaluation !== "solved") continue;
    for (const [finger, residuals] of Object.entries(hand.hingeResidualDeg ?? {}) as [FingerName, readonly number[]][]) {
      (hingeResidualDeg[finger] ??= []).push(...residuals);
    }
    for (const channel of HAND_CHANNELS) {
      if (channel.component !== "flexion") continue;
      const value = hand.anglesDeg?.[channel.key];
      if (value === undefined || !Number.isFinite(value)) continue;
      const joint = `${channel.finger}.${JOINT_NAMES[channel.finger][channel.joint]}`;
      const entry = (extension[joint] ??= { frames: 0, beyondThreshold: 0 });
      entry.frames++;
      if (value < -settings.extensionThresholdDeg) entry.beyondThreshold++;
    }
  }

  return {
    tracking: { ...trackingOf(frames, side, valid), reacquisitions: reacquisitionsOf(frames, side, valid) },
    fit: { hingeResidualDeg, extension },
    channels,
  };
}
