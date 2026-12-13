import type { ProviderRef } from "../../../observations/landmarkObservations";
import { HOLISTIC_PROVIDER_ID, HOLISTIC_SOURCE_FORMAT, type HolisticSourceOutput } from "./holisticSourceOutput";

/**
 * Checks a recorded Holistic payload (a raw observation record's `output`)
 * before it is interpreted offline (issue #33). It belongs beside the
 * Holistic interpretation because only Holistic knows its structure.
 *
 * Two cases are kept apart:
 * - structurally missing: an empty detection list (no hand, no face, no
 *   body). Valid; analysed as a missing observation;
 * - malformed: a field that isn't the recorded structure (not a list, a
 *   landmark set of the wrong size, a landmark without finite coordinates).
 *   Refused, so recorded data is never silently reinterpreted.
 *
 * The error names the field, never the recorded values.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Landmark fields and the size of one detection's set (the schemas normalizeHolisticOutput assigns). */
const LANDMARK_FIELDS = {
  poseLandmarks: 33,
  poseWorldLandmarks: 33,
  leftHandLandmarks: 21,
  leftHandWorldLandmarks: 21,
  rightHandLandmarks: 21,
  rightHandWorldLandmarks: 21,
  faceLandmarks: 478,
} as const satisfies Partial<Record<keyof HolisticSourceOutput, number>>;

/**
 * Whether recorded observations are Holistic's, so that Holistic's
 * interpretation applies: the provider identity and the source format must
 * both be Holistic's. The provider description itself is checked first,
 * against the ProviderRef contract (checkProviderRef). Null when compatible.
 */
export function holisticRecordingProblem(provider: ProviderRef, sourceFormat: string): string | null {
  if (sourceFormat !== HOLISTIC_SOURCE_FORMAT) return `only ${HOLISTIC_SOURCE_FORMAT} observations can be analysed; this clip's are another format.`;
  if (provider.id !== HOLISTIC_PROVIDER_ID) return `the observations are in Holistic's format but name another provider; only ${HOLISTIC_PROVIDER_ID} is interpreted as Holistic.`;
  return null;
}

export type HolisticOutputCheck = { readonly ok: true; readonly output: HolisticSourceOutput } | { readonly ok: false; readonly error: string };

function landmarkProblem(landmark: unknown): string | null {
  if (!isObj(landmark)) return "is not an object";
  if (!isFiniteNumber(landmark.x) || !isFiniteNumber(landmark.y) || !isFiniteNumber(landmark.z)) return "has no finite x, y and z";
  // JSON records a non-finite model signal as null; the normalizer keeps only finite visibility.
  if (landmark.visibility !== undefined && landmark.visibility !== null && typeof landmark.visibility !== "number") return "has a non-numeric visibility";
  if (landmark.presence !== undefined && !isFiniteNumber(landmark.presence)) return "has a presence that isn't a finite number";
  return null;
}

export function checkHolisticRecordedOutput(value: unknown): HolisticOutputCheck {
  if (!isObj(value)) return { ok: false, error: "output is not a JSON object." };
  for (const [field, size] of Object.entries(LANDMARK_FIELDS)) {
    const detections = value[field];
    if (!Array.isArray(detections)) return { ok: false, error: `output.${field} is not a list.` };
    for (let d = 0; d < detections.length; d++) {
      const set: unknown = detections[d];
      if (!Array.isArray(set) || set.length !== size) return { ok: false, error: `output.${field}[${d}] is not a set of ${size} landmarks.` };
      for (let l = 0; l < set.length; l++) {
        const problem = landmarkProblem(set[l]);
        if (problem) return { ok: false, error: `output.${field}[${d}][${l}] ${problem}.` };
      }
    }
  }
  const blendshapes = value.faceBlendshapes;
  if (!Array.isArray(blendshapes)) return { ok: false, error: "output.faceBlendshapes is not a list." };
  for (let d = 0; d < blendshapes.length; d++) {
    const classifications: unknown = blendshapes[d];
    if (!isObj(classifications) || !Array.isArray(classifications.categories)) {
      return { ok: false, error: `output.faceBlendshapes[${d}] has no list of categories.` };
    }
    if (!classifications.categories.every((c: unknown) => isObj(c) && typeof c.categoryName === "string" && isFiniteNumber(c.score))) {
      return { ok: false, error: `output.faceBlendshapes[${d}] has a category without a name and a finite score.` };
    }
  }
  return { ok: true, output: value as unknown as HolisticSourceOutput };
}
