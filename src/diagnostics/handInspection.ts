import type { HandMotionSnapshot } from "../application/handMotionStage";
import { describeDegeneracy, FINGER_NAMES, type FingerName } from "../motion/hand/anatomy/handAnatomy";
import { JOINT_NAMES } from "../motion/hand/solvers/solvedHandPose";
import type { BodySide } from "../perception/observations/landmarkObservations";

/** One hand's tracking status and joint angles, flattened for display. */
export interface HandInspection {
  readonly side: BodySide;
  /** This frame's evaluation (missing | degenerate | solved). */
  readonly evaluation: string;
  /** What is output (solved | held | released). */
  readonly output: string;
  readonly detail: string | null;
  /** Joint rows for the pose being output (fresh or held), in degrees. */
  readonly joints: readonly JointRow[];
}

export interface JointRow {
  readonly finger: FingerName;
  readonly joint: string;
  readonly bend: number;
  readonly flexion: number | null;
  readonly abduction: number | null;
  readonly hingeResidual: number | null;
}

const deg = (radians: number | undefined) => (radians === undefined ? null : (radians * 180) / Math.PI);

export function inspectHands(snapshot: HandMotionSnapshot): HandInspection[] {
  return (["left", "right"] as const).map((side) => {
    const { evaluation, output } = snapshot.hands[side];
    const detail =
      evaluation.status === "degenerate"
        ? describeDegeneracy(evaluation.degeneracy)
        : output.status === "held"
          ? `holding pose from ${output.ageMs.toFixed(0)} ms ago (${output.cause})`
          : output.status === "released"
            ? "not transmitted; the receiver decides what this hand does"
            : null;
    const pose = output.status === "released" ? null : output.pose;
    const joints: JointRow[] = pose
      ? FINGER_NAMES.flatMap((finger) =>
          pose.fingers[finger].joints.map((j, i) => ({
            finger,
            joint: JOINT_NAMES[finger][i]!,
            bend: deg(j.bend)!,
            flexion: deg(j.flexion),
            abduction: deg(j.abduction),
            hingeResidual: deg(j.hingeResidual),
          })),
        )
      : [];
    return { side, evaluation: evaluation.status, output: output.status, detail, joints };
  });
}
