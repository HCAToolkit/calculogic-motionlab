import type { BodySide } from "../../../perception/observations/landmarkObservations";
import type { SolvedHandPose } from "../solvers/solvedHandPose";
import type { HandEvaluation } from "./handTracking";

/** What the output stage should do with one hand this frame. */
export type HandOutput =
  | { readonly status: "solved"; readonly pose: SolvedHandPose }
  | {
      readonly status: "held";
      readonly pose: SolvedHandPose;
      /** Why there is no fresh pose. */
      readonly cause: "missing" | "degenerate";
      /** Time since the held pose was solved, in the evaluation's timestamp basis. */
      readonly ageMs: number;
    }
  /**
   * MotionLab stops transmitting this hand. That is all it means: what the
   * receiver then does with the hand (keep the last pose, fall back to another
   * tracking source, reset) is the receiver's behavior, not guaranteed here.
   */
  | { readonly status: "released"; readonly cause: "missing" | "degenerate" };

export interface HandHoldOptions {
  /** How long the last solved pose stays in effect after tracking drops. */
  readonly holdMs: number;
}

export const DEFAULT_HOLD: HandHoldOptions = { holdMs: 400 };

/**
 * Hold/release policy, per hand side. A brief tracking dropout keeps the
 * last solved pose (fingers don't snap open on one lost frame); a longer one
 * releases the hand: MotionLab stops sending it.
 *
 * Observation-relative: purely timestamp-driven and evaluated per frame, so
 * replay produces the same decisions. It cannot notice frames that never
 * arrive; source freshness (a stopped camera) belongs to the live output
 * lifecycle in PerceptionApp, which resets this stage when the source ends.
 * No smoothing: a fresh solve replaces the held pose immediately.
 */
export class HandHoldPolicy {
  private readonly lastSolved = new Map<BodySide, SolvedHandPose>();

  constructor(private readonly options: HandHoldOptions = DEFAULT_HOLD) {}

  update(evaluation: HandEvaluation, timestampMs: number): HandOutput {
    if (evaluation.status === "solved") {
      this.lastSolved.set(evaluation.side, evaluation.pose);
      return { status: "solved", pose: evaluation.pose };
    }
    const cause = evaluation.status;
    const last = this.lastSolved.get(evaluation.side);
    if (!last) return { status: "released", cause };
    const ageMs = timestampMs - last.timestampMs;
    if (ageMs >= 0 && ageMs <= this.options.holdMs) return { status: "held", pose: last, cause, ageMs };
    this.lastSolved.delete(evaluation.side);
    return { status: "released", cause };
  }

  /** Forget held poses, e.g. when the source changes and timestamps restart. */
  reset(): void {
    this.lastSolved.clear();
  }
}
