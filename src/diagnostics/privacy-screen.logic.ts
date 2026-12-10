import type { LandmarkObservation, LandmarkPoint } from "../perception/observations/landmarkObservations";
import { LANDMARK_SCHEMAS } from "../perception/observations/landmarkSchemas";

/**
 * Decides how much of the camera image the landmark viewer may show, so the
 * face can stay hidden on a streamed or shared screen (docs/ARCHITECTURE.md,
 * "Viewer privacy screen"). Display only: it never changes frames,
 * recordings or observations.
 *
 * Stateless and per frame: a cover is placed only from the displayed frame's
 * own observations, and only when their geometry passes conservative checks.
 * Otherwise the whole image is covered. A placed cover is best effort: it is
 * only as accurate as the detection it is placed from.
 */

/** How the viewer treats camera pixels. */
export type ViewerPrivacyMode =
  /** No camera pixels are drawn, only landmarks. The default. */
  | "landmarks-only"
  /** The camera image with an opaque cover over the detected face: best effort. */
  | "face-cover"
  /** The uncovered camera image. */
  | "off";

export const DEFAULT_PRIVACY_MODE: ViewerPrivacyMode = "landmarks-only";

/** A rectangle in image-normalized coordinates (0..1 across the source image). */
export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Why the whole image is covered. */
export type FullCoverReason = "landmarks-only" | "no-reliable-face" | "invalid-frame";

export type PrivacyCover =
  | { readonly kind: "region"; readonly rect: NormalizedRect; readonly basis: "face" | "body-head" }
  | { readonly kind: "full"; readonly reason: FullCoverReason };

/** Body points count only when the model reports a visibility of at least this. Unreported visibility does not count. */
const MIN_VISIBILITY = 0.5;
/** The smallest span, in each axis, that a face's points may have, as a fraction of the image height. */
const MIN_SPAN = 0.03;
/** The largest ratio between a face's width and height spans (in pixels) before its geometry is rejected. */
const MAX_SPAN_RATIO = 4;

const LEFT_HEAD_POINTS = ["left_eye_inner", "left_eye", "left_eye_outer", "left_ear"] as const;
const RIGHT_HEAD_POINTS = ["right_eye_inner", "right_eye", "right_eye_outer", "right_ear"] as const;
const MOUTH_POINTS = ["mouth_left", "mouth_right"] as const;

interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const finitePoint = (p: LandmarkPoint) => Number.isFinite(p.x) && Number.isFinite(p.y);

function bounds(points: readonly LandmarkPoint[]): Bounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Whether bounds look like a face in the image: a span of at least MIN_SPAN
 * in both axes, a plausible width-to-height ratio, and a centre inside the
 * image. `aspect` is width / height.
 */
function plausibleFace(b: Bounds, aspect: number): boolean {
  const spanX = (b.maxX - b.minX) * aspect; // in units of image height
  const spanY = b.maxY - b.minY;
  if (spanX < MIN_SPAN || spanY < MIN_SPAN) return false;
  if (spanX / spanY > MAX_SPAN_RATIO || spanY / spanX > MAX_SPAN_RATIO) return false;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return cx >= 0 && cx <= 1 && cy >= 0 && cy <= 1;
}

/**
 * Pads a face's bounds into a cover: `side` is the square size relative to the
 * larger span of the points, `above` moves the centre up (hair, forehead).
 * Image coordinates are normalized per axis, so `aspect` (width / height)
 * keeps the cover square in pixels.
 */
function cover(b: Bounds, side: number, above: number, aspect: number): NormalizedRect {
  const spanPx = Math.max((b.maxX - b.minX) * aspect, b.maxY - b.minY);
  const sizeY = spanPx * side;
  const sizeX = sizeY / aspect;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2 - sizeY * above;
  return { x: cx - sizeX / 2, y: cy - sizeY / 2, width: sizeX, height: sizeY };
}

/** The face mesh's bounds, when the mesh is complete, finite and face-shaped. */
function faceMeshBounds(face: LandmarkObservation, aspect: number): Bounds | null {
  const points = face.image.points;
  if (points.length !== LANDMARK_SCHEMAS[face.image.schema].pointCount) return null;
  if (!points.every(finitePoint)) return null;
  const b = bounds(points);
  return plausibleFace(b, aspect) ? b : null;
}

/**
 * The body model's head-point bounds, when they are distributed across the
 * face: the nose, a point on each side and a mouth point, each with a
 * reported visibility of at least MIN_VISIBILITY.
 */
function bodyHeadBounds(body: LandmarkObservation, aspect: number): Bounds | null {
  const names = LANDMARK_SCHEMAS[body.image.schema].pointNames;
  const reliable = (name: string): LandmarkPoint | null => {
    const p = body.image.points[names.indexOf(name)];
    if (!p || !finitePoint(p)) return null;
    const visibility = p.model.visibility;
    return visibility !== undefined && visibility >= MIN_VISIBILITY ? p : null;
  };
  const pick = (group: readonly string[]) => group.map(reliable).filter((p): p is LandmarkPoint => p !== null);
  const nose = reliable("nose");
  const left = pick(LEFT_HEAD_POINTS);
  const right = pick(RIGHT_HEAD_POINTS);
  const mouth = pick(MOUTH_POINTS);
  if (!nose || left.length === 0 || right.length === 0 || mouth.length === 0) return null;
  const b = bounds([nose, ...left, ...right, ...mouth]);
  return plausibleFace(b, aspect) ? b : null;
}

/**
 * The face cover for one frame in "face-cover" mode: a region when the
 * frame's own observations place the face reliably, otherwise the whole image.
 */
export function faceCover(
  observations: readonly LandmarkObservation[],
  frameWidth: number,
  frameHeight: number,
): PrivacyCover {
  if (!(Number.isFinite(frameWidth) && Number.isFinite(frameHeight) && frameWidth > 0 && frameHeight > 0)) {
    return { kind: "full", reason: "invalid-frame" };
  }
  const aspect = frameWidth / frameHeight;

  const face = observations.find((o) => o.kind === "face");
  const meshBounds = face ? faceMeshBounds(face, aspect) : null;
  if (meshBounds) return { kind: "region", rect: cover(meshBounds, 1.5, 0.08, aspect), basis: "face" };

  const body = observations.find((o) => o.kind === "body");
  const headBounds = body ? bodyHeadBounds(body, aspect) : null;
  // Head points span roughly the eyes to the mouth and ear to ear: pad more than the mesh.
  if (headBounds) return { kind: "region", rect: cover(headBounds, 2.4, 0.12, aspect), basis: "body-head" };

  return { kind: "full", reason: "no-reliable-face" };
}

/** What the viewer covers for one displayed frame in a mode; null when nothing is covered ("off"). */
export function privacyCoverFor(
  mode: ViewerPrivacyMode,
  observations: readonly LandmarkObservation[],
  frameWidth: number,
  frameHeight: number,
): PrivacyCover | null {
  switch (mode) {
    case "off":
      return null;
    case "landmarks-only":
      return { kind: "full", reason: "landmarks-only" };
    case "face-cover":
      return faceCover(observations, frameWidth, frameHeight);
  }
}
