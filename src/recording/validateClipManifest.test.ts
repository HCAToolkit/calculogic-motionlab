import { describe, expect, it } from "vitest";
import { CLIP_FORMAT, CLIP_FORMAT_VERSION, frameFileName } from "./clipFormat";
import { validateClipManifest } from "./validateClipManifest";

function manifest(frameCount = 3): Record<string, unknown> {
  return {
    format: CLIP_FORMAT,
    version: CLIP_FORMAT_VERSION,
    createdAt: "2026-12-07T12:00:00.000Z",
    source: { kind: "camera", width: 1280, height: 720 },
    frameEncoding: { mimeType: "image/jpeg", quality: 0.92 },
    rawObservations: { file: "raw-observations.jsonl", provider: { id: "mediapipe.holistic", model: "m" }, sourceFormat: "f" },
    capture: { framesSkipped: 0, sourceFramesMissed: 0, maxPendingFrames: 20 },
    frames: Array.from({ length: frameCount }, (_, i) => ({
      index: i,
      timestampMs: i * 33,
      file: frameFileName(i),
      timing: { basis: "source-capture", sourceCaptureOffsetMs: i * 33, arrivalOffsetMs: i * 33 + 2 },
      sourceMissedBefore: 0,
      recorderSkippedBefore: 0,
    })),
  };
}

const errorsOf = (value: unknown) => {
  const result = validateClipManifest(value);
  return result.ok ? [] : result.errors;
};

describe("validateClipManifest", () => {
  it("accepts a well-formed manifest", () => {
    expect(validateClipManifest(manifest()).ok).toBe(true);
  });

  it("rejects other formats and versions with a clear reason", () => {
    expect(errorsOf({ ...manifest(), format: "other" })[0]).toMatch(/Not a MotionLab clip/);
    expect(errorsOf({ ...manifest(), version: 1 })[0]).toMatch(/version 1 is not supported/);
  });

  it("rejects timestamps that do not strictly increase", () => {
    const m = manifest();
    (m.frames as { timestampMs: number }[])[2]!.timestampMs = 33;
    expect(errorsOf(m).join(" ")).toMatch(/frames\[2\]\.timestampMs must be greater/);
  });

  it("rejects non-finite numbers, wrong indices and unexpected file paths", () => {
    const m = manifest();
    const frames = m.frames as Record<string, unknown>[];
    frames[0]!.timestampMs = Number.NaN;
    frames[1]!.index = 5;
    frames[2]!.file = "../../secrets.jpg";
    const errors = errorsOf(m).join(" ");
    expect(errors).toMatch(/frames\[0\]\.timestampMs must be a finite number/);
    expect(errors).toMatch(/frames\[1\]\.index must be 1/);
    expect(errors).toMatch(/frames\[2\]\.file must be "frames\/000002\.jpg"/);
  });

  it("rejects an empty clip and missing metadata", () => {
    const errors = errorsOf({ ...manifest(0), capture: undefined }).join(" ");
    expect(errors).toMatch(/frames must be a non-empty array/);
    expect(errors).toMatch(/capture must hold/);
  });

  it("reports at most 20 problems", () => {
    const m = manifest(50);
    for (const f of m.frames as Record<string, unknown>[]) f.file = "x";
    expect(errorsOf(m)).toHaveLength(20);
  });
});
