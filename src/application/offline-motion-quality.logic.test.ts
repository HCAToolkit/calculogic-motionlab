import { describe, expect, it } from "vitest";
import { MAX_COLLECTION_FRAMES } from "../diagnostics/hand-motion-quality.logic";
import { POSES, SYNTHETIC_MOTION_SCRIPT, SYNTHETIC_RECORDING_PROVIDER, syntheticClip, type SyntheticClipFrame } from "../testSupport/syntheticHand";
import { analyzeRecordedClip, OFFLINE_ANALYSIS_LIMIT } from "./offline-motion-quality.logic";

/** A stand-in hash: the analysis only needs a deterministic function of the text (the runner's SHA-256 is tested with the runner). */
const sha256 = (text: string) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
};
const context = { createdAt: "2026-01-01T00:00:00.000Z", revision: { commit: "c".repeat(40), modified: false }, sha256 };

const MOTION_SCRIPT = SYNTHETIC_MOTION_SCRIPT;

const analyze = (frames: readonly SyntheticClipFrame[], name = "clip-a", options?: Parameters<typeof syntheticClip>[1]) => {
  const clip = syntheticClip(frames, options);
  return { clip, result: analyzeRecordedClip({ name, manifestText: clip.manifestText, observationsText: clip.observationsText }, context) };
};

