import type { CapturedFrame } from "../capture/capturedFrame";

/**
 * Copies a frame's pixels synchronously (the image is only valid during
 * delivery) and returns a function that encodes the copy later.
 */
export type FrameEncoder = (frame: CapturedFrame) => () => Promise<Blob>;

export function jpegFrameEncoder(quality: number): FrameEncoder {
  return (frame) => {
    const canvas = new OffscreenCanvas(frame.width, frame.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable for frame capture");
    ctx.drawImage(frame.image, 0, 0, frame.width, frame.height);
    return () => canvas.convertToBlob({ type: "image/jpeg", quality });
  };
}
