import { CLIP_FILES, CLIP_FORMAT, CLIP_FORMAT_VERSION, frameFileName, type ClipManifest } from "./clipFormat";

export type ManifestValidation =
  | { readonly ok: true; readonly manifest: ClipManifest }
  | { readonly ok: false; readonly errors: readonly string[] };

const MAX_ERRORS = 20;
const BASES = new Set(["source-capture", "callback-arrival"]);
const STATUSES = new Set(["complete", "partial"]);
const OPERATIONS = new Set(["encode-image", "open-image", "write-image", "close-image", "write-observation", "close-observations"]);
const TIMING_FIELDS = ["copyMs", "queueWaitMs", "encodeMs", "imageOpenMs", "imageWriteMs", "imageCloseMs", "observationWriteMs"] as const;
const isDuration = (v: unknown): v is number => isFiniteNumber(v) && v >= 0;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * Checks a parsed manifest.json against the v2 clip format before replay
 * trusts it. Bounded: reports at most 20 problems.
 */
export function validateClipManifest(value: unknown): ManifestValidation {
  const errors: string[] = [];
  const fail = (message: string) => {
    if (errors.length < MAX_ERRORS) errors.push(message);
  };

  if (!isObj(value)) return { ok: false, errors: ["manifest.json is not a JSON object."] };
  if (value.format !== CLIP_FORMAT) return { ok: false, errors: [`Not a MotionLab clip (format is ${JSON.stringify(value.format)}).`] };
  if (value.version !== CLIP_FORMAT_VERSION) {
    return { ok: false, errors: [`Clip format version ${JSON.stringify(value.version)} is not supported; this build reads version ${CLIP_FORMAT_VERSION}. Re-record the clip.`] };
  }

  if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) fail("createdAt must be an ISO date string.");

  const source = value.source;
  if (!isObj(source) || source.kind !== "camera" || !isCount(source.width) || !isCount(source.height) || source.width === 0 || source.height === 0) {
    fail("source must be { kind: \"camera\", width, height } with positive integer size.");
  }

  const encoding = value.frameEncoding;
  if (!isObj(encoding) || encoding.mimeType !== "image/jpeg" || !isFiniteNumber(encoding.quality)) {
    fail("frameEncoding must be { mimeType: \"image/jpeg\", quality }.");
  }

  const raw = value.rawObservations;
  if (raw !== null) {
    if (!isObj(raw) || raw.file !== CLIP_FILES.rawObservations || typeof raw.sourceFormat !== "string" || !isObj(raw.provider) || typeof raw.provider.id !== "string") {
      fail(`rawObservations must be null or { file: "${CLIP_FILES.rawObservations}", provider, sourceFormat }.`);
    }
  }

  const capture = value.capture;
  if (!isObj(capture) || !isCount(capture.framesSkipped) || !isCount(capture.sourceFramesMissed) || !isCount(capture.maxPendingFrames)) {
    fail("capture must hold non-negative integer framesSkipped, sourceFramesMissed and maxPendingFrames.");
  } else if ((capture.peakPendingWrites !== undefined && !isCount(capture.peakPendingWrites)) ||
             (capture.observationsCloseMs !== undefined && !isDuration(capture.observationsCloseMs))) {
    fail("capture.peakPendingWrites and capture.observationsCloseMs, when present, must be non-negative numbers.");
  }

  // Optional (absent in older clips): status, and the failure that made a clip partial.
  if (value.status !== undefined && !STATUSES.has(value.status as string)) fail(`status must be "complete" or "partial".`);
  const failure = value.failure;
  if (value.status === "partial") {
    if (!isObj(failure) || !OPERATIONS.has(failure.operation as string) || typeof failure.name !== "string" ||
        typeof failure.message !== "string" || (failure.frameIndex !== undefined && !isCount(failure.frameIndex))) {
      fail("a partial clip must describe its failure: { operation, name, message, frameIndex? }.");
    }
  } else if (failure !== undefined) {
    fail("failure is only allowed on a partial clip.");
  }

  const frames = value.frames;
  if (!Array.isArray(frames) || frames.length === 0) {
    fail("frames must be a non-empty array.");
  } else {
    let previous = -Infinity;
    frames.forEach((entry: unknown, i) => {
      const at = `frames[${i}]`;
      if (!isObj(entry)) return fail(`${at} is not an object.`);
      if (entry.index !== i) fail(`${at}.index must be ${i}.`);
      if (!isFiniteNumber(entry.timestampMs) || entry.timestampMs < 0) fail(`${at}.timestampMs must be a finite number ≥ 0.`);
      else if (entry.timestampMs <= previous) fail(`${at}.timestampMs must be greater than the previous frame's.`);
      else previous = entry.timestampMs;
      if (entry.file !== frameFileName(i)) fail(`${at}.file must be "${frameFileName(i)}".`);
      const timing = entry.timing;
      if (!isObj(timing) || !BASES.has(timing.basis as string) || !isFiniteNumber(timing.arrivalOffsetMs) ||
          (timing.sourceCaptureOffsetMs !== undefined && !isFiniteNumber(timing.sourceCaptureOffsetMs)) ||
          (timing.sourceMediaTimeOffsetMs !== undefined && !isFiniteNumber(timing.sourceMediaTimeOffsetMs))) {
        fail(`${at}.timing is malformed.`);
      }
      if (!isCount(entry.sourceMissedBefore) || !isCount(entry.recorderSkippedBefore)) fail(`${at} missed/skipped counts must be non-negative integers.`);
      const recording = entry.recording;
      if (recording !== undefined && (!isObj(recording) || TIMING_FIELDS.some((field) => !isDuration(recording[field])))) {
        fail(`${at}.recording must hold non-negative durations: ${TIMING_FIELDS.join(", ")}.`);
      }
    });
  }

  return errors.length ? { ok: false, errors } : { ok: true, manifest: value as unknown as ClipManifest };
}
