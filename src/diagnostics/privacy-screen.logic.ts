import type { LandmarkObservation, LandmarkPoint } from "../perception/observations/landmarkObservations";
import { LANDMARK_SCHEMAS } from "../perception/observations/landmarkSchemas";

/**
 * Decides what the landmark viewer covers so the face stays hidden on a
 * streamed or shared screen (docs/ARCHITECTURE.md, "Viewer privacy screen").
 * Display only: it never changes frames, recordings or observations.
 *
 * Fails closed: when no face position is known, the whole image is covered.
 */

/** A rectangle in image-normalized coordinates (0..1 across the source image). */
export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type PrivacyCover =
  | { readonly kind: "region"; readonly rect: NormalizedRect; readonly basis: "face" | "body-head" | "held" }
  | { readonly kind: "full" };

/** How long a last-known face position is held when the face is not detected, in frame time. */
export const HOLD_MS = 1000;
/** Body points count only when the model reports at least this visibility (or reports none). */
const MIN_VISIBILITY = 0.5;

const BODY_HEAD_POINTS = [
  "nose",
  "left_eye_inner", "left_eye", "left_eye_outer",
  "right_eye_inner", "right_eye", "right_eye_outer",
  "left_ear", "right_ear",
  "mouth_left", "mouth_right",
] as const;

interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function bounds(points: readonly LandmarkPoint[]): Bounds | null {
  if (points.length === 0) return null;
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

/** The face's cover for one frame's observations, or null when no face position is known in them. */
export function faceCover(observations: readonly LandmarkObservation[], aspect: number): PrivacyCover | null {
  const face = observations.find((o) => o.kind === "face");
  const faceBounds = face ? bounds(face.image.points) : null;
  if (faceBounds) return { kind: "region", rect: cover(faceBounds, 1.5, 0.08, aspect), basis: "face" };

  const body = observations.find((o) => o.kind === "body");
  if (body) {
    const names = LANDMARK_SCHEMAS[body.image.schema].pointNames;
    const head = BODY_HEAD_POINTS.map((name) => body.image.points[names.indexOf(name)]).filter(
      (p): p is LandmarkPoint => p !== undefined && (p.model.visibility ?? 1) >= MIN_VISIBILITY,
    );
    // Fewer than three head points can't place a face reliably.
    const headBounds = head.length >= 3 ? bounds(head) : null;
    // Head points span roughly the eyes to the mouth and ear to ear: pad more than the mesh.
    if (headBounds) return { kind: "region", rect: cover(headBounds, 2.4, 0.12, aspect), basis: "body-head" };
  }
  return null;
}

function enlarge(rect: NormalizedRect, factor: number): NormalizedRect {
  const width = rect.width * factor;
  const height = rect.height * factor;
  return { x: rect.x - (width - rect.width) / 2, y: rect.y - (height - rect.height) / 2, width, height };
}

/**
 * Tracks the cover across displayed frames: holds the last position briefly
 * when detection drops, and covers everything when no position is known.
 */
export class PrivacyScreen {
  private last: { rect: NormalizedRect; timestampMs: number } | null = null;
  private lastTimestampMs: number | null = null;

  /** The cover for one displayed frame. Frame time going backwards means a new source: positions are forgotten. */
  coverFor(observations: readonly LandmarkObservation[], timestampMs: number, aspect: number): PrivacyCover {
    if (this.lastTimestampMs !== null && timestampMs < this.lastTimestampMs) this.last = null;
    this.lastTimestampMs = timestampMs;

    const found = faceCover(observations, aspect);
    if (found && found.kind === "region") {
      this.last = { rect: found.rect, timestampMs };
      return found;
    }
    if (this.last && timestampMs - this.last.timestampMs <= HOLD_MS) {
      return { kind: "region", rect: enlarge(this.last.rect, 1.3), basis: "held" };
    }
    this.last = null;
    return { kind: "full" };
  }

  reset(): void {
    this.last = null;
    this.lastTimestampMs = null;
  }
}
