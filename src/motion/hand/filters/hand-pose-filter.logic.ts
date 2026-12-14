import type { BodySide } from "../../../perception/observations/landmarkObservations";
import { FINGER_NAMES, type FingerName } from "../anatomy/handAnatomy";
import type { JointIndex, SolvedHandPose } from "../solvers/solvedHandPose";
import type { HandOutput } from "../tracking/handHoldPolicy";
import type { HandEvaluation } from "../tracking/handTracking";
import {
  validateOneEuroParameters,
  type FilteredFinger,
  type FilteredHandPose,
  type FilteredJoint,
  type OneEuroRotationParameters,
} from "./filtered-hand-pose.contracts";
import { jointAnglesOf, jointModelOf, restDirectionOf } from "./joint-model.logic";
import { stepJointFilter, type JointFilterState } from "./one-euro-rotation.logic";

/**
 * Temporal filtering of solved hand poses, per hand and per joint (issue #49;
 * docs/ARCHITECTURE.md, "Offline rotation filtering (One Euro)").
 *
 * Reads the evaluation and the hold policy's decision; changes neither.
 * - A hand that isn't freshly solved resets its filter state. The first fresh
 *   pose after a reset passes through unfiltered.
 * - Timestamps follow the diagnostics' rule (validTimestamps): valid when
 *   finite and later than the last valid one. A fresh pose at an invalid
 *   timestamp passes through and resets the filter state, and its timestamp
 *   never becomes the history later steps measure from. update() must be
 *   called for every frame of each hand, solved or not, so that each hand's
 *   timeline is the frames' timeline.
 * - A held hand outputs the last filtered pose, without feeding it to the
 *   filter; a released hand outputs nothing and forgets it. Filter state and
 *   the retained output are separate: a reset keeps the output a hold needs.
 * - Missed source frames are not resets: they lengthen the elapsed time.
 * - Passthrough is marked where it happens: the pose's flag for a whole pose
 *   (no state to filter from), each joint's flag for that joint, which also
 *   covers a joint that restarts alone because its step wasn't finite.
 */

export type FilteredHandOutput =
  | { readonly status: "solved"; readonly pose: FilteredHandPose }
  | { readonly status: "held"; readonly pose: FilteredHandPose | null }
  | { readonly status: "released" };

type HandState = Record<FingerName, [JointFilterState, JointFilterState, JointFilterState]>;

const JOINTS: readonly JointIndex[] = [0, 1, 2];

export class HandPoseFilter {
  private readonly state = new Map<BodySide, HandState>();
  private readonly lastOutput = new Map<BodySide, FilteredHandPose>();
  /** Per hand: the last valid timestamp. Timeline position, kept apart from filter state and retained output. */
  private readonly lastValidMs = new Map<BodySide, number>();

  readonly parameters: OneEuroRotationParameters;

  constructor(parameters: OneEuroRotationParameters) {
    validateOneEuroParameters(parameters);
    this.parameters = { ...parameters };
  }

  update(evaluation: HandEvaluation, output: HandOutput, timestampMs: number): FilteredHandOutput {
    const side = evaluation.side;
    const last = this.lastValidMs.get(side);
    const timestampValid = Number.isFinite(timestampMs) && (last === undefined || timestampMs > last);
    if (timestampValid) this.lastValidMs.set(side, timestampMs);
    if (evaluation.status !== "solved") {
      this.state.delete(side);
      if (output.status === "held") return { status: "held", pose: this.lastOutput.get(side) ?? null };
      this.lastOutput.delete(side);
      return { status: "released" };
    }
    // An invalid timestamp resets the state and passes the pose through, keeping no state from it.
    if (!timestampValid) this.state.delete(side);
    const pose = this.filter(evaluation.pose, timestampMs, timestampValid);
    this.lastOutput.set(side, pose);
    return { status: "solved", pose };
  }

  /** A new source or clip: nothing carries over, the timeline included. */
  reset(): void {
    this.state.clear();
    this.lastOutput.clear();
    this.lastValidMs.clear();
  }

  private filter(pose: SolvedHandPose, timestampMs: number, timestampValid: boolean): FilteredHandPose {
    const previous = this.state.get(pose.side);
    const next = {} as HandState;
    const fingers = {} as Record<FingerName, FilteredFinger>;
    // Whole-pose passthrough: no state to filter from (a reset, or an invalid timestamp, which resets).
    const passedThrough = previous === undefined;
    for (const finger of FINGER_NAMES) {
      const rest = restDirectionOf(finger, pose.assumptions);
      const states = [] as unknown as [JointFilterState, JointFilterState, JointFilterState];
      const joints = [] as unknown as [FilteredJoint, FilteredJoint, FilteredJoint];
      for (const joint of JOINTS) {
        const model = jointModelOf(finger, joint);
        const step = stepJointFilter(previous?.[finger][joint] ?? null, pose.fingers[finger].joints[joint].rotation, timestampMs, this.parameters, model, rest);
        states[joint] = step.state;
        joints[joint] = { model, rotation: step.output.rotation, ...jointAnglesOf(finger, joint, step.output.rotation), constraintDiscarded: step.output.discarded, passedThrough: step.passedThrough };
      }
      next[finger] = states;
      fingers[finger] =
        finger === "thumb" ? { finger, joints } : { finger, joints, curl: joints.reduce((sum, j) => sum + (j.flexion ?? 0), 0) };
    }
    if (timestampValid) this.state.set(pose.side, next);
    return { side: pose.side, frameIndex: pose.frameIndex, timestampMs, timestampValid, fingers, assumptions: pose.assumptions, passedThrough };
  }
}
