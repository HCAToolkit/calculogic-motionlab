/**
 * On-disk clip format (v2). A clip is a folder:
 *
 *   <clip-name>/
 *     manifest.json            ClipManifest (written when recording stops)
 *     frames/000000.jpg        source frames, as perception saw them (JPEG-encoded)
 *     raw-observations.jsonl   one RawObservationRecord per line: the provider's original output
 *
 * Three replay boundaries, introduced incrementally:
 * - frames → any perception provider (compare models on identical images)   [implemented]
 * - raw observations → normalization / solvers / gesture rules              [recorded, replay later]
 * - solved poses → output processing                                         [later, with the solver]
 *
 * Recordings stay on the local disk; nothing in the app uploads them. Keep
 * real webcam clips out of the repository.
 *
 * Replay feeds identical *inputs* (the decoded JPEGs and their timestamps).
 * Outputs can still differ between GPUs and delegates; CPU is the more
 * repeatable baseline. The decoded JPEGs also differ slightly from the live run.
 */

import type { TimestampBasis } from "../capture/capturedFrame";
import type { ProviderRef } from "../perception/observations/landmarkObservations";

export const CLIP_FORMAT = "calculogic-motionlab.clip";
export const CLIP_FORMAT_VERSION = 2;

export const CLIP_FILES = {
  manifest: "manifest.json",
  framesDir: "frames",
  rawObservations: "raw-observations.jsonl",
} as const;

export interface ClipFrameEntry {
  readonly index: number;
  /** Session timestamp relative to the first recorded frame. Strictly increasing. Fed to perception on replay. */
  readonly timestampMs: number;
  /** Path relative to the clip folder. */
  readonly file: string;
  readonly timing: {
    readonly basis: Exclude<TimestampBasis, "recorded">;
    /** Camera capture time relative to the first recorded frame's, when the camera reported it. */
    readonly sourceCaptureOffsetMs?: number;
    /** Video media time relative to the first recorded frame's, when reported. */
    readonly sourceMediaTimeOffsetMs?: number;
    /** App arrival time relative to the first recorded frame's. */
    readonly arrivalOffsetMs: number;
  };
  /** Frames the camera presented that perception never saw, just before this one. */
  readonly sourceMissedBefore: number;
  /** Frames perception saw but the recorder left out (write backlog full), just before this one. */
  readonly recorderSkippedBefore: number;
}

export interface ClipManifest {
  readonly format: typeof CLIP_FORMAT;
  readonly version: typeof CLIP_FORMAT_VERSION;
  readonly createdAt: string;
  readonly source: { readonly kind: "camera"; readonly width: number; readonly height: number };
  readonly frameEncoding: { readonly mimeType: "image/jpeg"; readonly quality: number };
  readonly rawObservations: { readonly file: string; readonly provider: ProviderRef; readonly sourceFormat: string } | null;
  readonly capture: {
    readonly framesSkipped: number;
    readonly sourceFramesMissed: number;
    readonly maxPendingFrames: number;
  };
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
