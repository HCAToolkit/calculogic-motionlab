import { describe, expect, it } from "vitest";
import { MAX_COLLECTION_FRAMES } from "../diagnostics/hand-motion-quality.logic";
import { POSES, SYNTHETIC_MOTION_SCRIPT, SYNTHETIC_RECORDING_PROVIDER, syntheticClip, type SyntheticClipFrame } from "../testSupport/syntheticHand";
import {
  analyzeRecordedClip,
  MAX_OBSERVATION_BYTES_PER_LINE,
  MAX_OBSERVATION_FILE_BYTES,
  observationByteLimit,
  OFFLINE_ANALYSIS_LIMIT,
  prepareRecordedClip,
} from "./offline-motion-quality.logic";

/** A stand-in hash: the analysis only needs a deterministic function of the text (the runner's SHA-256 is tested with the runner). */
const sha256 = (text: string) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
};
const context = { createdAt: "2026-01-01T00:00:00.000Z", revision: { commit: "c".repeat(40), modified: false }, sha256 };

const MOTION_SCRIPT = SYNTHETIC_MOTION_SCRIPT;

/** Both steps, as the runner takes them. */
const analyzeText = (name: string, manifestText: string, observationsText: string) => {
  const prepared = prepareRecordedClip(name, manifestText);
  return prepared.ok ? analyzeRecordedClip(prepared.clip, observationsText, context) : prepared;
};

const analyze = (frames: readonly SyntheticClipFrame[], name = "clip-a", options?: Parameters<typeof syntheticClip>[1]) => {
  const clip = syntheticClip(frames, options);
  return { clip, result: analyzeText(name, clip.manifestText, clip.observationsText) };
};

