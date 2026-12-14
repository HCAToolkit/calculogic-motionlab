import { HandMotionQualityCollector, MAX_COLLECTION_FRAMES, type CollectionLimit } from "../diagnostics/hand-motion-quality.logic";
import {
  motionQualityReport,
  type AnalysisRevision,
  type MotionQualityProvenance,
  type MotionQualityReport,
  type RecordedClipProvenance,
} from "../diagnostics/hand-motion-quality.results";
import type { ProviderRef } from "../perception/observations/landmarkObservations";
import { checkProviderRef } from "../perception/observations/provider-reference.logic";
import { holisticPerceptionFrame } from "../perception/providers/mediapipe/holistic/holistic-perception-frame.logic";
import { checkHolisticRecordedOutput, holisticRecordingProblem } from "../perception/providers/mediapipe/holistic/holistic-recorded-output.logic";
import { CLIP_FORMAT, CLIP_FORMAT_VERSION, type ClipManifest } from "../recording/clipFormat";
import { readRecordedObservations } from "../recording/recorded-observations.logic";
import { validateClipManifest } from "../recording/validateClipManifest";
import type { HandHoldOptions } from "../motion/hand/tracking/handHoldPolicy";
import { HandMotionStage, type HandMotionSnapshot } from "./handMotionStage";

/**
 * Offline motion-quality analysis of one recorded clip (issue #33;
 * docs/ARCHITECTURE.md, "Offline analysis of recorded observations").
 *
 * Coordinates the existing parts and adds no interpretation of its own:
 * the clip reader, the provider checks, the Holistic payload check, the
 * Holistic perception-frame assembly live inference uses, a fresh hand stage
 * and collector, and the session report. Pure: the caller reads the files,
 * hashes text and knows the code revision (scripts/offline-motion-quality.host.ts).
 *
 * Two steps, so that the caller can refuse a clip before loading its
 * observations: prepareRecordedClip checks the manifest alone and sets the
 * size the observation file may have; analyzeRecordedClip reads the
 * observations and measures.
 *
 * Errors are privacy-safe: they name files, lines and fields, never values
 * read from the clip.
 */

/** The collector's largest limit. A clip with more committed frames is refused, never analysed in part. */
export const OFFLINE_ANALYSIS_LIMIT: CollectionLimit = { maxFrames: MAX_COLLECTION_FRAMES };

/** The largest manifest read. About 0.7 KB per frame in real clips, so far above the frame limit's manifests. */
export const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;

/**
 * Observation-file size policy. A Holistic line with a face mesh is about
 * 61 KB in real clips; this allows four times that per line, for the
 * committed frames and the most frames that can have been outstanding
 * (whose lines can follow the committed ones in a partial clip). The file is
 * read as one string, so it is also capped under JavaScript's string length
 * limit (about 512 MiB): with a face mesh that is about 8,600 frames, below
 * the frame limit. Larger clips are refused, never truncated. This bounds
 * the input's size, not the heap the analysis uses (parsing and keeping the
 * observations take more), so it guarantees no processing capacity.
 */
export const MAX_OBSERVATION_BYTES_PER_LINE = 256 * 1024;
export const MAX_OBSERVATION_FILE_BYTES = 500 * 1024 * 1024;

/** A clip whose manifest passed every check that doesn't need its observations. */
export interface PreparedClip {
  readonly name: string;
  readonly manifestText: string;
  readonly manifest: ClipManifest;
  /** The recording's provider, checked: a valid description, compatible with Holistic. */
  readonly provider: ProviderRef;
}

export interface OfflineAnalysisContext {
  readonly createdAt: string;
  readonly revision: AnalysisRevision | null;
  /** Hex SHA-256 of a string's UTF-8 encoding. */
  readonly sha256: (text: string) => string;
}

export type PrepareResult = { readonly ok: true; readonly clip: PreparedClip } | { readonly ok: false; readonly error: string };
export type OfflineClipResult = { readonly ok: true; readonly report: MotionQualityReport } | { readonly ok: false; readonly error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The manifest validator's own messages are kept for replay. Its format and
 * version refusals quote the supplied value, so here they get fixed text; its
 * other messages name fields and expected values only (a planted-marker test
 * holds them to that).
 */
function manifestProblem(parsed: unknown, errors: readonly string[]): string {
  if (!isObj(parsed) || parsed.format !== CLIP_FORMAT) return "manifest.json is not a MotionLab clip manifest (its format field).";
  if (parsed.version !== CLIP_FORMAT_VERSION) return `manifest.json is a clip format version this build doesn't read (it reads version ${CLIP_FORMAT_VERSION}).`;
  return `manifest.json is not a valid clip manifest: ${errors.join(" ")}`;
}

export function prepareRecordedClip(name: string, manifestText: string): PrepareResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch {
    return { ok: false, error: "manifest.json is not valid JSON." };
  }
  const validation = validateClipManifest(parsed);
  if (!validation.ok) return { ok: false, error: manifestProblem(parsed, validation.errors) };
  const { manifest } = validation;
  if (manifest.rawObservations === null) return { ok: false, error: "the clip has no recorded observations (rawObservations is null)." };
  const provider = checkProviderRef(manifest.rawObservations.provider);
  if (!provider.ok) return { ok: false, error: `manifest.json: ${provider.error}` };
  const incompatible = holisticRecordingProblem(provider.ref, manifest.rawObservations.sourceFormat);
  if (incompatible) return { ok: false, error: incompatible };
  const committed = manifest.frames.length;
  if (committed > OFFLINE_ANALYSIS_LIMIT.maxFrames) {
    return { ok: false, error: `the clip has ${committed} committed frames, more than the analysis limit of ${OFFLINE_ANALYSIS_LIMIT.maxFrames}; it is not analysed in part.` };
  }
  return { ok: true, clip: { name, manifestText, manifest, provider: provider.ref } };
}

