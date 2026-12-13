import { describe, expect, it } from "vitest";
import { holisticPerceptionFrame } from "./holistic-perception-frame.logic";
import { HOLISTIC_SOURCE_FORMAT, type HolisticSourceOutput } from "./holisticSourceOutput";
import { normalizeHolisticOutput } from "./normalizeHolisticOutput";

const provider = { id: "mediapipe.holistic", model: "test" };
const hand = Array.from({ length: 21 }, (_, i) => ({ x: i / 21, y: 0.5, z: 0, visibility: 0 }));
const output: HolisticSourceOutput = {
  faceLandmarks: [],
  faceBlendshapes: [],
  poseLandmarks: [],
  poseWorldLandmarks: [],
  leftHandLandmarks: [hand],
  leftHandWorldLandmarks: [hand],
  rightHandLandmarks: [],
  rightHandWorldLandmarks: [],
};

describe("holisticPerceptionFrame", () => {
  it("keeps the unmodified output beside the normalized observations", () => {
    const frame = holisticPerceptionFrame(output, provider, { index: 4, timestampMs: 132 }, 12.5);
    expect(frame).toEqual({
      frameIndex: 4,
      timestampMs: 132,
      provider,
      inferenceMs: 12.5,
      observations: normalizeHolisticOutput(output, provider, 4, 132),
      source: { format: HOLISTIC_SOURCE_FORMAT, output },
    });
    expect(frame.source.output).toBe(output);
  });
});
