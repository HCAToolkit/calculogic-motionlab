import { angularDistance, normalizeQuat, slerp, type Quat } from "../../math/quaternion.logic";
import type { HandAnatomicalVec3 } from "../anatomy/handAnatomy";
import type { JointModel } from "../solvers/solvedHandPose";
import type { OneEuroRotationParameters } from "./filtered-hand-pose.contracts";
import { constrainToJointModel, type ConstrainedRotation } from "./joint-model.logic";

/**
 * One joint's step of MotionLab's rotation adaptation of the One Euro filter
 * (issue #49; docs/ARCHITECTURE.md, "Offline rotation filtering (One Euro)").
 * Pure: the state goes in and comes out; nothing else is remembered.
 *
 * Differences from the scalar algorithm (Casiez et al., CHI 2012), as adopted:
 * speed is the shortest-arc angle between consecutive raw rotations over the
 * elapsed time (a magnitude, in °/s); the low-pass step is a slerp from the
 * previous constrained output toward the raw rotation; and the result is
 * projected onto the joint model, which is also the state the next step starts from.
 */

export interface JointFilterState {
  /** The previous raw (unfiltered) rotation, for the speed. */
  readonly raw: Quat;
  /** The previous constrained output: where the next step starts. */
  readonly output: Quat;
  /** Smoothed rotational speed, °/s. */
  readonly speedDegPerS: number;
  readonly timestampMs: number;
}

export interface JointFilterStep {
  readonly state: JointFilterState;
  readonly output: ConstrainedRotation;
  /** True when the step started a new state (no state, or an invalid interval): the raw rotation passed through. */
  readonly passedThrough: boolean;
}

const DEG = 180 / Math.PI;

/** α = r / (1 + r), r = 2π f_c Δt: the first-order low-pass coefficient, as upstream. Below 1 for every finite cutoff. */
export function smoothingFactor(cutoffHz: number, dtSeconds: number): number {
  const r = 2 * Math.PI * cutoffHz * dtSeconds;
  return r / (1 + r);
}

/**
 * One step. `previous` is null after a reset. A step whose elapsed time isn't
 * a finite positive number, or whose speed, cutoff or coefficient isn't
 * finite (an interval too small for the arithmetic), also starts a new state.
 *
 * Starting a new state passes the raw rotation through unchanged, only
 * normalized: it is the solver's own rotation, already built by the joint's
 * model, and isn't projected again (a projection near a 180° swing could
 * choose a different rotation). Nothing is discarded, and the state starts from it.
 */
export function stepJointFilter(
  previous: JointFilterState | null,
  raw: Quat,
  timestampMs: number,
  parameters: OneEuroRotationParameters,
  model: JointModel,
  rest: HandAnatomicalVec3,
): JointFilterStep {
  const rawUnit = normalizeQuat(raw);
  const passThrough = (): JointFilterStep => ({
    state: { raw: rawUnit, output: rawUnit, speedDegPerS: 0, timestampMs },
    output: { rotation: rawUnit, discarded: 0 },
    passedThrough: true,
  });
  if (!previous || !Number.isFinite(timestampMs)) return passThrough();
  const dtSeconds = (timestampMs - previous.timestampMs) / 1000;
  if (!(dtSeconds > 0) || !Number.isFinite(dtSeconds)) return passThrough();
  const speed = (angularDistance(previous.raw, rawUnit) * DEG) / dtSeconds;
  const speedDegPerS = previous.speedDegPerS + smoothingFactor(parameters.derivativeCutoffHz, dtSeconds) * (speed - previous.speedDegPerS);
  const cutoffHz = parameters.minCutoffHz + parameters.beta * speedDegPerS;
  const alpha = smoothingFactor(cutoffHz, dtSeconds);
  if (![speed, speedDegPerS, cutoffHz, alpha].every(Number.isFinite)) return passThrough();
  const output = constrainToJointModel(model, slerp(previous.output, rawUnit, alpha), rest);
  return { state: { raw: rawUnit, output: output.rotation, speedDegPerS, timestampMs }, output, passedThrough: false };
}