/** The largest observation file this clip may have (see MAX_OBSERVATION_BYTES_PER_LINE). */
export function observationByteLimit(clip: PreparedClip): number {
  const lines = clip.manifest.frames.length + clip.manifest.capture.maxPendingFrames;
  return Math.min(MAX_OBSERVATION_FILE_BYTES, lines * MAX_OBSERVATION_BYTES_PER_LINE);
}

/** One replayed frame: the hand stage's snapshot and the frame's accounting. */
export interface ReplayedFrame {
  readonly snapshot: HandMotionSnapshot;
  readonly missedSincePrevious: number;
  readonly recorderSkippedSincePrevious: number;
}

/** What a replay leaves for provenance once its frames have been visited. */
export interface ReplayedClip {
  readonly frames: number;
  readonly handHold: HandHoldOptions;
  readonly excludedObservationLines: number;
  readonly committedObservationsText: string;
}

/**
 * Reads the committed observations and replays them through the Holistic
 * perception-frame assembly and a fresh hand stage: no hold state crosses a
 * clip boundary. Shared by every offline analysis, so they all measure the
 * same solved sequence. Each frame is handed to `visit` and not kept here:
 * what is retained is the caller's choice (the motion-quality analysis keeps
 * only its collector's derived angles).
 */
export function replayRecordedClip(
  clip: PreparedClip,
  observationsText: string,
  visit: (frame: ReplayedFrame) => void,
): { readonly ok: true; readonly replay: ReplayedClip } | { readonly ok: false; readonly error: string } {
  // Every record's provider equals the manifest's (checked above), so the records' provider is valid and Holistic's too.
  const read = readRecordedObservations(clip.manifest, observationsText);
  if (!read.ok) return read;
  const stage = new HandMotionStage();
  let frames = 0;
  for (const { entry, record } of read.frames) {
    const check = checkHolisticRecordedOutput(record.output);
    if (!check.ok) return { ok: false, error: `observation line ${entry.index + 1} (committed frame ${entry.index}): ${check.error}` };
    const perception = holisticPerceptionFrame(check.output, clip.provider, entry, record.inferenceMs);
    visit({ snapshot: stage.process(perception), missedSincePrevious: entry.sourceMissedBefore, recorderSkippedSincePrevious: entry.recorderSkippedBefore });
    frames++;
  }
  return { ok: true, replay: { frames, handHold: stage.hold, excludedObservationLines: read.excludedLines, committedObservationsText: read.committedText } };
}

/** The recorded clip's provenance and the recording's inference, for any offline report on it. */
export function recordedClipProvenance(
  clip: PreparedClip,
  replay: ReplayedClip,
  analyzedFrames: number,
  sha256: (text: string) => string,
): MotionQualityProvenance {
  const { manifest } = clip;
  const originalTimestampBases: Record<string, number> = {};
  for (const entry of manifest.frames) originalTimestampBases[entry.timing.basis] = (originalTimestampBases[entry.timing.basis] ?? 0) + 1;
  const { capture, failure } = manifest;
  const recorded: RecordedClipProvenance = {
    name: clip.name,
    status: manifest.status ?? "complete",
    capture: manifest.source,
    failure: failure ? { operation: failure.operation, frameIndex: failure.frameIndex ?? null, name: failure.name } : null,
    frames: { committed: manifest.frames.length, analyzed: analyzedFrames },
    excludedObservationLines: replay.excludedObservationLines,
    accounting: {
      sourceFramesMissed: capture.sourceFramesMissed,
      framesSkipped: capture.framesSkipped,
      trailingSourceFramesMissed: capture.trailingSourceFramesMissed ?? null,
      trailingFramesSkipped: capture.trailingFramesSkipped ?? null,
      framesAbandoned: capture.framesAbandoned ?? null,
    },
    originalTimestampBases,
    fingerprints: { algorithm: "sha256", manifest: sha256(clip.manifestText), committedObservations: sha256(replay.committedObservationsText) },
  };
  return {
    source: { kind: "recorded-observations", clip: recorded },
    inference: { provider: { id: clip.provider.id, model: clip.provider.model }, provenance: clip.provider.provenance ?? null },
  };
}

/** `observationsText`: the whole `raw-observations.jsonl`, including any lines after the committed ones. */
export function analyzeRecordedClip(clip: PreparedClip, observationsText: string, context: OfflineAnalysisContext): OfflineClipResult {
  // A fresh collector per clip: no measurement state crosses a clip boundary.
  const collector = new HandMotionQualityCollector(OFFLINE_ANALYSIS_LIMIT);
  const replayed = replayRecordedClip(clip, observationsText, (frame) => {
    collector.add(frame.snapshot, {
      basis: "recorded",
      missedSincePrevious: frame.missedSincePrevious,
      recorderSkippedSincePrevious: frame.recorderSkippedSincePrevious,
    });
  });
  if (!replayed.ok) return replayed;
  const { replay } = replayed;

  return {
    ok: true,
    report: motionQualityReport(collector.frames, {
      createdAt: context.createdAt,
      annotation: { label: clip.name, note: "" },
      provenance: recordedClipProvenance(clip, replay, collector.frames.length, context.sha256),
      analysis: { mode: "offline", revision: context.revision, handHold: replay.handHold },
      endedBy: "source-ended",
      limit: collector.limit,
    }),
  };
}
