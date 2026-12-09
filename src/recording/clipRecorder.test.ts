import { describe, expect, it } from "vitest";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import { FakeDirectoryHandle, type FakeFileHandle } from "../testSupport/fakeFileSystem";
import { deferred, flush, makeFrame } from "../testSupport/fakes";
import { ClipRecorder, MAX_PENDING_FRAMES, PERSISTENCE_SLOTS, RecordingWriteError } from "./clipRecorder";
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

/**
 * Encoder controlled per source frame: each frame's encoding waits until the
 * test releases or fails it, so images can finish in any order. Records the
 * order encodings started and the most running at once.
 */
function perFrameEncoder(autoRelease: (sourceIndex: number) => boolean = () => false) {
  const gates = new Map<number, ReturnType<typeof deferred<void>>>();
  const gate = (i: number) => gates.get(i) ?? (gates.set(i, deferred<void>()), gates.get(i)!);
  const started: number[] = [];
  let running = 0;
  let peakRunning = 0;
  const encoder: FrameEncoder = (frame) => async () => {
    started.push(frame.index);
    peakRunning = Math.max(peakRunning, ++running);
    try {
      if (!autoRelease(frame.index)) await gate(frame.index).promise;
      return new Blob([`jpeg ${frame.index}`]);
    } finally {
      running--;
    }
  };
  return {
    encoder,
    started,
    peakRunning: () => peakRunning,
    release: (...indices: number[]) => indices.forEach((i) => gate(i).resolve()),
    reject: (i: number, error: Error = new Error(`encoder lost frame ${i}`)) => gate(i).reject(error),
  };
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
    expect(manifest.capture.persistenceSlots).toBe(PERSISTENCE_SLOTS);
    for (const frame of manifest.frames) expect(frame.recording.commitWaitMs).toBeGreaterThanOrEqual(0);
  });

  it("measures a frame's wait for a persistence slot, and its wait to commit behind earlier frames", async () => {
    const root = new FakeDirectoryHandle("root");
    let t = 0;
    const clock = () => (t += 1);
    const gated = perFrameEncoder();
    const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow, clock });
    for (let i = 0; i <= PERSISTENCE_SLOTS; i++) recorder.capture(makeFrame(i), perception(i));
    gated.release(...Array.from({ length: PERSISTENCE_SLOTS }, (_, i) => i + 1)); // frame 0 holds; frames 1-3 persist, frame 4 gets a slot
    await flush();
    gated.release(0);
    await recorder.finish();

    const { frames } = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
    const slotWait = frames.map((f: { recording: { queueWaitMs: number } }) => f.recording.queueWaitMs);
    // The frame past the slots waited for one; the first frames started at once.
    expect(slotWait[PERSISTENCE_SLOTS]).toBeGreaterThan(Math.max(...slotWait.slice(0, PERSISTENCE_SLOTS)));
    // Frame 1 finished long before frame 0, and waited to commit after it.
    expect(frames[1].recording.commitWaitMs).toBeGreaterThan(frames[0].recording.commitWaitMs);
  });

  describe("concurrent persistence", () => {
    const observationLines = async (root: FakeDirectoryHandle, clipName: string) =>
      (await root.readText(`${clipName}/raw-observations.jsonl`)).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const imageFiles = (root: FakeDirectoryHandle, clipName: string) => {
      const frames = (root.entries.get(clipName) as FakeDirectoryHandle).entries.get("frames") as FakeDirectoryHandle | undefined;
      return frames ? [...frames.entries.keys()].sort() : [];
    };

    it("persists at most PERSISTENCE_SLOTS images at once, started in capture order", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 10; i++) recorder.capture(makeFrame(i), perception(i));
      await flush();
      expect(gated.started).toEqual([0, 1, 2, 3]);

      gated.release(2); // a slot frees up: the next frame in capture order starts
      await flush();
      expect(gated.started).toEqual([0, 1, 2, 3, 4]);

      gated.release(...Array.from({ length: 10 }, (_, i) => i));
      await recorder.finish();
      expect(gated.started).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(gated.peakRunning()).toBe(PERSISTENCE_SLOTS);
    });

    it("commits frames in capture order when their images finish out of order", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 4; i++) recorder.capture(makeFrame(i), perception(i));
      gated.release(3, 1, 2);
      await flush();
      // Three images are on disk, but nothing commits before frame 0.
      expect(imageFiles(root, recorder.clipName)).toEqual(["000001.jpg", "000002.jpg", "000003.jpg"]);
      expect(await observationLines(root, recorder.clipName)).toEqual([]); // not closed yet: nothing written reaches the file
      expect(recorder.progress.pendingWrites).toBe(4);

      gated.release(0);
      const result = await recorder.finish();
      expect(result).toMatchObject({ status: "complete", framesCaptured: 4 });
      expect((await observationLines(root, recorder.clipName)).map((line) => line.frameIndex)).toEqual([0, 1, 2, 3]);
    });

    it("keeps each observation with its own frame, whatever order the images finish in", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      const source = [40, 41, 42, 43, 44, 45];
      for (const i of source) recorder.capture(makeFrame(i), perception(i));
      gated.release(45, 43, 44);
      await flush();
      gated.release(42, 41, 40);
      await recorder.finish();

      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      const lines = await observationLines(root, recorder.clipName);
      expect(lines).toHaveLength(source.length);
      manifest.frames.forEach((frame: { index: number; timestampMs: number; file: string }, n: number) => {
        expect(frame.index).toBe(n);
        expect(lines[n]).toMatchObject({ frameIndex: n, timestampMs: frame.timestampMs, output: { index: source[n] } });
      });
      // Each image holds the pixels of the frame its manifest entry names.
      for (const [n, frame] of manifest.frames.entries()) {
        expect(await root.readText(`${recorder.clipName}/${frame.file}`)).toBe(`jpeg ${source[n]}`);
      }
    });

    it("counts frames persisted but not yet committed against the backlog bound", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder((i) => i !== 0); // frame 0 holds; every later frame persists at once
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < MAX_PENDING_FRAMES; i++) {
        recorder.capture(makeFrame(i), perception(i));
        await flush();
      }
      // Frames 1.. are on disk, but none can commit before frame 0, so the backlog is full.
      expect(imageFiles(root, recorder.clipName)).toHaveLength(MAX_PENDING_FRAMES - 1);
      expect(recorder.progress.pendingWrites).toBe(MAX_PENDING_FRAMES);
      recorder.capture(makeFrame(100), perception(100));
      recorder.capture(makeFrame(101), perception(101));
      expect(recorder.progress).toMatchObject({ framesCaptured: MAX_PENDING_FRAMES, framesSkipped: 2 });

      gated.release(0);
      await flush();
      expect(recorder.progress.pendingWrites).toBe(0);
      recorder.capture(makeFrame(102), perception(102)); // room again
      const result = await recorder.finish();
      expect(result.framesCaptured).toBe(MAX_PENDING_FRAMES + 1);
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(manifest.capture).toMatchObject({ peakPendingWrites: MAX_PENDING_FRAMES, framesSkipped: 2, framesAbandoned: 0 });
      expect(manifest.frames.at(-1).recorderSkippedBefore).toBe(2);
    });

    it("stops at the lowest failing frame, whichever failure completes first", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 4; i++) recorder.capture(makeFrame(i), perception(i));
      gated.reject(2);
      await flush();
      expect(() => recorder.capture(makeFrame(4), perception(4))).toThrow(/encode-image \(frame 2\) failed/);
      gated.reject(1); // an earlier frame fails later: the committed frames now end at 1
      gated.release(0, 3);
      const result = await recorder.finish();

      expect(result).toMatchObject({ status: "partial", framesCaptured: 1, failure: { operation: "encode-image", frameIndex: 1 } });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.failure).toMatchObject({ operation: "encode-image", frameIndex: 1 });
      expect(manifest.capture.framesAbandoned).toBe(3);
      expect(manifest.frames.map((f: { file: string }) => f.file)).toEqual(["frames/000000.jpg"]);
      // Frame 3 was persisted completely, past the failure: removed, since the clip doesn't include it.
      expect(imageFiles(root, recorder.clipName)).toEqual(["000000.jpg"]);
      expect((await observationLines(root, recorder.clipName)).map((line) => line.frameIndex)).toEqual([0]);
    });

    it("after a failure starts no more frames, and still commits the earlier frames in flight", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      root.injectFault("000003.jpg", "close");
      for (let i = 0; i < 8; i++) recorder.capture(makeFrame(i), perception(i));
      gated.release(3);
      await flush();
      // Frame 3's close failed while 0-2 were still encoding, and 4-7 were queued.
      expect(() => recorder.capture(makeFrame(8), perception(8))).toThrow(/close-image \(frame 3\) failed/);
      gated.release(0, 1, 2, 4, 5, 6, 7);
      const result = await recorder.finish();

      expect(gated.started).toEqual([0, 1, 2, 3]);
      expect(result).toMatchObject({ status: "partial", framesCaptured: 3, failure: { operation: "close-image", frameIndex: 3 } });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(manifest.capture.framesAbandoned).toBe(5);
      expect(imageFiles(root, recorder.clipName)).toEqual(["000000.jpg", "000001.jpg", "000002.jpg"]);
      expect((await observationLines(root, recorder.clipName)).map((line) => line.frameIndex)).toEqual([0, 1, 2]);
    });

    it("finish() waits for images still persisting and commits them before writing the manifest", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 7; i++) recorder.capture(makeFrame(i), perception(i));
      let finished = false;
      const finishing = recorder.finish().then((result) => ((finished = true), result));
      recorder.capture(makeFrame(7), perception(7)); // stopped: ignored
      gated.release(6, 5, 4, 3, 2, 1);
      await flush();
      expect(finished).toBe(false);
      expect(root.entries.get(recorder.clipName) instanceof FakeDirectoryHandle && (root.entries.get(recorder.clipName) as FakeDirectoryHandle).entries.has("manifest.json")).toBe(false);

      gated.release(0);
      const result = await finishing;
      expect(result).toMatchObject({ status: "complete", framesCaptured: 7, pendingWrites: 0 });
      expect((await observationLines(root, recorder.clipName)).map((line) => line.frameIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    it("abort() starts no more frames, settles those in flight, then removes the folder", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 7; i++) recorder.capture(makeFrame(i), perception(i));
      let aborted = false;
      const aborting = recorder.abort().then(() => (aborted = true));
      gated.release(1, 2);
      await flush();
      expect(aborted).toBe(false);
      expect(root.entries.has(recorder.clipName)).toBe(true);

      gated.release(0, 3, 4, 5, 6);
      await aborting;
      expect(gated.started).toEqual([0, 1, 2, 3]);
      expect(root.entries.has(recorder.clipName)).toBe(false);
      expect(recorder.progress.pendingWrites).toBe(0);
    });

    it("releases each raw observation once its frame is committed or dropped", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder();
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      for (let i = 0; i < 6; i++) recorder.capture(makeFrame(i), perception(i));
      expect(recorder.retainedObservations).toBe(6);
      gated.release(0, 1);
      await flush();
      // Committed frames keep their manifest entry, not their provider output.
      expect(recorder.retainedObservations).toBe(4);

      gated.reject(3); // frame 3 fails: 3, 4 and 5 are dropped; frame 2 still commits
      await flush();
      gated.release(2, 4, 5);
      const result = await recorder.finish();
      expect(result.framesCaptured).toBe(3);
      expect(recorder.retainedObservations).toBe(0);
      expect(recorder.progress.pendingWrites).toBe(0);
    });

    it("abort() during an active observation write lets that commit settle once, and counts each frame out once", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      const releaseWrite = root.holdNext("raw-observations.jsonl", "write");
      recorder.capture(makeFrame(0), perception(0));
      recorder.capture(makeFrame(1), perception(1));
      await flush();
      // Frame 0's observation line is being written; frame 1 is persisted and waits behind it.
      expect(recorder.progress.pendingWrites).toBe(2);

      let aborted = false;
      const aborting = recorder.abort().then(() => (aborted = true));
      await flush();
      expect(aborted).toBe(false);
      // Frame 1 is dropped; frame 0 still belongs to its active commit.
      expect(recorder.progress.pendingWrites).toBe(1);

      releaseWrite();
      await aborting;
      expect(recorder.progress.pendingWrites).toBe(0);
      expect(recorder.retainedObservations).toBe(0);
      expect(root.entries.has(recorder.clipName)).toBe(false);
    });

    it("an observation that can't be serialized fails its frame as write-observation, and keeps the earlier frames", async () => {
      const root = new FakeDirectoryHandle("root");
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: instantEncoder, now: fixedNow });
      const circular: Record<string, unknown> = { index: 2 };
      circular.self = circular;
      recorder.capture(makeFrame(0), perception(0));
      recorder.capture(makeFrame(1), perception(1));
      recorder.capture(makeFrame(2), { ...perception(2), source: { format: "fake", output: circular } });
      recorder.capture(makeFrame(3), perception(3));
      await flush();
      expect(() => recorder.capture(makeFrame(4), perception(4))).toThrow(/write-observation \(frame 2\) failed: TypeError/);
      const result = await recorder.finish();

      expect(result).toMatchObject({ status: "partial", framesCaptured: 2, pendingWrites: 0, failure: { operation: "write-observation", frameIndex: 2, name: "TypeError" } });
      expect(recorder.retainedObservations).toBe(0);
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(validateClipManifest(manifest).ok).toBe(true);
      expect(manifest.capture.framesAbandoned).toBe(2);
      expect((await observationLines(root, recorder.clipName)).map((line) => line.frameIndex)).toEqual([0, 1]);
      expect(imageFiles(root, recorder.clipName)).toEqual(["000000.jpg", "000001.jpg"]);
    });

    it("recovers a replayable partial clip after concurrent failures: every listed frame has its image and its observation", async () => {
      const root = new FakeDirectoryHandle("root");
      const gated = perFrameEncoder((i) => i < 6); // frames 0-5 persist at once; 6-9 are held
      const recorder = await ClipRecorder.create(root.asHandle(), { encoder: gated.encoder, now: fixedNow });
      root.injectFault("000007.jpg", "write");
      for (let i = 0; i < 10; i++) {
        recorder.capture(makeFrame(i, { missedSincePrevious: i % 2 }), perception(i));
        await flush();
      }
      gated.release(7, 8, 9);
      await flush();
      gated.reject(6);
      const result = await recorder.finish();

      expect(result).toMatchObject({ status: "partial", framesCaptured: 6, failure: { operation: "encode-image", frameIndex: 6 } });
      const manifest = JSON.parse(await root.readText(`${recorder.clipName}/manifest.json`));
      expect(validateClipManifest(manifest)).toMatchObject({ ok: true });
      const lines = await observationLines(root, recorder.clipName);
      expect(lines.map((line) => line.frameIndex)).toEqual(manifest.frames.map((f: { index: number }) => f.index));
      for (const frame of manifest.frames) expect(await root.readText(`${recorder.clipName}/${frame.file}`)).toBe(`jpeg ${frame.index}`);
      expect(imageFiles(root, recorder.clipName)).toEqual(manifest.frames.map((f: { file: string }) => f.file.slice("frames/".length)));
      expect(manifest.capture.framesAbandoned).toBe(4);
      // Misses carried by abandoned frames move to the trailing count, so the totals still reconcile.
      const sum = manifest.frames.reduce((total: number, f: { sourceMissedBefore: number }) => total + f.sourceMissedBefore, 0);
      expect(sum + manifest.capture.trailingSourceFramesMissed).toBe(manifest.capture.sourceFramesMissed);
    });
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

