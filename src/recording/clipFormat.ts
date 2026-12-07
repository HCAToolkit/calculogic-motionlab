/**
 * On-disk clip format (v1). A clip is a folder:
 *
 *   <clip-name>/
 *     manifest.json            ClipManifest (written when recording stops)
 *     frames/000000.jpg        source frames, exactly as perception saw them (JPEG-encoded)
 *     raw-observations.jsonl   one RawObservationRecord per line: the provider's original output
 *
 * Three replay boundaries, introduced incrementally:
 * - frames → any perception provider (compare models on identical images)   [implemented]
 * - raw observations → normalization / solvers / gesture rules              [recorded, replay later]
 * - solved poses → output processing                                         [later, with the solver]
 *
 * Recordings stay on the local disk; nothing in the app uploads them.
 *
 * Replayed frames are the JPEG-decoded images, so replay differs slightly from
 * the live run. Replay-to-replay on the same machine and delegate is the
 * comparison that matters; CPU delegate is the more repeatable choice.
 */

import type { ProviderRef } from "../perception/observations/landmarkObservations";

export const CLIP_FORMAT = "calculogic-motionlab.clip";
export const CLIP_FORMAT_VERSION = 1;

export const CLIP_FILES = {
  manifest: "manifest.json",
  framesDir: "frames",
  rawObservations: "raw-observations.jsonl",
} as const;

export interface ClipFrameEntry {
  readonly index: number;
  /** Milliseconds since the first recorded frame. Strictly increasing. */
  readonly timestampMs: number;
  /** Path relative to the clip folder. */
  readonly file: string;
}

export interface ClipManifest {
  readonly format: typeof CLIP_FORMAT;
  readonly version: typeof CLIP_FORMAT_VERSION;
  readonly createdAt: string;
  readonly source: { readonly kind: "camera"; readonly width: number; readonly height: number };
  readonly frameEncoding: { readonly mimeType: "image/jpeg"; readonly quality: number };
  readonly rawObservations: { readonly file: string; readonly provider: ProviderRef; readonly sourceFormat: string } | null;
  /**
   * Frames left out because the write backlog was full. Recorded frames keep
   * their true timestamps, so skips show up as larger timestamp gaps.
   */
  readonly capture: { readonly framesSkipped: number; readonly maxPendingFrames: number };
  readonly frames: readonly ClipFrameEntry[];
}

export interface RawObservationRecord {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly inferenceMs: number;
  readonly provider: ProviderRef;
  readonly sourceFormat: string;
  readonly output: unknown;
}

export function frameFileName(index: number): string {
  return `${CLIP_FILES.framesDir}/${String(index).padStart(6, "0")}.jpg`;
}

export function isClipManifest(value: unknown): value is ClipManifest {
  const v = value as Partial<ClipManifest> | null;
  return !!v && v.format === CLIP_FORMAT && v.version === CLIP_FORMAT_VERSION && Array.isArray(v.frames);
}
