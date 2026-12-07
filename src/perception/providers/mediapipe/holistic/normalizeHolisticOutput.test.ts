import { describe, expect, it } from "vitest";
import type { HolisticSourceOutput } from "./holisticSourceOutput";
import { normalizeHolisticOutput } from "./normalizeHolisticOutput";

const provider = { id: "mediapipe.holistic", model: "test" };
const points = (n: number, extra: { visibility: number; presence?: number }) =>
  Array.from({ length: n }, (_, i) => ({ x: i / n, y: 0.5, z: 0, ...extra }));

function output(overrides: Partial<HolisticSourceOutput> = {}): HolisticSourceOutput {
  return {
    faceLandmarks: [],
    faceBlendshapes: [],
    poseLandmarks: [],
    poseWorldLandmarks: [],
    leftHandLandmarks: [],
    leftHandWorldLandmarks: [],
    rightHandLandmarks: [],
    rightHandWorldLandmarks: [],
    ...overrides,
  };
}

describe("normalizeHolisticOutput", () => {
  it("produces no observations when nothing was detected", () => {
    expect(normalizeHolisticOutput(output(), provider, 0, 0)).toEqual([]);
  });

  it("keeps a genuinely low pose visibility as a reported value", () => {
    const [body] = normalizeHolisticOutput(output({ poseLandmarks: [points(33, { visibility: 0, presence: 0.2 })] }), provider, 3, 99);
    expect(body?.kind).toBe("body");
    expect(body?.image.points[0]?.model).toEqual({ visibility: 0, presence: 0.2 });
    expect(body?.frameIndex).toBe(3);
  });

  it("leaves pose presence absent when the model did not report it", () => {
    const [body] = normalizeHolisticOutput(output({ poseLandmarks: [points(33, { visibility: 0.9 })] }), provider, 0, 0);
    expect(body?.image.points[0]?.model).toEqual({ visibility: 0.9 });
    expect("presence" in (body?.image.points[0]?.model ?? {})).toBe(false);
  });

  it("does not turn Holistic's placeholder hand and face visibility into model signals", () => {
    const observations = normalizeHolisticOutput(
      output({ rightHandLandmarks: [points(21, { visibility: 0 })], faceLandmarks: [points(478, { visibility: 0 })] }),
      provider,
      0,
      0,
    );
    for (const observation of observations) {
      expect(observation.image.points.every((p) => Object.keys(p.model).length === 0)).toBe(true);
    }
  });

  it("assigns hand sides structurally and tags coordinate spaces", () => {
    const observations = normalizeHolisticOutput(
      output({
        poseLandmarks: [points(33, { visibility: 1 })],
        poseWorldLandmarks: [points(33, { visibility: 1 })],
        leftHandLandmarks: [points(21, { visibility: 0 })],
      }),
      provider,
      0,
      0,
    );
    const hand = observations.find((o) => o.kind === "hand");
    expect(hand).toMatchObject({ side: "left", sideAssignment: "provider-structural" });
    const body = observations.find((o) => o.kind === "body");
    expect(body?.image.reference).toEqual({ space: "image-normalized" });
    expect(body?.world?.reference).toEqual({ space: "world-metric", origin: "hips-midpoint" });
  });
});
