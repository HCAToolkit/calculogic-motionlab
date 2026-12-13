import type { ClipFrameEntry, ClipManifest, RawObservationRecord } from "./clipFormat";

/**
 * Reads a clip's recorded provider observations (`raw-observations.jsonl`)
 * against its manifest: the clip format's second replay boundary (raw
 * observations → normalization and solvers), first consumed by offline
 * analysis (issue #33; docs/ARCHITECTURE.md, "Offline analysis of recorded
 * observations").
 *
 * The manifest defines the committed frames. Line i belongs to committed
 * frame i: the recorder writes observation lines in capture order, and
 * committed frames are always a prefix of the accepted ones. Lines after the
 * committed ones are not part of the clip; they are counted, not read.
 *
 * This checks each record's envelope and its correspondence to the manifest.
 * The provider's payload (`output`) is left to that provider's interpretation
 * boundary. Refusals name the line and the field, never the recorded values.
 */

export interface RecordedObservationFrame {
  readonly entry: ClipFrameEntry;
  /** The record's envelope, checked; `output` is not yet checked. */
  readonly record: RawObservationRecord;
}

export type RecordedObservationsRead =
  | {
      readonly ok: true;
      readonly frames: readonly RecordedObservationFrame[];
      /** The committed lines exactly as recorded, each ending in a line feed: what the input fingerprint covers. */
      readonly committedText: string;
      /** Non-empty lines (or an unterminated fragment) after the committed ones. */
      readonly excludedLines: number;
    }
  | { readonly ok: false; readonly error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Key-order-independent JSON, so two equal provider descriptions compare equal however they were serialized. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObj(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The manifest must already be validated (validateClipManifest). Requires a
 * valid, corresponding record for every committed frame.
 */
export function readRecordedObservations(manifest: ClipManifest, text: string): RecordedObservationsRead {
  const raw = manifest.rawObservations;
  if (raw === null) return { ok: false, error: "the clip has no recorded observations (rawObservations is null)." };
  const committed = manifest.frames.length;
  const parts = text.split("\n");
  // parts[i] for i < parts.length - 1 is a line that ended in a line feed; the last part is what follows the last one.
  const terminatedLines = parts.length - 1;
  if (terminatedLines < committed) {
    return { ok: false, error: `the clip has ${committed} committed frames but only ${terminatedLines} complete observation lines.` };
  }

  const provider = canonical(raw.provider);
  const frames: RecordedObservationFrame[] = [];
  for (let i = 0; i < committed; i++) {
    const at = `observation line ${i + 1} (committed frame ${i})`;
    let value: unknown;
    try {
      value = JSON.parse(parts[i]!);
    } catch {
      return { ok: false, error: `${at} is not valid JSON.` };
    }
    if (!isObj(value)) return { ok: false, error: `${at} is not a JSON object.` };
    const entry = manifest.frames[i]!;
    if (value.frameIndex !== entry.index) return { ok: false, error: `${at}: frameIndex does not match the manifest.` };
    if (value.timestampMs !== entry.timestampMs) return { ok: false, error: `${at}: timestampMs does not match the manifest.` };
    if (typeof value.inferenceMs !== "number" || !Number.isFinite(value.inferenceMs) || value.inferenceMs < 0) {
      return { ok: false, error: `${at}: inferenceMs must be a non-negative number.` };
    }
    if (value.sourceFormat !== raw.sourceFormat) return { ok: false, error: `${at}: sourceFormat differs from the manifest's.` };
    if (!isObj(value.provider) || canonical(value.provider) !== provider) {
      return { ok: false, error: `${at}: provider (identity, runtime, model asset or configuration) differs from the manifest's.` };
    }
    if (!("output" in value)) return { ok: false, error: `${at} has no output.` };
    frames.push({ entry, record: value as unknown as RawObservationRecord });
  }

  return {
    ok: true,
    frames,
    committedText: parts.slice(0, committed).map((line) => `${line}\n`).join(""),
    excludedLines: parts.slice(committed).filter((part) => part.length > 0).length,
  };
}
