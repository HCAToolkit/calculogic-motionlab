import { DEFAULT_HOLD, HandHoldPolicy, type HandHoldOptions, type HandOutput } from "../motion/hand/tracking/handHoldPolicy";
import { evaluateHand, type HandEvaluation } from "../motion/hand/tracking/handTracking";
import type { BodySide, HandLandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";

export interface HandSideSnapshot {
  /** This frame's evaluation: missing, degenerate or solved. */
  readonly evaluation: HandEvaluation;
  /** What the hold policy decided to output: solved, held or released. */
  readonly output: HandOutput;
}

/** Image-free, safe to retain. */
export interface HandMotionSnapshot {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly hands: Readonly<Record<BodySide, HandSideSnapshot>>;
}

const SIDES: readonly BodySide[] = ["left", "right"];

/**
 * Per-frame hand motion: perception frame -> evaluation per side -> hold
 * policy. Knows nothing about output targets; VMC output reads the snapshot.
 */
export class HandMotionStage {
  private latestSnapshot: HandMotionSnapshot | null = null;

  constructor(private readonly policy = new HandHoldPolicy(DEFAULT_HOLD)) {}

  /** The hold policy's settings, recorded with motion-quality reports. */
  get hold(): HandHoldOptions {
    return this.policy.options;
  }

  get latest(): HandMotionSnapshot | null {
    return this.latestSnapshot;
  }

  process(perception: PerceptionFrame): HandMotionSnapshot {
    const observed = new Map<BodySide, HandLandmarkObservation>();
    for (const observation of perception.observations) {
      if (observation.kind === "hand") observed.set(observation.side, observation);
    }
    const hands = {} as Record<BodySide, HandSideSnapshot>;
    for (const side of SIDES) {
      const evaluation = evaluateHand(side, observed.get(side));
      hands[side] = { evaluation, output: this.policy.update(evaluation, perception.timestampMs) };
    }
    this.latestSnapshot = { frameIndex: perception.frameIndex, timestampMs: perception.timestampMs, hands };
    return this.latestSnapshot;
  }

  /** A new source restarts the timeline: nothing held from the previous one may carry over. */
  reset(): void {
    this.policy.reset();
    this.latestSnapshot = null;
  }
}
