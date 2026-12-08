import { describe, expect, it } from "vitest";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import { FakeDirectoryHandle, type FakeFileHandle } from "../testSupport/fakeFileSystem";
import { deferred, flush, makeFrame } from "../testSupport/fakes";
import { ClipRecorder, MAX_PENDING_FRAMES, RecordingWriteError } from "./clipRecorder";
import type { FrameEncoder } from "./frameEncoder";
import { validateClipManifest } from "./validateClipManifest";

const perception = (index: number): PerceptionFrame => ({
  frameIndex: index,
  timestampMs: index,
  provider: { id: "fake", model: "fake" },
  inferenceMs: 1,
  observations: [],
  source: { format: "fake", output: { index } },
});

/** Encoder whose output is released by the test, to hold writes in the backlog. */
function gatedEncoder() {
  const gate = deferred();
  const encoder: FrameEncoder = () => async () => {
    await gate.promise;
    return new Blob(["jpeg"]);
  };
  return { encoder, release: gate.resolve };
}

const instantEncoder: FrameEncoder = () => async () => new Blob(["jpeg"]);
const fixedNow = () => new Date("2026-12-07T12:00:00.123Z");

describe("ClipRecorder", () => {
  it("bounds the write backlog and counts skipped frames", async () => {
    const root = new FakeDirectoryHandle("root");
    const { encoder, release } = gatedEncoder();
    const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow });

    const total = MAX_PENDING_FRAMES + 5;
    for (let i = 0; i < total; i++) recorder.capture(makeFrame(i), perception(i));
    expect(recorder.progress.framesCaptured).toBe(MAX_PENDING_FRAMES);
    expect(recorder.progress.framesSkipped).toBe(5);

    release();
    const result = await recorder.finish();
    expect(result.framesCaptured).toBe(MAX_PENDING_FRAMES);
    const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
    expect(validateClipManifest(manifest).ok).toBe(true);
    expect(manifest.capture.framesSkipped).toBe(5);
  });

  it("records per-frame timing, source misses and recorder skips relative to the first frame", async () => {
    const root = new FakeDirectoryHandle("root");
    const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
    recorder.capture(makeFrame(10), perception(10));
    recorder.capture(makeFrame(11, { missedSincePrevious: 2 }), perception(11));
    await recorder.finish();

    const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
    expect(manifest.frames[0]).toMatchObject({ index: 0, timestampMs: 0, timing: { basis: "source-capture", sourceCaptureOffsetMs: 0, arrivalOffsetMs: 0 } });
    expect(manifest.frames[1]).toMatchObject({ index: 1, timestampMs: 33, sourceMissedBefore: 2, timing: { sourceCaptureOffsetMs: 33 } });
    expect(manifest.capture.sourceFramesMissed).toBe(2);

    const raw = (await root.readText(`${recorder.clipName}/raw-observations.jsonl`)).trim().split("\n");
    expect(raw.map((line) => JSON.parse(line).frameIndex)).toEqual([0, 1]);
  });

  it("gives clips started in the same millisecond different folders", async () => {
    const root = new FakeDirectoryHandle("root");
    const a = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
    const b = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
    expect(a.clipName).toBe("clip-2026-12-07_12-00-00-123");
    expect(b.clipName).toBe("clip-2026-12-07_12-00-00-123-2");
  });

  it("removes the folder when no frames were recorded, and on abort", async () => {
    const root = new FakeDirectoryHandle("root");
    const empty = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
    await expect(empty.finish()).rejects.toThrow(/No frames were recorded/);
    expect(root.entries.has(empty.clipName)).toBe(false);

    const aborted = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
    aborted.capture(makeFrame(0), perception(0));
    await aborted.abort();
    await flush();
    expect(root.entries.has(aborted.clipName)).toBe(false);
  });

  describe("write failures", () => {
    async function recordWithFault(file: string, stage: "open" | "write" | "close", frames = 5) {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      root.injectFault(file, stage);
      for (let i = 0; i < frames; i++) recorder.capture(makeFrame(i), perception(i));
      const result = await recorder.finish();
      const clip = root.entries.get(recorder.clipName) as FakeDirectoryHandle;
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      return { root, recorder, result, clip, manifest };
    }

    const observationLines = async (root: FakeDirectoryHandle, clipName: string) =>
      (await root.readText(`${clipName}/raw-observations.jsonl`)).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line).frameIndex);

    it("saves the frames committed before a failed image close as a replayable partial clip", async () => {
      const { root, recorder, result, clip, manifest } = await recordWithFault("000002.jpg", "close");

      expect(result).toMatchObject({ status: "partial", framesCaptured: 2, failure: { operation: "close-image", frameIndex: 2, name: "InvalidStateError" } });
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.status).toBe("partial");
      expect(manifest.failure).toMatchObject({ operation: "close-image", frameIndex: 2, name: "InvalidStateError" });
      expect(manifest.frames.map((f: { file: string }) => f.file)).toEqual(["frames/000000.jpg", "frames/000001.jpg"]);
      // Only committed pairs: the failed frame's (empty) image is removed and later queued frames were never written.
      expect([...(clip.entries.get("frames") as FakeDirectoryHandle).entries.keys()]).toEqual(["000000.jpg", "000001.jpg"]);
      expect(await observationLines(root, recorder.clipName)).toEqual([0, 1]);
    });

    it("refuses new frames after the first failure, so the caller stops recording", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      root.injectFault("000000.jpg", "open");
      recorder.capture(makeFrame(0), perception(0));
      await flush();
      expect(() => recorder.capture(makeFrame(1), perception(1))).toThrow(RecordingWriteError);
      expect(() => recorder.capture(makeFrame(2), perception(2))).toThrow(/open-image \(frame 0\) failed: InvalidStateError/);
    });

    it("leaves out a frame whose image was written but whose observation line failed", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      await flush();
      root.injectFault("raw-observations.jsonl", "write");
      recorder.capture(makeFrame(1), perception(1));
      const result = await recorder.finish();

      expect(result).toMatchObject({ status: "partial", framesCaptured: 1, failure: { operation: "write-observation", frameIndex: 1 } });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(manifest.frames).toHaveLength(1);
      const frames = (root.entries.get(recorder.clipName) as FakeDirectoryHandle).entries.get("frames") as FakeDirectoryHandle;
      expect([...frames.entries.keys()]).toEqual(["000000.jpg"]);
    });

    it("keeps the frames when the observations file cannot be committed, and says why observations are missing", async () => {
      const { result, manifest } = await recordWithFault("raw-observations.jsonl", "close", 3);
      expect(result).toMatchObject({ status: "partial", framesCaptured: 3, failure: { operation: "close-observations" } });
      expect(result.failure?.frameIndex).toBeUndefined();
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.rawObservations).toBeNull();
      expect(manifest.frames).toHaveLength(3);
    });

    it("throws when the failure leaves no committed frame", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      root.injectFault("000000.jpg", "write");
      recorder.capture(makeFrame(0), perception(0));
      await expect(recorder.finish()).rejects.toThrow(/write-image \(frame 0\) failed/);
    });

    it("marks a clip without failures as complete", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      expect(await recorder.finish()).toMatchObject({ status: "complete", framesCaptured: 1 });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(manifest.status).toBe("complete");
      expect(manifest.failure).toBeUndefined();
    });
  });

  it("counts camera misses before recorder-skipped frames on the next recorded frame", async () => {
    const root = new FakeDirectoryHandle("root");
    const { encoder, release } = gatedEncoder();
    const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow });
    for (let i = 0; i < MAX_PENDING_FRAMES; i++) recorder.capture(makeFrame(i), perception(i));
    // Backlog full: these two are skipped by the recorder, after the camera missed 3 and 4 frames.
    recorder.capture(makeFrame(100, { missedSincePrevious: 3 }), perception(100));
    recorder.capture(makeFrame(105, { missedSincePrevious: 4 }), perception(105));
    release();
    await flush();
    recorder.capture(makeFrame(110, { missedSincePrevious: 1 }), perception(110));
    await recorder.finish();

    const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
    const last = manifest.frames.at(-1);
    expect(last).toMatchObject({ sourceMissedBefore: 8, recorderSkippedBefore: 2 });
    const perFrameMisses = manifest.frames.reduce((sum: number, f: { sourceMissedBefore: number }) => sum + f.sourceMissedBefore, 0);
    expect(perFrameMisses).toBe(manifest.capture.sourceFramesMissed);
    expect(manifest.capture.framesSkipped).toBe(2);
  });

  it("records how long each stage took, per frame, and the peak backlog", async () => {
    const root = new FakeDirectoryHandle("root");
    let t = 0;
    const clock = () => (t += 1);
    const { encoder, release } = gatedEncoder();
    const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow, clock });
    recorder.capture(makeFrame(0), perception(0));
    recorder.capture(makeFrame(1), perception(1));
    release();
    await recorder.finish();

    const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
    expect(validateClipManifest(manifest).ok).toBe(true);
    expect(manifest.capture.peakPendingWrites).toBe(2);
    expect(manifest.capture.observationsCloseMs).toBeGreaterThan(0);
    for (const frame of manifest.frames) {
      for (const field of ["copyMs", "queueWaitMs", "encodeMs", "imageOpenMs", "imageWriteMs", "imageCloseMs", "observationWriteMs"]) {
        expect(frame.recording[field]).toBeGreaterThan(0);
      }
    }
    // The second frame waited behind the first.
    expect(manifest.frames[1].recording.queueWaitMs).toBeGreaterThan(manifest.frames[0].recording.queueWaitMs);
  });

  describe("review refinements", () => {
    const fileIn = (root: FakeDirectoryHandle, path: string) => {
      let node: FakeDirectoryHandle | FakeFileHandle = root;
      for (const part of path.split("/")) node = (node as FakeDirectoryHandle).entries.get(part)!;
      return node as FakeFileHandle;
    };

    it("A: a pixel copy that throws stops the recording as a partial clip, never as a complete one", async () => {
      const root = new FakeDirectoryHandle("root");
      let calls = 0;
      const encoder: FrameEncoder = (frame) => {
        if (++calls === 2) throw new Error("2D canvas unavailable for frame capture");
        return instantEncoder(frame);
      };
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      expect(() => recorder.capture(makeFrame(1), perception(1))).toThrow(/copy-image \(frame 1\) failed/);
      expect(() => recorder.capture(makeFrame(2), perception(2))).toThrow(RecordingWriteError);
      const result = await recorder.finish();

      expect(result).toMatchObject({ status: "partial", framesCaptured: 1, failure: { operation: "copy-image", frameIndex: 1 } });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.frames).toHaveLength(1);
      expect(manifest.capture.framesAbandoned).toBe(1);
    });

    it("B: aborts an image stream whose write failed, and keeps the original failure", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      await flush();
      root.injectFault("000001.jpg", "write");
      const frames = (root.entries.get(recorder.clipName) as FakeDirectoryHandle).entries.get("frames") as FakeDirectoryHandle;
      recorder.capture(makeFrame(1), perception(1));
      await flush();
      const failedImage = frames.entries.get("000001.jpg") as FakeFileHandle;
      const result = await recorder.finish();

      expect(failedImage.aborts).toBe(1);
      expect(result.failure).toMatchObject({ operation: "write-image", frameIndex: 1, name: "InvalidStateError" });
    });

    it("C: per-frame counts plus trailing counts add up to the clip totals, and abandoned frames are counted", async () => {
      const root = new FakeDirectoryHandle("root");
      const { encoder, release } = gatedEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow });
      for (let i = 0; i < MAX_PENDING_FRAMES; i++) recorder.capture(makeFrame(i, { missedSincePrevious: 1 }), perception(i));
      // Stop with a saturated queue: these are skipped and their misses come after the last recorded frame.
      recorder.capture(makeFrame(100, { missedSincePrevious: 3 }), perception(100));
      recorder.capture(makeFrame(105, { missedSincePrevious: 4 }), perception(105));
      release();
      await recorder.finish();

      const { capture, frames } = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      const sum = (key: string) => frames.reduce((total: number, f: Record<string, number>) => total + f[key]!, 0);
      expect(capture.trailingSourceFramesMissed).toBe(7);
      expect(capture.trailingFramesSkipped).toBe(2);
      expect(capture.framesAbandoned).toBe(0);
      expect(sum("sourceMissedBefore") + capture.trailingSourceFramesMissed).toBe(capture.sourceFramesMissed);
      expect(sum("recorderSkippedBefore") + capture.trailingFramesSkipped).toBe(capture.framesSkipped);
    });

    it("C: frames accepted but not committed after a failure are abandoned, and their counts move to the trailing totals", async () => {
      const root = new FakeDirectoryHandle("root");
      const { encoder, release } = gatedEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder, now: fixedNow });
      root.injectFault("000001.jpg", "close");
      for (let i = 0; i < 4; i++) recorder.capture(makeFrame(i, { missedSincePrevious: 2 }), perception(i));
      release();
      const result = await recorder.finish();

      const { capture, frames } = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(result.framesCaptured).toBe(1);
      expect(frames).toHaveLength(1);
      expect(capture.framesAbandoned).toBe(3);
      expect(capture.trailingSourceFramesMissed).toBe(6);
      expect(frames[0].sourceMissedBefore + capture.trailingSourceFramesMissed).toBe(capture.sourceFramesMissed);
    });

    it("D: records a consequential finalization failure beside the primary one", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      await flush();
      root.injectFault("000001.jpg", "close");
      root.injectFault("raw-observations.jsonl", "close", new DOMException("disk full", "QuotaExceededError"));
      recorder.capture(makeFrame(1), perception(1));
      const result = await recorder.finish();

      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.failure).toMatchObject({ operation: "close-image", frameIndex: 1 });
      expect(manifest.rawObservations).toBeNull();
      expect(manifest.finalizationFailures).toEqual([{ operation: "close-observations", name: "QuotaExceededError", message: "disk full" }]);
      expect(result.finalizationFailures).toHaveLength(1);
    });

    it("D: a manifest that cannot be written is a failed save, not a partial clip, and its stream is aborted", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      recorder.capture(makeFrame(0), perception(0));
      root.injectFault("manifest.json", "write");
      await expect(recorder.finish()).rejects.toThrow(/write-manifest failed: InvalidStateError.*1 frame was written but the clip has no manifest/);
      expect(fileIn(root, `${recorder.clipName}/manifest.json`).aborts).toBe(1);
    });
  });
});

