import type { BodySide, FrameOfReference } from "../../../perception/observations/landmarkObservations";
import type { Vec3 } from "../../math/vector3.logic";

/**
 * HandAnatomy: the anatomical structure reconstructed from one hand
 * observation. It is avatar-free and output-free: gesture recognition,
 * diagnostics and the pose solver all read it, and none of them needs to know
 * about Unity, VMC or any target skeleton.
 *
 * Representation chain (each owned by a different module):
 *   HandLandmarkObservation (perception)  what the model saw
 *   HandAnatomy (motion/hand/anatomy)      palm frame + finger chain directions
 *   SolvedHandPose (motion/hand/solvers)   parent-relative joint rotations
 *   RetargetedBone[] (motion/retargeting)  rotations in a target skeleton's convention
 *   VMC messages (integrations/vmc)        wire format
 */

export type FingerName = "thumb" | "index" | "middle" | "ring" | "little";

export const FINGER_NAMES: readonly FingerName[] = ["thumb", "index", "middle", "ring", "little"];

/**
 * Directions in hand anatomical space. Components:
 *   x = distal  (wrist toward the middle finger's base)
 *   y = radial  (toward the thumb side of the palm)
 *   z = palmar  (out of the palm)
 * The same component meaning holds for both hands, so a left and a right hand
 * in mirrored poses have identical anatomical coordinates. (In observation
 * space the basis is right-handed for one side and left-handed for the other;
 * all math here is component-wise, so that is harmless.)
 */
export type HandAnatomicalVec3 = Vec3;

export const DISTAL: HandAnatomicalVec3 = { x: 1, y: 0, z: 0 };
export const RADIAL: HandAnatomicalVec3 = { x: 0, y: 1, z: 0 };
export const PALMAR: HandAnatomicalVec3 = { x: 0, y: 0, z: 1 };

/** The palm reference frame, as unit vectors in the observation's world space. */
export interface PalmFrame {
  readonly origin: Vec3;
  readonly distal: Vec3;
  readonly radial: Vec3;
  readonly palmar: Vec3;
  /** Wrist to middle-finger base, in the observation's units. Used only for relative thresholds. */
  readonly palmLength: number;
}

export interface FingerChain {
  readonly finger: FingerName;
  /** Landmark indices of the chain's four points (base joint to tip), for provenance and diagnostics. */
  readonly landmarks: readonly [number, number, number, number];
  /** Unit direction of each of the three segments, base to tip, in hand anatomical space. */
  readonly segments: readonly [HandAnatomicalVec3, HandAnatomicalVec3, HandAnatomicalVec3];
}

export interface HandAnatomy {
  readonly side: BodySide;
  readonly frameIndex: number;
  readonly timestampMs: number;
  /** Which landmark set was used, with its frame of reference. */
  readonly basis: { readonly landmarks: "world"; readonly reference: FrameOfReference };
  readonly palm: PalmFrame;
  readonly fingers: Readonly<Record<FingerName, FingerChain>>;
}

export type HandDegeneracy =
  | { readonly code: "no-world-landmarks" }
  | { readonly code: "unexpected-schema"; readonly schema: string; readonly pointCount: number }
  | { readonly code: "non-finite-landmark"; readonly landmark: number }
  | { readonly code: "palm-collapsed" }
  | { readonly code: "palm-collinear" }
  | { readonly code: "segment-collapsed"; readonly finger: FingerName; readonly segment: number };

export type HandAnatomyResult =
  | { readonly status: "reconstructed"; readonly anatomy: HandAnatomy }
  | { readonly status: "degenerate"; readonly degeneracy: HandDegeneracy };

export function describeDegeneracy(d: HandDegeneracy): string {
  switch (d.code) {
    case "no-world-landmarks":
      return "no 3D (world) landmarks";
    case "unexpected-schema":
      return `unexpected landmark schema ${d.schema} (${d.pointCount} points)`;
    case "non-finite-landmark":
      return `landmark ${d.landmark} is not a finite number`;
    case "palm-collapsed":
      return "wrist and middle-finger base coincide";
    case "palm-collinear":
      return "palm has no width (index and little-finger bases in line with the wrist)";
    case "segment-collapsed":
      return `${d.finger} segment ${d.segment} has no length`;
  }
}
