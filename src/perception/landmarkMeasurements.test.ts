import { describe, expect, it } from "vitest";
import { LandmarkMeasurer } from "./landmarkMeasurements";
import type { PerceptionFrame } from "./observations/landmarkObservations";

function frame(index: number, xs: number[]): PerceptionFrame {
  const provider = { id: "test", model: "test" };
  return {
    frameIndex: index,
    timestampMs: index,
    provider,
    inferenceMs: 0,
    source: { format: "test", output: null },
    observations: [
      {
        kind: "hand",
        side: "left",
        sideAssignment: "provider-structural",
        provider,
        frameIndex: index,
        timestampMs: index,
        image: {
          schema: "mediapipe.hand-21",
          reference: { space: "image-normalized" },
          points: xs.map((x) => ({ x, y: 0.5, z: 0, model: {} })),
        },
      },
    ],
  };
}

describe("LandmarkMeasurer", () => {
  it("has no displacement on the first frame and flags off-image points", () => {
    const m = new LandmarkMeasurer().measure(frame(0, [0.5, 1.2])).get("hand:left");
    expect(m?.points.map((p) => p.displacement)).toEqual([null, null]);
    expect(m?.points.map((p) => p.inFrame)).toEqual([true, false]);
    expect(m?.inFrameRatio).toBe(0.5);
    expect(m?.meanDisplacement).toBeNull();
  });

  it("measures displacement against the previous frame of the same observed thing", () => {
    const measurer = new LandmarkMeasurer();
    measurer.measure(frame(0, [0.5, 0.5]));
    const m = measurer.measure(frame(1, [0.6, 0.5])).get("hand:left");
    expect(m?.points[0]?.displacement).toBeCloseTo(0.1);
    expect(m?.points[1]?.displacement).toBe(0);
    expect(m?.meanDisplacement).toBeCloseTo(0.05);
  });

  it("forgets the previous frame on reset", () => {
    const measurer = new LandmarkMeasurer();
    measurer.measure(frame(0, [0.5]));
    measurer.reset();
    expect(measurer.measure(frame(1, [0.9])).get("hand:left")?.points[0]?.displacement).toBeNull();
  });
});
