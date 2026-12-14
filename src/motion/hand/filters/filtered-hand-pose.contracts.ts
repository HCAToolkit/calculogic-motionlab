import type { BodySide } from "../../../perception/observations/landmarkObservations";
import type { Quat } from "../../math/quaternion.logic";
import type { FingerName } from "../anatomy/handAnatomy";
import type { JointModel, SolverAssumptions } from "../solvers/solvedHandPose";

/**
 * The filtered hand pose and the filter's parameters (issue #49;
 * docs/ARCHITECTURE.md, "Offline rotation filtering (One Euro)").
 *
 * A filtered pose is a separate representation beside the unfiltered
 * SolvedHandPose, never in its place. Its angles are derived from its own
 * filtered rotations. It carries no hinge residual: fit to the observation is
 * evidence about the unfiltered solution, and filtering doesn't measure it again.
 */

export interface FilteredJoint {
  readonly model: JointModel;
  /** Filtered, constrained to the joint model; parent-relative, hand anatomical space. Unit quaternion. */
  readonly rotation: Quat;
  /** Derived from `rotation`, radians. */
  readonly bend: number;
  /** Fingers only, derived from `rotation`, radians. */
  readonly flexion?: number;
  /** Fingers' joint 0 only, derived from `rotation`, radians. */
  readonly abduction?: number;
  /** Rotation the joint-model projection removed from the interpolated rotation, radians. */
  readonly constraintDiscarded: number;
  /**
   * True when this joint's rotation is the solver's own, only normalized: the
   * whole pose passed through, or this joint's step wasn't finite and the
   * joint alone started over (an individual restart; the other joints may be filtered).
   */
  readonly passedThrough: boolean;
}

export interface FilteredFinger {
  readonly finger: FingerName;
  readonly joints: readonly [FilteredJoint, FilteredJoint, FilteredJoint];
  /** Fingers only: sum of the derived joint flexions, radians. */
  readonly curl?: number;
}

export interface FilteredHandPose {
  readonly side: BodySide;
  readonly frameIndex: number;
  readonly timestampMs: number;
  /**
   * False when the timestamp isn't finite or isn't after the hand's last
   * valid one (the diagnostics' rule): the pose passed through, and the
   * filter starts over from the next valid timestamp.
   */
  readonly timestampValid: boolean;
  readonly fingers: Readonly<Record<FingerName, FilteredFinger>>;
  /** The unfiltered pose's assumptions, which the joint models follow. */
  readonly assumptions: SolverAssumptions;
  /**
   * True when the whole pose passed through unfiltered: the first fresh pose
   * after a reset, or a pose at an invalid timestamp. Every joint's
   * passedThrough is then true. A single joint that restarts because its
   * step wasn't finite doesn't make the pose a passthrough: see FilteredJoint.passedThrough.
   */
  readonly passedThrough: boolean;
}

/** MotionLab's rotation adaptation of the One Euro filter, version 1 (documented in docs/ARCHITECTURE.md). */
export const ONE_EURO_ROTATION_ALGORITHM = "motionlab.one-euro-rotation/v1";

/** Casiez, Roussel and Vogel, CHI 2012: the scalar algorithm this adapts. */
export const ONE_EURO_REFERENCE = "Casiez, Roussel, Vogel: 1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems (CHI 2012)";

export interface OneEuroRotationParameters {
  /** Cutoff at zero speed, Hz. 0 < x ≤ 100. */
  readonly minCutoffHz: number;
  /** Cutoff increase per °/s of smoothed rotational speed, Hz per °/s. 0 ≤ x ≤ 10. */
  readonly beta: number;
  /** Cutoff of the speed smoothing, Hz. 0 < x ≤ 100. */
  readonly derivativeCutoffHz: number;
}

export const MAX_CUTOFF_HZ = 100;
export const MAX_BETA = 10;

/** Throws RangeError for parameters outside the documented ranges. */
export function validateOneEuroParameters(p: OneEuroRotationParameters): void {
  const inRange = (v: number, min: number, max: number, minInclusive: boolean) =>
    Number.isFinite(v) && (minInclusive ? v >= min : v > min) && v <= max;
  if (!inRange(p.minCutoffHz, 0, MAX_CUTOFF_HZ, false)) throw new RangeError(`minCutoffHz must be greater than 0 and at most ${MAX_CUTOFF_HZ}.`);
  if (!inRange(p.beta, 0, MAX_BETA, true)) throw new RangeError(`beta must be from 0 to ${MAX_BETA}.`);
  if (!inRange(p.derivativeCutoffHz, 0, MAX_CUTOFF_HZ, false)) {
    throw new RangeError(`derivativeCutoffHz must be greater than 0 and at most ${MAX_CUTOFF_HZ}.`);
  }
}

/**
 * The parameter set's deterministic identity, safe in a file name: equal
 * parameters give equal identities, different ones different identities
 * (numbers are written in JavaScript's shortest round-trip form).
 */
export function oneEuroParameterSetId(p: OneEuroRotationParameters): string {
  validateOneEuroParameters(p);
  return `one-euro-mc${p.minCutoffHz}-b${p.beta}-dc${p.derivativeCutoffHz}`;
}

/**
 * The exploratory grid adopted in #49: 4 × 5 sets. Starting points for
 * comparison, not defaults and not tuned values.
 */
export const EXPLORATORY_ONE_EURO_GRID: readonly OneEuroRotationParameters[] = [0.5, 1, 2, 4].flatMap((minCutoffHz) =>
  [0, 0.005, 0.02, 0.05, 0.1].map((beta) => ({ minCutoffHz, beta, derivativeCutoffHz: 1 })),
);