/** A clip whose manifest and every record name the same provider, valid or not. */
const withProvider = (provider: unknown, frames: readonly SyntheticClipFrame[] = MOTION_SCRIPT.slice(0, 3)) => {
  const clip = syntheticClip(frames);
  const manifest = { ...clip.manifest, rawObservations: { ...clip.manifest.rawObservations!, provider } };
  const observations = clip.observationsText
    .split("\n")
    .filter(Boolean)
    .map((line) => `${JSON.stringify({ ...JSON.parse(line), provider })}\n`)
    .join("");
  return { manifestText: JSON.stringify(manifest), observationsText: observations };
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
    // The recording's provider description, whole and once: identity, runtime, model asset and inference configuration.
    expect(report.provenance!.inference).toEqual({
      provider: { id: "mediapipe.holistic", model: SYNTHETIC_RECORDING_PROVIDER.model },
      provenance: SYNTHETIC_RECORDING_PROVIDER.provenance,
    });
    expect(report.provenance!.source).toEqual({
      kind: "recorded-observations",
      clip: {
        name: "clip-a",
        status: "complete",
        capture: { kind: "camera", width: 640, height: 360 },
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
    const run = (manifestText: string, observationsText = clip.observationsText) => analyzeText("x", manifestText, observationsText);
    const manifest = clip.manifest;
    expect(run("{")).toEqual({ ok: false, error: "manifest.json is not valid JSON." });
    expect(run(JSON.stringify({ ...manifest, version: 1 }))).toMatchObject({ ok: false, error: expect.stringMatching(/version this build doesn't read/) });
    expect(run(JSON.stringify({ ...manifest, createdAt: 5 }))).toMatchObject({ ok: false, error: expect.stringMatching(/not a valid clip manifest: createdAt/) });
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
    // Refused from the manifest alone, before any observation is loaded.
    const result = prepareRecordedClip("long", JSON.stringify({ ...manifest, frames }));
    expect(result).toEqual({
      ok: false,
      error: `the clip has ${MAX_COLLECTION_FRAMES + 1} committed frames, more than the analysis limit of ${MAX_COLLECTION_FRAMES}; it is not analysed in part.`,
    });
  });

  it("refuses manifest format and version mismatches without repeating the supplied values", () => {
    const { manifest } = syntheticClip(MOTION_SCRIPT.slice(0, 1));
    const MARKER = "PRIVATE-MARKER-c0ffee";
    const cases = [
      { ...manifest, format: MARKER },
      { ...manifest, format: { nested: MARKER } },
      { ...manifest, version: MARKER },
      { ...manifest, version: [MARKER] },
      [MARKER],
      MARKER,
    ];
    for (const value of cases) {
      const result = prepareRecordedClip("x", JSON.stringify(value));
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(MARKER);
    }
    expect(prepareRecordedClip("x", JSON.stringify({ ...manifest, format: MARKER }))).toEqual({
      ok: false,
      error: "manifest.json is not a MotionLab clip manifest (its format field).",
    });
    // The validator's other messages name fields, not values.
    const other = prepareRecordedClip("x", JSON.stringify({ ...manifest, createdAt: MARKER, source: MARKER, frameEncoding: MARKER, capture: MARKER, frames: MARKER }));
    expect(other.ok).toBe(false);
    expect(JSON.stringify(other)).not.toContain(MARKER);
  });

  it("refuses a provider description that is invalid, even when the manifest and every record agree on it", () => {
    const valid = SYNTHETIC_RECORDING_PROVIDER;
    const asset = valid.provenance!.modelAsset;
    const invalid: [unknown, RegExp][] = [
      [{ ...valid, id: "" }, /has no id/],
      [{ ...valid, id: 7 }, /rawObservations must be null/], // the manifest validator already requires a text id
      [{ id: valid.id }, /has no model/],
      [{ ...valid, provenance: "PRIVATE-MARKER" }, /provenance is not an object/],
      [{ ...valid, provenance: { ...valid.provenance, runtime: { name: "x" } } }, /runtime needs a name and a version/],
      [{ ...valid, provenance: { ...valid.provenance, modelAsset: { ...asset, sha256: "PRIVATE-MARKER" } } }, /needs a url, a SHA-256 hash and a byte length/],
      [{ ...valid, provenance: { ...valid.provenance, modelAsset: { ...asset, verification: "PRIVATE-MARKER" } } }, /not a known verification/],
      [{ ...valid, provenance: { ...valid.provenance, modelAsset: { ...asset, expectedSha256: "b".repeat(64) } } }, /marked verified but its hash isn't the expected one/],
      [{ ...valid, provenance: { ...valid.provenance, configuration: { delegate: { secret: "PRIVATE-MARKER" } } } }, /configuration must hold only/],
    ];
    for (const [provider, reason] of invalid) {
      const clip = withProvider(provider);
      const result = analyzeText("x", clip.manifestText, clip.observationsText);
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(reason) });
      expect(JSON.stringify(result)).not.toContain("PRIVATE-MARKER");
    }
  });

  it("refuses observations in Holistic's format that name another provider, even when manifest and records agree", () => {
    const clip = withProvider({ ...SYNTHETIC_RECORDING_PROVIDER, id: "other.provider" });
    expect(analyzeText("x", clip.manifestText, clip.observationsText)).toEqual({
      ok: false,
      error: "the observations are in Holistic's format but name another provider; only mediapipe.holistic is interpreted as Holistic.",
    });
  });

  it("keeps an absent provenance unknown instead of refusing the clip", () => {
    const { id, model } = SYNTHETIC_RECORDING_PROVIDER;
    const clip = withProvider({ id, model });
    const result = analyzeText("x", clip.manifestText, clip.observationsText);
    expect(result).toMatchObject({ ok: true, report: { provenance: { inference: { provider: { id, model }, provenance: null } } } });
  });

  it("sets the clip's observation-file size limit from its manifest, under the string-length cap", () => {
    const prepare = (frames: number, maxPendingFrames = 20) => {
      const { manifest } = syntheticClip([{ timestampMs: 0 }]);
      const entry = manifest.frames[0]!;
      const entries = Array.from({ length: frames }, (_, index) => ({ ...entry, index, timestampMs: index, file: `frames/${String(index).padStart(6, "0")}.jpg` }));
      const prepared = prepareRecordedClip("x", JSON.stringify({ ...manifest, capture: { ...manifest.capture, maxPendingFrames }, frames: entries }));
      if (!prepared.ok) throw new Error(prepared.error);
      return observationByteLimit(prepared.clip);
    };
    expect(prepare(3)).toBe(23 * MAX_OBSERVATION_BYTES_PER_LINE);
    expect(prepare(MAX_COLLECTION_FRAMES)).toBe(MAX_OBSERVATION_FILE_BYTES);
    expect(MAX_OBSERVATION_FILE_BYTES).toBeLessThan(0x1fffffe8);
  });
});
