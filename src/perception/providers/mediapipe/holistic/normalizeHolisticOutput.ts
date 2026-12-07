import type { Landmark, NormalizedLandmark } from "@mediapipe/tasks-vision";
import type {
  BodySide,
  FrameOfReference,
  LandmarkObservation,
  LandmarkPoint,
  LandmarkSet,
  ModelReportedSignals,
  ProviderRef,
} from "../../../observations/landmarkObservations";
import type { LandmarkSchemaId } from "../../../observations/landmarkSchemas";
import type { HolisticSourceOutput } from "./holisticSourceOutput";

/**
 * Which model signals Holistic actually reports per landmark group.
 * The landmark objects always carry a `visibility` field, but for hands and
 * face it is not a meaningful model output, so it is not copied across.
 * Verify against real data in the inspector, which also shows the raw values.
 */
const REPORTED_SIGNALS = {
  pose: { visibility: true, presence: true },
  hand: { visibility: false, presence: false },
  face: { visibility: false, presence: false },
} as const;

type SignalPolicy = (typeof REPORTED_SIGNALS)[keyof typeof REPORTED_SIGNALS];

const IMAGE: FrameOfReference = { space: "image-normalized" };
const BODY_WORLD: FrameOfReference = { space: "world-metric", origin: "hips-midpoint" };
const HAND_WORLD: FrameOfReference = { space: "world-metric", origin: "provider-defined (holistic hand world)" };

function toPoint(landmark: NormalizedLandmark | Landmark, policy: SignalPolicy): LandmarkPoint {
  const model: { visibility?: number; presence?: number } = {};
  if (policy.visibility && Number.isFinite(landmark.visibility)) model.visibility = landmark.visibility;
  if (policy.presence && landmark.presence !== undefined) model.presence = landmark.presence;
  return { x: landmark.x, y: landmark.y, z: landmark.z, model: model as ModelReportedSignals };
}

function toSet(
  landmarks: readonly (NormalizedLandmark | Landmark)[] | undefined,
  schema: LandmarkSchemaId,
  reference: FrameOfReference,
  policy: SignalPolicy,
): LandmarkSet | undefined {
  if (!landmarks || landmarks.length === 0) return undefined;
  return { schema, reference, points: landmarks.map((l) => toPoint(l, policy)) };
}

export function normalizeHolisticOutput(
  output: HolisticSourceOutput,
  provider: ProviderRef,
  frameIndex: number,
  timestampMs: number,
): LandmarkObservation[] {
  const observations: LandmarkObservation[] = [];
  const base = { provider, frameIndex, timestampMs };

  const bodyImage = toSet(output.poseLandmarks[0], "mediapipe.pose-33", IMAGE, REPORTED_SIGNALS.pose);
  if (bodyImage) {
    observations.push({
      ...base,
      kind: "body",
      image: bodyImage,
      world: toSet(output.poseWorldLandmarks[0], "mediapipe.pose-33", BODY_WORLD, REPORTED_SIGNALS.pose),
    });
  }

  const hands: [BodySide, NormalizedLandmark[] | undefined, Landmark[] | undefined][] = [
    ["left", output.leftHandLandmarks[0], output.leftHandWorldLandmarks[0]],
    ["right", output.rightHandLandmarks[0], output.rightHandWorldLandmarks[0]],
  ];
  for (const [side, image, world] of hands) {
    const handImage = toSet(image, "mediapipe.hand-21", IMAGE, REPORTED_SIGNALS.hand);
    if (!handImage) continue;
    observations.push({
      ...base,
      kind: "hand",
      side,
      sideAssignment: "provider-structural",
      image: handImage,
      world: toSet(world, "mediapipe.hand-21", HAND_WORLD, REPORTED_SIGNALS.hand),
    });
  }

  const faceImage = toSet(output.faceLandmarks[0], "mediapipe.face-478", IMAGE, REPORTED_SIGNALS.face);
  if (faceImage) {
    const categories = output.faceBlendshapes[0]?.categories ?? [];
    observations.push({
      ...base,
      kind: "face",
      image: faceImage,
      blendshapes: categories.length
        ? categories.map((c) => ({ name: c.categoryName, score: c.score }))
        : undefined,
    });
  }

  return observations;
}
