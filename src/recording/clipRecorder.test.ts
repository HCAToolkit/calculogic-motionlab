import { describe, expect, it } from "vitest";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import { FakeDirectoryHandle } from "../testSupport/fakeFileSystem";
import { deferred, flush, makeFrame } from "../testSupport/fakes";
import { ClipRecorder, MAX_PENDING_FRAMES } from "./clipRecorder";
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
});
