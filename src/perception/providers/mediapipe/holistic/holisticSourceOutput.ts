import type { HolisticLandmarkerResult } from "@mediapipe/tasks-vision";

/** The provider identity Holistic results are recorded under. */
export const HOLISTIC_PROVIDER_ID = "mediapipe.holistic";
export const HOLISTIC_SOURCE_FORMAT = "mediapipe.holistic-landmarker-result/v1";

/**
 * Holistic's original result, minus segmentation masks (GPU/CPU buffers that
 * cannot be serialized; this provider does not request them).
 */
export type HolisticSourceOutput = Omit<HolisticLandmarkerResult, "poseSegmentationMasks">;

export function toHolisticSourceOutput(result: HolisticLandmarkerResult): HolisticSourceOutput {
  return {
    faceLandmarks: result.faceLandmarks,
    faceBlendshapes: result.faceBlendshapes,
    poseLandmarks: result.poseLandmarks,
    poseWorldLandmarks: result.poseWorldLandmarks,
    leftHandLandmarks: result.leftHandLandmarks,
    leftHandWorldLandmarks: result.leftHandWorldLandmarks,
    rightHandLandmarks: result.rightHandLandmarks,
    rightHandWorldLandmarks: result.rightHandWorldLandmarks,
  };
}
