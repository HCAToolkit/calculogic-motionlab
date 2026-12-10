import { describe, expect, it } from "vitest";
import type { LandmarkObservation, LandmarkPoint } from "../perception/observations/landmarkObservations";
import { HOLD_MS, PrivacyScreen, faceCover, type NormalizedRect } from "./privacy-screen.logic";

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
  const points = [...head, ...Array.from({ length: 33 - head.length }, () => point(0.5, 0.9))];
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

const FACE = [point(0.45, 0.3), point(0.55, 0.3), point(0.5, 0.42), point(0.44, 0.36), point(0.56, 0.36)];
const HEAD = [
  point(0.5, 0.35), // nose
  point(0.48, 0.32), point(0.47, 0.32), point(0.46, 0.32),
  point(0.52, 0.32), point(0.53, 0.32), point(0.54, 0.32),
  point(0.43, 0.33), point(0.57, 0.33), // ears
  point(0.48, 0.38), point(0.52, 0.38), // mouth
];

describe("faceCover", () => {
  it("covers every face landmark with margin, and more above the eyes than below the chin", () => {
    const cover = faceCover([face(FACE)], 16 / 9);
    expect(cover?.kind).toBe("region");
    if (cover?.kind !== "region") return;
    expect(cover.basis).toBe("face");
    for (const p of FACE) expect(contains(cover.rect, p)).toBe(true);
    const above = 0.3 - cover.rect.y;
    const below = cover.rect.y + cover.rect.height - 0.42;
    expect(above).toBeGreaterThan(below);
    // Square in pixels: normalized width × 16 equals normalized height × 9.
    expect(cover.rect.width * 16).toBeCloseTo(cover.rect.height * 9);
  });

  it("falls back to the body model's head points, and ignores low-visibility ones", () => {
    const cover = faceCover([body(HEAD)], 16 / 9);
    expect(cover).toMatchObject({ kind: "region", basis: "body-head" });
    if (cover?.kind !== "region") return;
    for (const p of HEAD) expect(contains(cover.rect, p)).toBe(true);

    const hidden = HEAD.map((p, i) => (i < 9 ? point(p.x, p.y, 0.1) : p)); // only the mouth visible
    expect(faceCover([body(hidden)], 16 / 9)).toBeNull();
  });

  it("knows no face position without face or head points", () => {
    expect(faceCover([], 16 / 9)).toBeNull();
    expect(faceCover([face([])], 16 / 9)).toBeNull();
  });
});

describe("PrivacyScreen", () => {
  it("covers everything until a face position is known", () => {
    const screen = new PrivacyScreen();
    expect(screen.coverFor([], 0, 16 / 9)).toEqual({ kind: "full" });
    expect(screen.coverFor([face(FACE)], 33, 16 / 9)).toMatchObject({ kind: "region", basis: "face" });
  });

  it("holds a lost face's position, enlarged, for at most HOLD_MS of frame time, then covers everything", () => {
    const screen = new PrivacyScreen();
    const seen = screen.coverFor([face(FACE)], 1000, 16 / 9);
    const held = screen.coverFor([], 1000 + HOLD_MS, 16 / 9);
    expect(held).toMatchObject({ kind: "region", basis: "held" });
    if (seen.kind !== "region" || held.kind !== "region") return;
    expect(held.rect.width).toBeGreaterThan(seen.rect.width);
    expect(contains(held.rect, { x: seen.rect.x, y: seen.rect.y })).toBe(true);
    expect(screen.coverFor([], 1001 + HOLD_MS, 16 / 9)).toEqual({ kind: "full" });
    // Once the hold has expired it stays expired, even for a frame inside the old window.
    expect(screen.coverFor([], 1001 + HOLD_MS, 16 / 9)).toEqual({ kind: "full" });
  });

  it("forgets the face when frame time goes backwards (a new source)", () => {
    const screen = new PrivacyScreen();
    screen.coverFor([face(FACE)], 5000, 16 / 9);
    expect(screen.coverFor([], 0, 16 / 9)).toEqual({ kind: "full" });
  });
});
