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
 * - raw observations → normalization / solvers / gesture rules              [recorded; analysed offline, see recorded-observations.logic.ts]
 * - solved poses → output processing                                         [later, with the solver]
 *
 * A clip is "complete" or "partial". A partial clip stopped at its first write
 * failure; its manifest lists only committed frames (image and observation line
 * both written), so it replays like a complete one. Files or lines beyond the
 * manifest's frames (a zero-byte image, an observation line whose frameIndex is
 * not listed) are not part of the clip. Manifests without `status` are complete.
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
  /** Frames the camera presented that perception never saw, since the previous recorded frame (including misses before recorder-skipped frames). */
  readonly sourceMissedBefore: number;
  /** Frames perception saw but the recorder left out (write backlog full), since the previous recorded frame. */
  readonly recorderSkippedBefore: number;
  /** How long each recording stage took for this frame. Optional: absent in clips recorded before it existed. */
  readonly recording?: FrameRecordingTiming;
}

/**
 * Durations in milliseconds of the recording stages for one frame. These are
 * elapsed wall-clock times: they include browser scheduling and contention with
 * inference, so read them as where recording time goes, not as isolated CPU or
 * disk cost.
 */
export interface FrameRecordingTiming {
  /** Copying the pixels during delivery (blocks the perception loop). */
  readonly copyMs: number;
  /** Waiting for a free persistence slot (accepted until its image persistence started). */
  readonly queueWaitMs: number;
  /** Encoding the copy to JPEG. */
  readonly encodeMs: number;
  /** Image file: getting the handle and opening a writable, writing, closing (closing commits the file). */
  readonly imageOpenMs: number;
  readonly imageWriteMs: number;
  readonly imageCloseMs: number;
  /** Serializing and appending the observation line, at commit. */
  readonly observationWriteMs: number;
  /**
   * Waiting, after the image file was closed, for earlier frames to commit:
   * images persist concurrently but frames commit in capture order. Absent in
   * clips recorded before concurrent persistence.
   */
  readonly commitWaitMs?: number;
}

/** Recording stages that can fail, named so a failure says exactly which operation broke. */
export type RecordingOperation =
  | "copy-image"
  | "encode-image"
  | "open-image"
  | "write-image"
  | "close-image"
  | "write-observation"
  | "close-observations"
  /** Never appears in a manifest: a manifest that can't be written isn't saved. */
  | "write-manifest";

export interface RecordingFailure {
  readonly operation: RecordingOperation;
  /** The frame being written, when the failure belongs to one. Not part of the clip. */
  readonly frameIndex?: number;
  /** DOMException or Error name, e.g. "InvalidStateError". */
  readonly name: string;
  readonly message: string;
}

export type ClipStatus = "complete" | "partial";

export interface ClipManifest {
  readonly format: typeof CLIP_FORMAT;
  readonly version: typeof CLIP_FORMAT_VERSION;
  readonly createdAt: string;
  readonly source: { readonly kind: "camera"; readonly width: number; readonly height: number };
  readonly frameEncoding: { readonly mimeType: "image/jpeg"; readonly quality: number };
  readonly rawObservations: { readonly file: string; readonly provider: ProviderRef; readonly sourceFormat: string } | null;
  /** Absent means complete (clips recorded before partial clips existed). */
  readonly status?: ClipStatus;
  /**
   * Present when status is "partial": the failure that stopped the recording.
   * With concurrent persistence this is the failure at the lowest frame index,
   * where the committed frames end; failures of later, concurrently persisting
   * frames are not listed, and those frames are counted in framesAbandoned.
   */
  readonly failure?: RecordingFailure;
  /** Later failures while finishing a partial clip (e.g. the observations file could not be committed). */
  readonly finalizationFailures?: readonly RecordingFailure[];
  readonly capture: {
    readonly framesSkipped: number;
    readonly sourceFramesMissed: number;
    readonly maxPendingFrames: number;
    /** Largest number of outstanding frames reached: accepted and not yet committed or dropped. */
    readonly peakPendingWrites?: number;
    /** Image files persisted at the same time, at most. Absent in clips recorded with one serialized writer. */
    readonly persistenceSlots?: number;
    /** Closing (committing) the observations file at the end. */
    readonly observationsCloseMs?: number;
    /**
     * Accounting, when present: per-frame counts plus trailing counts equal the totals.
     *   sum(frames[].sourceMissedBefore) + trailingSourceFramesMissed = sourceFramesMissed
     *   sum(frames[].recorderSkippedBefore) + trailingFramesSkipped = framesSkipped
     * Trailing counts are those after the last recorded frame, including any
     * carried by abandoned frames.
     */
    readonly trailingSourceFramesMissed?: number;
    readonly trailingFramesSkipped?: number;
    /** Frames accepted for recording but not committed because a write failed first. */
    readonly framesAbandoned?: number;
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
