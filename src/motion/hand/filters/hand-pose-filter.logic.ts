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
 * - A held hand outputs the last filtered pose, without feeding it to the
 *   filter; a released hand outputs nothing and forgets it. Filter state and
 *   the retained output are separate: a reset keeps the output a hold needs.
 * - Missed source frames are not resets: they lengthen the elapsed time.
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

  readonly parameters: OneEuroRotationParameters;

  constructor(parameters: OneEuroRotationParameters) {
    validateOneEuroParameters(parameters);
    this.parameters = { ...parameters };
  }

  update(evaluation: HandEvaluation, output: HandOutput, timestampMs: number): FilteredHandOutput {
    const side = evaluation.side;
    if (evaluation.status !== "solved") {
      this.state.delete(side);
      if (output.status === "held") return { status: "held", pose: this.lastOutput.get(side) ?? null };
      this.lastOutput.delete(side);
      return { status: "released" };
    }
    const pose = this.filter(evaluation.pose, timestampMs);
    this.lastOutput.set(side, pose);
    return { status: "solved", pose };
  }

  /** A new source or clip: nothing carries over. */
  reset(): void {
    this.state.clear();
    this.lastOutput.clear();
  }

  private filter(pose: SolvedHandPose, timestampMs: number): FilteredHandPose {
    const previous = this.state.get(pose.side);
    const next = {} as HandState;
    const fingers = {} as Record<FingerName, FilteredFinger>;
    let passedThrough = false;
    for (const finger of FINGER_NAMES) {
      const rest = restDirectionOf(finger, pose.assumptions);
      const states = [] as unknown as [JointFilterState, JointFilterState, JointFilterState];
      const joints = [] as unknown as [FilteredJoint, FilteredJoint, FilteredJoint];
      for (const joint of JOINTS) {
        const model = jointModelOf(finger, joint);
        const step = stepJointFilter(previous?.[finger][joint] ?? null, pose.fingers[finger].joints[joint].rotation, timestampMs, this.parameters, model, rest);
        passedThrough ||= step.passedThrough;
        states[joint] = step.state;
        joints[joint] = { model, rotation: step.output.rotation, ...jointAnglesOf(finger, joint, step.output.rotation), constraintDiscarded: step.output.discarded };
      }
      next[finger] = states;
      fingers[finger] =
        finger === "thumb" ? { finger, joints } : { finger, joints, curl: joints.reduce((sum, j) => sum + (j.flexion ?? 0), 0) };
    }
    this.state.set(pose.side, next);
    return { side: pose.side, frameIndex: pose.frameIndex, timestampMs, fingers, assumptions: pose.assumptions, passedThrough };
  }
}
