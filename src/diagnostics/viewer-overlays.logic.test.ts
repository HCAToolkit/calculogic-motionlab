import { describe, expect, it } from "vitest";
import type { LandmarkObservation } from "../perception/observations/landmarkObservations";
import { DEFAULT_OVERLAY_VISIBILITY, isObservationShown, overlayOf } from "./viewer-overlays.logic";

const observation = (kind: LandmarkObservation["kind"], side?: "left" | "right") =>
  ({ kind, ...(side ? { side } : {}) }) as unknown as LandmarkObservation;

describe("viewer overlays", () => {
  it("hides every overlay by default", () => {
    expect(DEFAULT_OVERLAY_VISIBILITY).toEqual({ faceMesh: false });
  });

  it("controls the face mesh and always draws observations that belong to no overlay", () => {
    expect(overlayOf(observation("face"))).toBe("faceMesh");
    for (const other of [observation("body"), observation("hand", "left"), observation("hand", "right")]) {
      expect(overlayOf(other)).toBeNull();
      expect(isObservationShown(other, { faceMesh: false })).toBe(true);
    }
    expect(isObservationShown(observation("face"), { faceMesh: false })).toBe(false);
    expect(isObservationShown(observation("face"), { faceMesh: true })).toBe(true);
  });
});
