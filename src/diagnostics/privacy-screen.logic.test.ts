import { describe, expect, it } from "vitest";
import type { LandmarkObservation, LandmarkPoint } from "../perception/observations/landmarkObservations";
import { DEFAULT_PRIVACY_MODE, faceCover, privacyCoverFor, type NormalizedRect } from "./privacy-screen.logic";

const W = 1280;
const H = 720;
const provider = { id: "test", model: "test" };
const point = (x: number, y: number, visibility?: number): LandmarkPoint => ({
  x,
  y,
  z: 0,
  model: visibility === undefined ? {} : { visibility },
});

function face(points: LandmarkPoint[]): LandmarkObservation {
  return {
    kind: "face",
    provider,
    frameIndex: 0,
    timestampMs: 0,
    image: { schema: "mediapipe.face-478", reference: { space: "image-normalized" }, points },
  };
}

/** A body whose first 11 points (the head) are given; the rest sit at the hips. */
function body(head: LandmarkPoint[]): LandmarkObservation {
  const points = [...head, ...Array.from({ length: 33 - head.length }, () => point(0.5, 0.9, 0.9))];
  return {
    kind: "body",
    provider,
    frameIndex: 0,
    timestampMs: 0,
    image: { schema: "mediapipe.pose-33", reference: { space: "image-normalized" }, points },
  };
}

const contains = (rect: NormalizedRect, p: { x: number; y: number }) =>
  p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;

/** A complete 478-point mesh on an ellipse: 0.05 wide and 0.07 tall either side of (0.5, 0.36). */
const MESH = Array.from({ length: 478 }, (_, i) => {
  const a = (i / 478) * Math.PI * 2;
  return point(0.5 + 0.05 * Math.cos(a), 0.36 + 0.07 * Math.sin(a));
});
const v = 0.9;
const HEAD = [
  point(0.5, 0.35, v), // nose
  point(0.49, 0.32, v), point(0.48, 0.32, v), point(0.47, 0.32, v),
  point(0.51, 0.32, v), point(0.52, 0.32, v), point(0.53, 0.32, v),
  point(0.46, 0.33, v), point(0.54, 0.33, v), // ears
  point(0.49, 0.38, v), point(0.51, 0.38, v), // mouth
];
const withHead = (change: (p: LandmarkPoint, i: number) => LandmarkPoint) => body(HEAD.map(change));

describe("faceCover", () => {
  it("covers every mesh point with margin, more above the eyes than below the chin, square in pixels", () => {
    const cover = faceCover([face(MESH)], W, H);
    expect(cover).toMatchObject({ kind: "region", basis: "face" });
    if (cover.kind !== "region") return;
    for (const p of MESH) expect(contains(cover.rect, p)).toBe(true);
    const above = 0.29 - cover.rect.y;
    const below = cover.rect.y + cover.rect.height - 0.43;
    expect(above).toBeGreaterThan(below);
    expect(cover.rect.width * W).toBeCloseTo(cover.rect.height * H);
  });

  it("rejects an incomplete, non-finite, collapsed or off-image mesh", () => {
    const none = { kind: "full", reason: "no-reliable-face" };
    expect(faceCover([face(MESH.slice(0, 100))], W, H)).toEqual(none);
    expect(faceCover([face(MESH.map((p, i) => (i === 7 ? point(Number.NaN, p.y) : p)))], W, H)).toEqual(none);
    expect(faceCover([face(MESH.map(() => point(0.5, 0.36)))], W, H)).toEqual(none); // collapsed to a point
    expect(faceCover([face(MESH.map((p) => point(p.x, 0.36)))], W, H)).toEqual(none); // collapsed to a line
    expect(faceCover([face(MESH.map((p) => point(0.5 + (p.x - 0.5) * 0.1, 0.36 + (p.y - 0.36) * 0.1)))], W, H)).toEqual(none); // too small
    expect(faceCover([face(MESH.map((p) => point(p.x + 2, p.y)))], W, H)).toEqual(none); // centre off the image
  });

  it("falls back to body head points distributed across the face", () => {
    const cover = faceCover([body(HEAD)], W, H);
    expect(cover).toMatchObject({ kind: "region", basis: "body-head" });
    if (cover.kind !== "region") return;
    for (const p of HEAD) expect(contains(cover.rect, p)).toBe(true);
    // An invalid mesh still falls back to the head points.
    expect(faceCover([face(MESH.slice(0, 5)), body(HEAD)], W, H)).toMatchObject({ basis: "body-head" });
  });

  it("does not count head points without reported visibility, below 0.5, or bunched on one side", () => {
    const none = { kind: "full", reason: "no-reliable-face" };
    expect(faceCover([withHead((p) => point(p.x, p.y))], W, H)).toEqual(none); // visibility not reported
    expect(faceCover([withHead((p, i) => (i < 9 ? point(p.x, p.y, 0.1) : p))], W, H)).toEqual(none); // only the mouth
    // No right-side point: the reliable points sit on one side of the face.
    expect(faceCover([withHead((p, i) => (i >= 4 && i <= 6) || i === 8 ? point(p.x, p.y, 0.2) : p)], W, H)).toEqual(none);
    // No mouth point: nothing establishes the face's height.
    expect(faceCover([withHead((p, i) => (i >= 9 ? point(p.x, p.y, 0.2) : p))], W, H)).toEqual(none);
    expect(faceCover([withHead((p, i) => (i === 0 ? point(Number.POSITIVE_INFINITY, p.y, v) : p))], W, H)).toEqual(none);
  });

  it("covers everything without observations or with invalid frame dimensions", () => {
    expect(faceCover([], W, H)).toEqual({ kind: "full", reason: "no-reliable-face" });
    for (const [w, h] of [[0, H], [W, 0], [Number.NaN, H], [W, Number.POSITIVE_INFINITY]] as const) {
      expect(faceCover([face(MESH)], w, h)).toEqual({ kind: "full", reason: "invalid-frame" });
    }
  });
});

describe("privacyCoverFor", () => {
  it("defaults to landmarks only, which covers everything whatever was detected", () => {
    expect(DEFAULT_PRIVACY_MODE).toBe("landmarks-only");
    expect(privacyCoverFor("landmarks-only", [face(MESH)], W, H)).toEqual({ kind: "full", reason: "landmarks-only" });
  });

  it("places a face cover only in face-cover mode, and covers nothing when off", () => {
    expect(privacyCoverFor("face-cover", [face(MESH)], W, H)).toMatchObject({ kind: "region" });
    expect(privacyCoverFor("off", [face(MESH)], W, H)).toBeNull();
  });
});
