/**
 * Draft observation contracts for optical landmark perception.
 *
 * DRAFT: these are refined by their first real consumers (the landmark viewer
 * now, the finger solver next). Expect changes.
 *
 * Boundaries these types encode:
 * - A landmark observation is what a perception model *saw*. It carries no
 *   authority over the avatar. Solved and retargeted poses are separate,
 *   later representations owned by motion reconstruction.
 * - Model-reported signals (visibility, presence) are kept exactly as the
 *   model gave them, and only where the model actually reports them.
 *   Measurements this app calculates live in perception/landmarkMeasurements.ts and are
 *   never mixed into these fields.
 * - The original model output is kept alongside the normalized observations
 *   (see PerceptionFrame.source) so normalization never discards information.
 */

import type { LandmarkSchemaId } from "./landmarkSchemas";

export type LandmarkObservationKind = "body" | "hand" | "face";

/** The person's anatomical side, as assigned by the provider. */
export type BodySide = "left" | "right";

export type FrameOfReference =
  /** x, y in [0, 1] of the source image (values outside mean off-image). z is model-specific relative depth. */
  | { readonly space: "image-normalized" }
  /** Metric 3D coordinates with a provider-described origin. */
  | { readonly space: "world-metric"; readonly origin: string };

/** Signals exactly as the model reported them. Absent means "not reported", never "zero". */
export interface ModelReportedSignals {
  readonly visibility?: number;
  readonly presence?: number;
}

export interface LandmarkPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly model: ModelReportedSignals;
}

export interface LandmarkSet {
  readonly schema: LandmarkSchemaId;
  readonly reference: FrameOfReference;
  readonly points: readonly LandmarkPoint[];
}

export interface ProviderRef {
  /** Stable provider id, e.g. "mediapipe.holistic". */
  readonly id: string;
  /** Human-readable model description, for diagnostics and recordings. */
  readonly model: string;
  /** Exactly which runtime, model asset and settings produced the output. Present once the provider has loaded. */
  readonly provenance?: ProviderProvenance;
}

/**
 * Enough to tell whether two recordings or benchmark runs used the same model.
 * Identical frames through a different model asset are not comparable.
 */
export interface ProviderProvenance {
  readonly runtime: { readonly name: string; readonly version: string };
  readonly modelAsset: {
    readonly url: string;
    readonly sha256: string;
    readonly byteLength: number;
    /** "verified": the pinned standard model, hash checked. "custom-unverified": an explicitly chosen experimental model. */
    readonly verification: "verified" | "custom-unverified";
    /** The expected hash, for a pinned model. */
    readonly expectedSha256?: string;
  };
  readonly configuration: Readonly<Record<string, string | number | boolean>>;
}

interface LandmarkObservationBase {
  readonly kind: LandmarkObservationKind;
  readonly provider: ProviderRef;
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly image: LandmarkSet;
  readonly world?: LandmarkSet;
}

export interface BodyLandmarkObservation extends LandmarkObservationBase {
  readonly kind: "body";
}

export interface HandLandmarkObservation extends LandmarkObservationBase {
  readonly kind: "hand";
  readonly side: BodySide;
  /** How the side was decided. Holistic assigns it structurally from the body pose. */
  readonly sideAssignment: "provider-structural" | "provider-classified";
  /** Model-reported handedness confidence, when the provider reports one. */
  readonly sideConfidence?: number;
}

export interface FaceBlendshape {
  readonly name: string;
  readonly score: number;
}

export interface FaceLandmarkObservation extends LandmarkObservationBase {
  readonly kind: "face";
  readonly blendshapes?: readonly FaceBlendshape[];
}

export type LandmarkObservation =
  | BodyLandmarkObservation
  | HandLandmarkObservation
  | FaceLandmarkObservation;

/** One provider's complete result for one frame. */
export interface PerceptionFrame<TSourceOutput = unknown> {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly provider: ProviderRef;
  readonly inferenceMs: number;
  /** Normalized observations, in the app's own vocabulary. */
  readonly observations: readonly LandmarkObservation[];
  /** The original model output, unmodified apart from dropping non-serializable parts. */
  readonly source: {
    readonly format: string;
    readonly output: TSourceOutput;
  };
}

/** Stable key for "the same observed thing across frames", e.g. "hand:left". */
export function observationKey(observation: LandmarkObservation): string {
  return observation.kind === "hand" ? `hand:${observation.side}` : observation.kind;
}
