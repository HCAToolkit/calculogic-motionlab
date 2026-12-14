import { DEFAULT_HOLD, HandHoldPolicy, type HandHoldOptions, type HandOutput } from "../motion/hand/tracking/handHoldPolicy";
import { evaluateHand, type HandEvaluation } from "../motion/hand/tracking/handTracking";
import type { BodySide, HandLandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";
import { oneEuroParameterSetId, type OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { HandPoseFilter, type FilteredHandOutput } from "../motion/hand/filters/hand-pose-filter.logic";

export interface HandSideSnapshot {
  /** This frame's evaluation: missing, degenerate or solved. */
  readonly evaluation: HandEvaluation;
  /** What the hold policy decided to output: solved, held or released. */
  readonly output: HandOutput;
  /** The filter's output for this hand, beside the unfiltered ones; null while filtering is off. */
  readonly filtered: FilteredHandOutput | null;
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
 * policy -> optional filter. Knows nothing about output targets; VMC output
 * reads the snapshot. The evaluation and hold output are the same whether or
 * not a filter is configured; the filter only adds its own output beside them.
 */
export class HandMotionStage {
  private latestSnapshot: HandMotionSnapshot | null = null;
  private filter: HandPoseFilter | null = null;
  private filterId: string | null = null;

  constructor(private readonly policy = new HandHoldPolicy(DEFAULT_HOLD)) {}

  /** The hold policy's settings, recorded with motion-quality reports. */
  get hold(): HandHoldOptions {
    return this.policy.options;
  }

  get latest(): HandMotionSnapshot | null {
    return this.latestSnapshot;
  }

  /** The configured filter's parameters, or null when filtering is off. */
  get filterParameters(): OneEuroRotationParameters | null {
    return this.filter?.parameters ?? null;
  }

  /**
   * Configures the optional filter (docs/ARCHITECTURE.md, "Live hand
   * filtering"). Parameters identical to the configured ones are a no-op and
   * keep the filter's state; different parameters start a fresh filter; null
   * discards it. Returns whether the configuration changed. Throws RangeError
   * for invalid parameters, changing nothing.
   */
  configureFilter(parameters: OneEuroRotationParameters | null): boolean {
    const id = parameters ? oneEuroParameterSetId(parameters) : null;
    if (id === this.filterId) return false;
    this.filter = parameters ? new HandPoseFilter(parameters) : null;
    this.filterId = id;
    return true;
  }

  process(perception: PerceptionFrame): HandMotionSnapshot {
    const observed = new Map<BodySide, HandLandmarkObservation>();
    for (const observation of perception.observations) {
      if (observation.kind === "hand") observed.set(observation.side, observation);
    }
    const hands = {} as Record<BodySide, HandSideSnapshot>;
    for (const side of SIDES) {
      const evaluation = evaluateHand(side, observed.get(side));
      const output = this.policy.update(evaluation, perception.timestampMs);
      hands[side] = { evaluation, output, filtered: this.filter ? this.filter.update(evaluation, output, perception.timestampMs) : null };
    }
    this.latestSnapshot = { frameIndex: perception.frameIndex, timestampMs: perception.timestampMs, hands };
    return this.latestSnapshot;
  }

  /**
   * A new source restarts the timeline: nothing held from the previous one may
   * carry over, filter state included. The filter's configuration is kept.
   */
  reset(): void {
    this.policy.reset();
    this.filter?.reset();
    this.latestSnapshot = null;
  }
}