describe("analyzeRecordedClip", () => {
  it("reports on the recorded timeline, with the recording's inference apart from the offline analysis", () => {
    const { clip, result } = analyze(MOTION_SCRIPT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { report } = result;
    expect(report).toMatchObject({ version: 2, status: "complete", endedBy: "source-ended", annotation: { label: "clip-a", note: "" } });
    expect(report.frames).toMatchObject({ processed: 40, sourceMissed: 1, recorderSkipped: 0, timestampBases: { recorded: 40 } });
    expect(report.analysis).toEqual({ mode: "offline", revision: context.revision, handHold: { holdMs: 400 } });
    expect(report.provenance!.inference).toEqual({
      provider: { model: SYNTHETIC_RECORDING_PROVIDER.model, runtimeVersion: "1.3.0", modelSha256: "a".repeat(64), modelVerification: "verified" },
      delegate: "GPU",
      faceBlendshapes: false,
    });
    expect(report.provenance!.source).toEqual({
      kind: "recorded-observations",
      clip: {
        name: "clip-a",
        status: "complete",
        failure: null,
        frames: { committed: 40, analyzed: 40 },
        excludedObservationLines: 0,
        accounting: { sourceFramesMissed: 1, framesSkipped: 0, trailingSourceFramesMissed: 0, trailingFramesSkipped: 0, framesAbandoned: 0 },
        originalTimestampBases: { "source-capture": 40 },
        fingerprints: { algorithm: "sha256", manifest: sha256(clip.manifestText), committedObservations: sha256(clip.observationsText) },
      },
    });
    expect(report.hands.left.tracking).toMatchObject({ evaluations: { solved: 29, missing: 11 }, outputs: { held: 8, released: 3 }, releases: 1, reacquisitions: 2 });
    expect(JSON.stringify(report)).not.toMatch(/anglesDeg|"points"|"world"|"x":/);
  });

  it("is deterministic: the same inputs and context give an identical report", () => {
    const first = analyze(MOTION_SCRIPT).result;
    const second = analyze(MOTION_SCRIPT).result;
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("analyses a partial clip over its committed frames and reports the excluded lines and the clip's accounting", () => {
    const { result } = analyze(MOTION_SCRIPT.slice(0, 12), "clip-p", { partialAt: 12, framesAbandoned: 1, trailingLines: ['{"frameIndex":12,"trunc'] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.frames.processed).toBe(12);
    expect(result.report.provenance!.source).toMatchObject({
      clip: {
        status: "partial",
        failure: { operation: "close-image", frameIndex: 12, name: "InvalidStateError" },
        frames: { committed: 12, analyzed: 12 },
        excludedObservationLines: 1,
        accounting: { framesAbandoned: 1 },
      },
    });
  });

  it("keeps recorder omissions apart from source misses, and counts both as missing observations inside a segment", () => {
    const steady = Array.from({ length: 12 }, (_, i) => ({ timestampMs: i * 66, left: POSES.fist }));
    const withOmissions = steady.map((frame, i) => ({
      ...frame,
      timestampMs: frame.timestampMs + (i >= 4 ? 66 : 0) + (i >= 8 ? 132 : 0),
      ...(i === 4 ? { sourceMissedBefore: 1 } : {}),
      ...(i === 8 ? { recorderSkippedBefore: 2 } : {}),
    }));
    const { result } = analyze(withOmissions);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.frames).toMatchObject({ sourceMissed: 1, recorderSkipped: 2 });
    expect(result.report.provenance!.source).toMatchObject({ clip: { accounting: { sourceFramesMissed: 1, framesSkipped: 2 } } });
    const channel = result.report.hands.left.channels["index.PIP.flexion"]!;
    expect(channel).toMatchObject({ segments: 1, intervalsSpanningMissedFrames: 2, missedFramesWithinSegments: 3 });
  });

  it("starts every clip from a fresh hand stage and collector: nothing carries across a clip boundary", () => {
    // Clip B starts without a hand; carried hold state would show it as held.
    const a = Array.from({ length: 5 }, (_, i) => ({ timestampMs: i * 66, left: POSES.fist }));
    const b: SyntheticClipFrame[] = [{ timestampMs: 300 }, { timestampMs: 366 }, { timestampMs: 432, left: POSES.flat }];
    const alone = analyze(b, "clip-b").result;
    analyze(a, "clip-a");
    const after = analyze(b, "clip-b").result;
    expect(after).toEqual(alone);
    expect(alone).toMatchObject({ ok: true, report: { frames: { processed: 3 }, hands: { left: { tracking: { outputs: { released: 2, solved: 1 } } } } } });
  });

  it("refuses, with a clear reason, what it can't analyse faithfully", () => {
    const { clip } = analyze(MOTION_SCRIPT.slice(0, 3));
    const run = (manifestText: string, observationsText = clip.observationsText) => analyzeRecordedClip({ name: "x", manifestText, observationsText }, context);
    const manifest = clip.manifest;
    expect(run("{")).toEqual({ ok: false, error: "manifest.json is not valid JSON." });
    expect(run(JSON.stringify({ ...manifest, version: 1 }))).toMatchObject({ ok: false, error: expect.stringMatching(/not a valid clip manifest/) });
    expect(run(JSON.stringify({ ...manifest, rawObservations: null }))).toMatchObject({ ok: false, error: expect.stringMatching(/no recorded observations/) });
    expect(run(JSON.stringify({ ...manifest, rawObservations: { ...manifest.rawObservations, sourceFormat: "other/v1" } }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/only mediapipe\.holistic-landmarker-result\/v1/),
    });
    const malformed = clip.observationsText.replace('"leftHandLandmarks":[[', '"leftHandLandmarks":[["SECRET",');
    expect(run(clip.manifestText, malformed)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^observation line 1 \(committed frame 0\): output\.leftHandLandmarks\[0\] is not a set of 21 landmarks/),
    });
  });

  it("refuses a clip over the analysis limit instead of analysing part of it", () => {
    expect(OFFLINE_ANALYSIS_LIMIT.maxFrames).toBe(MAX_COLLECTION_FRAMES);
    const { manifest } = syntheticClip([{ timestampMs: 0 }]);
    const entry = manifest.frames[0]!;
    const frames = Array.from({ length: MAX_COLLECTION_FRAMES + 1 }, (_, index) => ({ ...entry, index, timestampMs: index, file: `frames/${String(index).padStart(6, "0")}.jpg` }));
    const result = analyzeRecordedClip({ name: "long", manifestText: JSON.stringify({ ...manifest, frames }), observationsText: "" }, context);
    expect(result).toEqual({
      ok: false,
      error: `the clip has ${MAX_COLLECTION_FRAMES + 1} committed frames, more than the analysis limit of ${MAX_COLLECTION_FRAMES}; it is not analysed in part.`,
    });
  });
});
