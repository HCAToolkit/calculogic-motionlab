import { HandMotionQualityCollector, MAX_COLLECTION_FRAMES, type CollectionLimit } from "../diagnostics/hand-motion-quality.logic";
import {
  motionQualityReport,
  type AnalysisRevision,
  type InferenceProvenance,
  type MotionQualityReport,
  type RecordedClipProvenance,
} from "../diagnostics/hand-motion-quality.results";
import { holisticPerceptionFrame } from "../perception/providers/mediapipe/holistic/holistic-perception-frame.logic";
import { checkHolisticRecordedOutput } from "../perception/providers/mediapipe/holistic/holistic-recorded-output.logic";
import { HOLISTIC_SOURCE_FORMAT } from "../perception/providers/mediapipe/holistic/holisticSourceOutput";
import type { ClipManifest } from "../recording/clipFormat";
import { readRecordedObservations } from "../recording/recorded-observations.logic";
import { validateClipManifest } from "../recording/validateClipManifest";
import { HandMotionStage } from "./handMotionStage";

/**
 * Offline motion-quality analysis of one recorded clip (issue #33;
 * docs/ARCHITECTURE.md, "Offline analysis of recorded observations").
 *
 * Coordinates the existing parts and adds no interpretation of its own:
 * the clip reader, the Holistic payload check, the Holistic perception-frame
 * assembly live inference uses, a fresh hand stage and collector, and the
 * session report. Pure: the caller reads the files, hashes text and knows the
 * code revision (scripts/offline-motion-quality.host.ts).
 */

/** The collector's largest limit. A clip with more committed frames is refused, never analysed in part. */
export const OFFLINE_ANALYSIS_LIMIT: CollectionLimit = { maxFrames: MAX_COLLECTION_FRAMES };

export interface RecordedClipInput {
  /** The clip folder's name. */
  readonly name: string;
  readonly manifestText: string;
  /** The whole `raw-observations.jsonl`, including any lines after the committed ones. */
  readonly observationsText: string;
}

export interface OfflineAnalysisContext {
  readonly createdAt: string;
  readonly revision: AnalysisRevision | null;
  /** Hex SHA-256 of a string's UTF-8 encoding. */
  readonly sha256: (text: string) => string;
}

export type OfflineClipResult = { readonly ok: true; readonly report: MotionQualityReport } | { readonly ok: false; readonly error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The recording's original inference, read defensively: the manifest validator checks the provider's id only. */
function inferenceOf(manifest: ClipManifest): InferenceProvenance {
  const ref = manifest.rawObservations!.provider;
  const provenance: unknown = ref.provenance;
  const runtime = isObj(provenance) && isObj(provenance.runtime) ? provenance.runtime : {};
  const asset = isObj(provenance) && isObj(provenance.modelAsset) ? provenance.modelAsset : {};
  const configuration = isObj(provenance) && isObj(provenance.configuration) ? provenance.configuration : {};
  return {
    provider: {
      model: ref.model,
      runtimeVersion: stringOrNull(runtime.version),
      modelSha256: stringOrNull(asset.sha256),
      modelVerification: stringOrNull(asset.verification),
    },
    delegate: stringOrNull(configuration.delegate),
    faceBlendshapes: typeof configuration.outputFaceBlendshapes === "boolean" ? configuration.outputFaceBlendshapes : null,
  };
}

export function analyzeRecordedClip(clip: RecordedClipInput, context: OfflineAnalysisContext): OfflineClipResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(clip.manifestText);
  } catch {
    return { ok: false, error: "manifest.json is not valid JSON." };
  }
  const validation = validateClipManifest(parsed);
  if (!validation.ok) return { ok: false, error: `manifest.json is not a valid clip manifest: ${validation.errors.join(" ")}` };
  const { manifest } = validation;
  if (manifest.rawObservations === null) return { ok: false, error: "the clip has no recorded observations (rawObservations is null)." };
  if (manifest.rawObservations.sourceFormat !== HOLISTIC_SOURCE_FORMAT) {
    return { ok: false, error: `only ${HOLISTIC_SOURCE_FORMAT} observations can be analysed; this clip's are another format.` };
  }
  const committed = manifest.frames.length;
  if (committed > OFFLINE_ANALYSIS_LIMIT.maxFrames) {
    return { ok: false, error: `the clip has ${committed} committed frames, more than the analysis limit of ${OFFLINE_ANALYSIS_LIMIT.maxFrames}; it is not analysed in part.` };
  }

  const read = readRecordedObservations(manifest, clip.observationsText);
  if (!read.ok) return read;

  // A fresh stage and collector per clip: no hold or measurement state crosses a clip boundary.
  const stage = new HandMotionStage();
  const collector = new HandMotionQualityCollector(OFFLINE_ANALYSIS_LIMIT);
  for (const { entry, record } of read.frames) {
    const check = checkHolisticRecordedOutput(record.output);
    if (!check.ok) return { ok: false, error: `observation line ${entry.index + 1} (committed frame ${entry.index}): ${check.error}` };
    const perception = holisticPerceptionFrame(check.output, record.provider, entry, record.inferenceMs);
    collector.add(stage.process(perception), {
      basis: "recorded",
      missedSincePrevious: entry.sourceMissedBefore,
      recorderSkippedSincePrevious: entry.recorderSkippedBefore,
    });
  }

  const originalTimestampBases: Record<string, number> = {};
  for (const entry of manifest.frames) originalTimestampBases[entry.timing.basis] = (originalTimestampBases[entry.timing.basis] ?? 0) + 1;
  const { capture, failure } = manifest;
  const recorded: RecordedClipProvenance = {
    name: clip.name,
    status: manifest.status ?? "complete",
    failure: failure ? { operation: failure.operation, frameIndex: failure.frameIndex ?? null, name: failure.name } : null,
    frames: { committed, analyzed: collector.frames.length },
    excludedObservationLines: read.excludedLines,
    accounting: {
      sourceFramesMissed: capture.sourceFramesMissed,
      framesSkipped: capture.framesSkipped,
      trailingSourceFramesMissed: capture.trailingSourceFramesMissed ?? null,
      trailingFramesSkipped: capture.trailingFramesSkipped ?? null,
      framesAbandoned: capture.framesAbandoned ?? null,
    },
    originalTimestampBases,
    fingerprints: { algorithm: "sha256", manifest: context.sha256(clip.manifestText), committedObservations: context.sha256(read.committedText) },
  };

  return {
    ok: true,
    report: motionQualityReport(collector.frames, {
      createdAt: context.createdAt,
      annotation: { label: clip.name, note: "" },
      provenance: { source: { kind: "recorded-observations", clip: recorded }, inference: inferenceOf(manifest) },
      analysis: { mode: "offline", revision: context.revision, handHold: stage.hold },
      endedBy: "source-ended",
      limit: collector.limit,
    }),
  };
}
