import type { HandMotionSnapshot } from "../application/handMotionStage";
import type { TimestampBasis } from "../capture/capturedFrame";
import { FINGER_NAMES, type FingerName, type HandDegeneracy } from "../motion/hand/anatomy/handAnatomy";
import { JOINT_NAMES, type SolvedFinger } from "../motion/hand/solvers/solvedHandPose";
import type { BodySide } from "../perception/observations/landmarkObservations";
import {
  DEFAULT_MOTION_QUALITY_SETTINGS,
  discontinuitiesOf,
  measureChannel,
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
 * each joint, an unsigned total rotation, because its swings have no flexion axis.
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

function channelValueDeg(finger: SolvedFinger, channel: HandChannel): number | undefined {
  const joint = finger.joints[channel.joint];
  const radians = channel.component === "bend" ? joint.bend : joint[channel.component];
  return radians === undefined ? undefined : radians * DEG;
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
  readonly hands: Readonly<Record<BodySide, HandFrame>>;
}

export const HAND_SIDES: readonly BodySide[] = ["left", "right"];

export function handFrameOf(side: HandMotionSnapshot["hands"][BodySide]): HandFrame {
  const { evaluation, output } = side;
  if (evaluation.status !== "solved") {
    return {
      evaluation: evaluation.status,
      ...(evaluation.status === "degenerate" ? { degeneracy: evaluation.degeneracy.code } : {}),
      output: output.status,
    };
  }
  const anglesDeg: Record<string, number> = {};
  for (const channel of HAND_CHANNELS) {
    const value = channelValueDeg(evaluation.pose.fingers[channel.finger], channel);
    if (value !== undefined) anglesDeg[channel.key] = value;
  }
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

/**
 * Collects one session's frames. Holds derived angles only (no landmarks, no
 * images), in memory, until the collector is discarded.
 */
export class HandMotionQualityCollector {
  private readonly collected: CollectedFrame[] = [];

  add(snapshot: HandMotionSnapshot, frame: { readonly basis: TimestampBasis; readonly missedSincePrevious: number }): void {
    this.collected.push({
      frameIndex: snapshot.frameIndex,
      timestampMs: snapshot.timestampMs,
      basis: frame.basis,
      missedSincePrevious: frame.missedSincePrevious,
      hands: { left: handFrameOf(snapshot.hands.left), right: handFrameOf(snapshot.hands.right) },
    });
  }

  get frames(): readonly CollectedFrame[] {
    return this.collected;
  }
}

/** One channel's samples. Fresh only when the solver produced the value this frame. */
export function channelSamples(frames: readonly CollectedFrame[], side: BodySide, key: string): ChannelSample[] {
  return frames.map((frame) => {
    const hand = frame.hands[side];
    if (hand.evaluation === "solved") return { timestampMs: frame.timestampMs, state: "fresh", value: hand.anglesDeg?.[key] };
    return { timestampMs: frame.timestampMs, state: hand.output === "held" ? "held" : "absent" };
  });
}

export interface HandTrackingMeasurements {
  readonly evaluations: Readonly<Record<HandFrame["evaluation"], number>>;
  readonly outputs: Readonly<Record<HandFrame["output"], number>>;
  readonly degenerateReasons: Readonly<Record<string, number>>;
  /** Longest hold age in each run of held frames, ms. */
  readonly heldRunMs: readonly number[];
  /** Transitions into released. */
  readonly releases: number;
  /** Fresh frames that follow a gap (any held or absent frame) after an earlier fresh frame. */
  readonly reacquisitions: readonly {
    readonly gapMs: number;
    /** Largest change of any channel across the gap. */
    readonly maxJumpDeg: number;
    /** Whether the hand was released during the gap. */
    readonly released: boolean;
  }[];
}

export interface HandFitMeasurements {
  readonly hingeResidualDeg: Readonly<Partial<Record<FingerName, readonly number[]>>>;
  /** Per joint (e.g. "index.PIP"): fresh frames, and those flexed below minus the threshold. */
  readonly hyperextension: Readonly<Record<string, { readonly frames: number; readonly hyperextended: number }>>;
}

export interface HandQualityMeasurements {
  readonly tracking: HandTrackingMeasurements;
  readonly fit: HandFitMeasurements;
  readonly channels: Readonly<Record<string, ChannelMeasurements>>;
}

export interface HandQualitySettings {
  readonly channel: MotionQualitySettings;
  /** A finger joint counts as hyperextended when its flexion is below minus this, in degrees. */
  readonly hyperextensionDeg: number;
}

export const DEFAULT_HAND_QUALITY_SETTINGS: HandQualitySettings = {
  channel: DEFAULT_MOTION_QUALITY_SETTINGS,
  hyperextensionDeg: 10,
};

function trackingOf(frames: readonly CollectedFrame[], side: BodySide): Omit<HandTrackingMeasurements, "reacquisitions"> {
  const evaluations = { solved: 0, degenerate: 0, missing: 0 };
  const outputs = { solved: 0, held: 0, released: 0 };
  const degenerateReasons: Record<string, number> = {};
  const heldRunMs: number[] = [];
  let releases = 0;
  let heldRun: number | null = null;
  let previousOutput: HandFrame["output"] | null = null;
  let lastSolvedMs: number | null = null;
  for (const frame of frames) {
    const hand = frame.hands[side];
    evaluations[hand.evaluation]++;
    outputs[hand.output]++;
    if (hand.degeneracy) degenerateReasons[hand.degeneracy] = (degenerateReasons[hand.degeneracy] ?? 0) + 1;
    if (hand.output === "held" && lastSolvedMs !== null) heldRun = Math.max(heldRun ?? 0, frame.timestampMs - lastSolvedMs);
    else if (heldRun !== null) {
      heldRunMs.push(heldRun);
      heldRun = null;
    }
    if (hand.output === "released" && previousOutput !== null && previousOutput !== "released") releases++;
    if (hand.evaluation === "solved") lastSolvedMs = frame.timestampMs;
    previousOutput = hand.output;
  }
  if (heldRun !== null) heldRunMs.push(heldRun);
  return { evaluations, outputs, degenerateReasons, heldRunMs, releases };
}

/** Gaps between fresh frames, with whether the hand was released during each. */
function gapsOf(frames: readonly CollectedFrame[], side: BodySide): boolean[] {
  const released: boolean[] = [];
  let seenFresh = false;
  let inGap = false;
  let releasedInGap = false;
  for (const frame of frames) {
    const hand = frame.hands[side];
    if (hand.evaluation === "solved") {
      if (inGap) released.push(releasedInGap);
      seenFresh = true;
      inGap = false;
      releasedInGap = false;
    } else if (seenFresh) {
      inGap = true;
      releasedInGap ||= hand.output === "released";
    }
  }
  return released;
}

export function measureHand(
  frames: readonly CollectedFrame[],
  side: BodySide,
  settings: HandQualitySettings = DEFAULT_HAND_QUALITY_SETTINGS,
): HandQualityMeasurements {
  const channels: Record<string, ChannelMeasurements> = {};
  const jumps: { gapMs: number; maxJumpDeg: number }[] = [];
  for (const channel of HAND_CHANNELS) {
    const samples = channelSamples(frames, side, channel.key);
    channels[channel.key] = measureChannel(samples, settings.channel);
    // Every channel of a hand shares the hand's fresh frames, so their gaps line up.
    discontinuitiesOf(samples).forEach((d, i) => {
      const gap = (jumps[i] ??= { gapMs: d.gapMs, maxJumpDeg: 0 });
      gap.maxJumpDeg = Math.max(gap.maxJumpDeg, d.jumpDeg);
    });
  }
  const releasedInGaps = gapsOf(frames, side);
  const reacquisitions = jumps.map((jump, i) => ({ ...jump, released: releasedInGaps[i] ?? false }));

  const hingeResidualDeg: Partial<Record<FingerName, number[]>> = {};
  const hyperextension: Record<string, { frames: number; hyperextended: number }> = {};
  for (const frame of frames) {
    const hand = frame.hands[side];
    if (hand.evaluation !== "solved") continue;
    for (const [finger, residuals] of Object.entries(hand.hingeResidualDeg ?? {}) as [FingerName, readonly number[]][]) {
      (hingeResidualDeg[finger] ??= []).push(...residuals);
    }
    for (const channel of HAND_CHANNELS) {
      if (channel.component !== "flexion") continue;
      const value = hand.anglesDeg?.[channel.key];
      if (value === undefined) continue;
      const joint = `${channel.finger}.${JOINT_NAMES[channel.finger][channel.joint]}`;
      const entry = (hyperextension[joint] ??= { frames: 0, hyperextended: 0 });
      entry.frames++;
      if (value < -settings.hyperextensionDeg) entry.hyperextended++;
    }
  }

  return {
    tracking: { ...trackingOf(frames, side), reacquisitions },
    fit: { hingeResidualDeg, hyperextension },
    channels,
  };
}
