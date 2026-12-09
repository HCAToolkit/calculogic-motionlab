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

  it("accepts complete and partial clips, and older manifests without status", () => {
    expect(validateClipManifest({ ...manifest(), status: "complete" }).ok).toBe(true);
    const failure = { operation: "close-image", frameIndex: 3, name: "InvalidStateError", message: "changed on disk" };
    expect(validateClipManifest({ ...manifest(), status: "partial", failure }).ok).toBe(true);
    expect(validateClipManifest({ ...manifest(), status: "partial", failure: { ...failure, operation: "close-observations", frameIndex: undefined } }).ok).toBe(true);
  });

  it("rejects an unknown status, a partial clip without its failure, and a failure on a complete clip", () => {
    expect(errorsOf({ ...manifest(), status: "done" })[0]).toMatch(/status must be/);
    expect(errorsOf({ ...manifest(), status: "partial" })[0]).toMatch(/must describe its failure/);
    expect(errorsOf({ ...manifest(), status: "partial", failure: { operation: "delete", name: "E", message: "m" } })[0]).toMatch(/must describe its failure/);
    expect(errorsOf({ ...manifest(), status: "complete", failure: { operation: "close-image", name: "E", message: "m" } })[0]).toMatch(/only allowed on a partial clip/);
  });

  it("checks per-frame stage timings and backlog diagnostics when present", () => {
    const timing = { copyMs: 1, queueWaitMs: 2, encodeMs: 3, imageOpenMs: 4, imageWriteMs: 5, imageCloseMs: 1700, observationWriteMs: 1 };
    const timed = manifest(1);
    (timed.frames as Record<string, unknown>[])[0]!.recording = timing;
    expect(validateClipManifest(timed).ok).toBe(true);

    (timed.frames as Record<string, unknown>[])[0]!.recording = { ...timing, imageCloseMs: -1 };
    expect(errorsOf(timed)[0]).toMatch(/frames\[0\]\.recording must hold non-negative durations/);

    const capture = { framesSkipped: 0, sourceFramesMissed: 0, maxPendingFrames: 20, peakPendingWrites: 1.5 };
    expect(errorsOf({ ...manifest(), capture })[0]).toMatch(/peakPendingWrites/);
  });

  it("accepts concurrent-persistence diagnostics as optional v2 fields, and checks them when present", () => {
    const timing = { copyMs: 1, queueWaitMs: 2, encodeMs: 3, imageOpenMs: 4, imageWriteMs: 5, imageCloseMs: 60, observationWriteMs: 1 };
    const timed = manifest(1);
    const frame = (timed.frames as Record<string, unknown>[])[0]!;
    const capture = { framesSkipped: 0, sourceFramesMissed: 0, maxPendingFrames: 20 };

    frame.recording = timing; // recorded with one serialized writer: no commitWaitMs or persistenceSlots
    expect(validateClipManifest(timed).ok).toBe(true);
    frame.recording = { ...timing, commitWaitMs: 12 };
    expect(validateClipManifest({ ...timed, capture: { ...capture, persistenceSlots: 4 } }).ok).toBe(true);

    frame.recording = { ...timing, commitWaitMs: -1 };
    expect(errorsOf(timed)[0]).toMatch(/commitWaitMs/);
    frame.recording = timing;
    expect(errorsOf({ ...timed, capture: { ...capture, persistenceSlots: 0 } })[0]).toMatch(/persistenceSlots/);
    expect(errorsOf({ ...timed, capture: { ...capture, persistenceSlots: 2.5 } })[0]).toMatch(/persistenceSlots/);
  });

  it("checks that per-frame and trailing counts add up to the totals when trailing counts are present", () => {
    const counted = manifest(2);
    (counted.frames as Record<string, unknown>[]).forEach((frame) => {
      frame.sourceMissedBefore = 2;
      frame.recorderSkippedBefore = 1;
    });
    const capture = { framesSkipped: 3, sourceFramesMissed: 9, maxPendingFrames: 20, trailingFramesSkipped: 1, trailingSourceFramesMissed: 5, framesAbandoned: 0 };
    expect(validateClipManifest({ ...counted, capture }).ok).toBe(true);
    expect(errorsOf({ ...counted, capture: { ...capture, trailingSourceFramesMissed: 4 } })[0]).toMatch(/sourceMissedBefore plus trailingSourceFramesMissed/);
    expect(errorsOf({ ...counted, capture: { ...capture, trailingFramesSkipped: 0 } })[0]).toMatch(/recorderSkippedBefore plus trailingFramesSkipped/);
  });

  it("allows finalization failures only on a partial clip", () => {
    const failure = { operation: "close-image", frameIndex: 1, name: "InvalidStateError", message: "m" };
    const secondary = [{ operation: "close-observations", name: "QuotaExceededError", message: "disk full" }];
    expect(validateClipManifest({ ...manifest(), status: "partial", failure, finalizationFailures: secondary }).ok).toBe(true);
    expect(errorsOf({ ...manifest(), status: "partial", failure, finalizationFailures: [{ operation: "x" }] })[0]).toMatch(/finalizationFailures must be/);
    expect(errorsOf({ ...manifest(), status: "complete", finalizationFailures: secondary })[0]).toMatch(/only allowed on a partial clip/);
  });
});

