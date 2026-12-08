import { frameInfoOf, type CapturedFrame, type FrameInfo } from "../capture/capturedFrame";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import {
  CLIP_FILES,
  CLIP_FORMAT,
  CLIP_FORMAT_VERSION,
  frameFileName,
  type ClipFrameEntry,
  type ClipManifest,
  type ClipStatus,
  type FrameRecordingTiming,
  type RawObservationRecord,
  type RecordingFailure,
  type RecordingOperation,
} from "./clipFormat";
import { getFileHandle } from "./clipStorage";
import { jpegFrameEncoder, type FrameEncoder } from "./frameEncoder";

const JPEG_QUALITY = 0.92;

/**
 * Most frames allowed to wait for encoding and writing. Each holds a full
 * uncompressed copy of the frame (~3.7 MB at 1280x720), so the backlog must be
 * bounded. Past this, frames are left out of the clip and counted.
 */
export const MAX_PENDING_FRAMES = 20;

export interface RecorderProgress {
  readonly clipName: string;
  /** Frames accepted into the clip so far (queued or written). */
  readonly framesCaptured: number;
  /** Frames captured but not yet written to disk. */
  readonly pendingWrites: number;
  /** Frames left out of the clip because the write backlog was full. */
  readonly framesSkipped: number;
}

export interface RecorderResult extends RecorderProgress {
  readonly status: ClipStatus;
  /** Present for a partial clip: the first write failure. */
  readonly failure?: RecordingFailure;
  /** Later failures while finishing the partial clip. */
  readonly finalizationFailures?: readonly RecordingFailure[];
}

export interface ClipRecorderOptions {
  readonly encoder?: FrameEncoder;
  readonly now?: () => Date;
  /** Monotonic clock for stage timings, in milliseconds. */
  readonly clock?: () => number;
}

/** A write failure, tagged with the stage that failed. */
export class RecordingWriteError extends Error {
  constructor(readonly failure: RecordingFailure, options?: { cause?: unknown }) {
    super(
      `${failure.operation}${failure.frameIndex !== undefined ? ` (frame ${failure.frameIndex})` : ""} failed: ${failure.name}: ${failure.message}`,
      options,
    );
    this.name = "RecordingWriteError";
  }
}

interface FrameRecord {
  readonly entry: Omit<ClipFrameEntry, "recording">;
  timing: FrameRecordingTiming | null;
}

/**
 * Records source frames and the provider's original output for one clip.
 * Pixels are copied during delivery; encoding and disk writes run on a serial
 * queue afterwards.
 *
 * A frame is committed once its image file and its observation line are both
 * written. The first write failure stops the recording: later frames are
 * refused, queued writes are skipped, and finish() saves the committed frames
 * as a partial clip.
 */
export class ClipRecorder {
  private readonly records: FrameRecord[] = [];
  private rawMeta: ClipManifest["rawObservations"] = null;
  /** Timing and size of the first recorded frame. Never the frame itself: its image is borrowed. */
  private firstFrame: FrameInfo | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private peakPendingWrites = 0;
  private framesSkipped = 0;
  private skippedSinceLast = 0;
  private sourceFramesMissed = 0;
  private sourceMissedSinceLast = 0;
  /** Frames whose image and observation line are both written. Always a prefix of `records`. */
  private committed = 0;
  /** Frames whose pixel copy threw; they never entered `records`. */
  private copyFailures = 0;
  private writeFailed = false;
  private failure: RecordingWriteError | null = null;
  /** Failures while finishing, after the primary failure (kept separate so the primary stays first). */
  private readonly finalizationFailures: RecordingFailure[] = [];
  private closed = false;

  private constructor(
    private readonly parent: FileSystemDirectoryHandle,
    private readonly clipDir: FileSystemDirectoryHandle,
    private readonly rawWriter: FileSystemWritableFileStream,
    private readonly encoder: FrameEncoder,
    private readonly now: () => Date,
    private readonly clock: () => number,
    readonly clipName: string,
  ) {}

  /** Creates a uniquely named clip folder inside `parent`. */
  static async create(parent: FileSystemDirectoryHandle, options: ClipRecorderOptions = {}): Promise<ClipRecorder> {
    const now = options.now ?? (() => new Date());
    const clock = options.clock ?? (() => performance.now());
    const name = await uniqueClipName(parent, now());
    const dir = await parent.getDirectoryHandle(name, { create: true });
    const rawWriter = await (await getFileHandle(dir, CLIP_FILES.rawObservations, true)).createWritable();
    return new ClipRecorder(parent, dir, rawWriter, options.encoder ?? jpegFrameEncoder(JPEG_QUALITY), now, clock, name);
  }

  get progress(): RecorderProgress {
    return {
      clipName: this.clipName,
      framesCaptured: this.records.length,
      pendingWrites: this.pendingWrites,
      framesSkipped: this.framesSkipped,
    };
  }

  /** Throws the first write failure, so the caller stops recording. */
  capture(frame: CapturedFrame, perception: PerceptionFrame): void {
    if (this.closed) return;
    if (this.failure) throw this.failure;
    this.sourceFramesMissed += frame.missedSincePrevious;
    this.sourceMissedSinceLast += frame.missedSincePrevious;
    if (this.pendingWrites >= MAX_PENDING_FRAMES) {
      this.framesSkipped++;
      this.skippedSinceLast++;
      return;
    }

    const index = this.records.length;
    // Copy the pixels first: the image is only valid now. If this throws, the frame is never registered.
    const copyStart = this.clock();
    let encode: () => Promise<Blob>;
    try {
      encode = this.encoder(frame);
    } catch (error) {
      this.copyFailures++;
      this.failure = toWriteError("copy-image", index, error);
      throw this.failure;
    }
    const copyMs = this.clock() - copyStart;

    const first = (this.firstFrame ??= frameInfoOf(frame));
    const timestampMs = frame.timestampMs - first.timestampMs;
    const file = frameFileName(index);
    const { timing } = frame;
    const offset = (value: number | undefined, origin: number | undefined) =>
      value !== undefined && origin !== undefined ? value - origin : undefined;
    const sourceCaptureOffsetMs = offset(timing.sourceCaptureMs, first.timing.sourceCaptureMs);
    const sourceMediaTimeOffsetMs = offset(timing.sourceMediaTimeMs, first.timing.sourceMediaTimeMs);
    const record: FrameRecord = {
      entry: {
        index,
        timestampMs,
        file,
        timing: {
          basis: timing.basis === "recorded" ? "callback-arrival" : timing.basis,
          ...(sourceCaptureOffsetMs !== undefined ? { sourceCaptureOffsetMs } : {}),
          ...(sourceMediaTimeOffsetMs !== undefined ? { sourceMediaTimeOffsetMs } : {}),
          arrivalOffsetMs: timing.arrivalMs - first.timing.arrivalMs,
        },
        sourceMissedBefore: this.sourceMissedSinceLast,
        recorderSkippedBefore: this.skippedSinceLast,
      },
      timing: null,
    };
    this.records.push(record);
    this.skippedSinceLast = 0;
    this.sourceMissedSinceLast = 0;

    this.rawMeta ??= { file: CLIP_FILES.rawObservations, provider: perception.provider, sourceFormat: perception.source.format };
    const observation: RawObservationRecord = {
      frameIndex: index,
      timestampMs,
      inferenceMs: perception.inferenceMs,
      provider: perception.provider,
      sourceFormat: perception.source.format,
      output: perception.source.output,
    };

    const queuedAt = this.clock();
    this.enqueue(async () => {
      const queueWaitMs = this.clock() - queuedAt;
      const step = <T>(operation: RecordingOperation, run: () => Promise<T>, cleanup?: () => Promise<void>) =>
        this.step(operation, index, run, cleanup);
      const blob = await step("encode-image", encode);
      const encodeMs = this.clock() - queuedAt - queueWaitMs;
      let mark = this.clock();
      const since = () => {
        const now = this.clock();
        const elapsed = now - mark;
        mark = now;
        return elapsed;
      };
      const writable = await step("open-image", async () => (await getFileHandle(this.clipDir, file, true)).createWritable());
      const imageOpenMs = since();
      await step("write-image", () => writable.write(blob), () => abortQuietly(writable));
      const imageWriteMs = since();
      await step("close-image", () => writable.close(), () => abortQuietly(writable));
      const imageCloseMs = since();
      await step("write-observation", () => this.rawWriter.write(JSON.stringify(observation) + "\n"));
      const observationWriteMs = since();
      record.timing = { copyMs, queueWaitMs, encodeMs, imageOpenMs, imageWriteMs, imageCloseMs, observationWriteMs };
      this.committed++;
    });
  }

  /**
   * Flushes pending writes and writes the manifest. After a write failure,
   * saves the committed frames as a partial clip; throws only when nothing
   * usable could be saved.
   */
  async finish(): Promise<RecorderResult> {
    this.closed = true;
    await this.writeQueue;

    let rawObservations = this.rawMeta;
    let observationsCloseMs: number | undefined;
    const closeStart = this.clock();
    try {
      await this.step("close-observations", undefined, () => this.rawWriter.close(), () => abortQuietly(this.rawWriter));
      observationsCloseMs = this.clock() - closeStart;
    } catch (error) {
      // Without a committed observations file the frames still replay; record why the observations are missing.
      const closeError = error as RecordingWriteError;
      if (this.failure) this.finalizationFailures.push(closeError.failure);
      else this.failure = closeError;
      rawObservations = null;
    }

    const failure = this.failure?.failure;
    if (this.committed === 0) {
      if (failure) throw this.failure;
      await this.parent.removeEntry(this.clipName, { recursive: true });
      throw new Error("No frames were recorded, so no clip was saved.");
    }
    if (failure?.frameIndex !== undefined) await this.removeUncommittedImage(failure.frameIndex);

    const frames = this.records
      .slice(0, this.committed)
      .map(({ entry, timing }): ClipFrameEntry => (timing ? { ...entry, recording: timing } : entry));
    const sum = (key: "sourceMissedBefore" | "recorderSkippedBefore") => frames.reduce((total, frame) => total + frame[key], 0);
    const manifest: ClipManifest = {
      format: CLIP_FORMAT,
      version: CLIP_FORMAT_VERSION,
      createdAt: this.now().toISOString(),
      source: { kind: "camera", width: this.firstFrame?.width ?? 0, height: this.firstFrame?.height ?? 0 },
      frameEncoding: { mimeType: "image/jpeg", quality: JPEG_QUALITY },
      rawObservations,
      status: failure ? "partial" : "complete",
      ...(failure ? { failure } : {}),
      ...(this.finalizationFailures.length ? { finalizationFailures: [...this.finalizationFailures] } : {}),
      capture: {
        framesSkipped: this.framesSkipped,
        sourceFramesMissed: this.sourceFramesMissed,
        maxPendingFrames: MAX_PENDING_FRAMES,
        peakPendingWrites: this.peakPendingWrites,
        ...(observationsCloseMs !== undefined ? { observationsCloseMs } : {}),
        trailingSourceFramesMissed: this.sourceFramesMissed - sum("sourceMissedBefore"),
        trailingFramesSkipped: this.framesSkipped - sum("recorderSkippedBefore"),
        framesAbandoned: this.records.length - this.committed + this.copyFailures,
      },
      frames,
    };
    await this.writeManifest(manifest);
    return {
      ...this.progress,
      framesCaptured: this.committed,
      status: manifest.status ?? "complete",
      ...(failure ? { failure } : {}),
      ...(this.finalizationFailures.length ? { finalizationFailures: [...this.finalizationFailures] } : {}),
    };
  }

  /** A clip whose manifest can't be written is not saved, even if its frames are on disk: the error says so. */
  private async writeManifest(manifest: ClipManifest): Promise<void> {
    let writable: FileSystemWritableFileStream | null = null;
    try {
      writable = await (await getFileHandle(this.clipDir, CLIP_FILES.manifest, true)).createWritable();
      await writable.write(JSON.stringify(manifest, null, 2));
      await writable.close();
    } catch (error) {
      if (writable) await abortQuietly(writable);
      const base = toWriteError("write-manifest", undefined, error).failure;
      const count = manifest.frames.length;
      throw new RecordingWriteError(
        { ...base, message: `${base.message}. ${count} frame${count === 1 ? " was" : "s were"} written but the clip has no manifest, so it can't be replayed.` },
        { cause: error },
      );
    }
  }

  /** Discards the clip: stops writing and removes its folder. */
  async abort(): Promise<void> {
    this.closed = true;
    await this.writeQueue;
    await this.rawWriter.close().catch(() => {});
    await this.parent.removeEntry(this.clipName, { recursive: true }).catch(() => {});
  }

  /** Runs one stage; on failure, runs its best-effort cleanup and throws the original error tagged with the stage. */
  private async step<T>(operation: RecordingOperation, frameIndex: number | undefined, run: () => Promise<T>, cleanup?: () => Promise<void>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      await cleanup?.();
      throw toWriteError(operation, frameIndex, error);
    }
  }

  /** Best effort: a failed image write can leave an empty or partial file that is not part of the clip. */
  private async removeUncommittedImage(frameIndex: number): Promise<void> {
    try {
      const frames = await this.clipDir.getDirectoryHandle(CLIP_FILES.framesDir);
      await frames.removeEntry(frameFileName(frameIndex).slice(CLIP_FILES.framesDir.length + 1));
    } catch {
      // Absent or locked: the manifest already excludes it.
    }
  }

  /**
   * Queued writes run one at a time; after the first write failure the rest are
   * skipped, so committed frames stay a prefix. A copy failure stops new frames
   * but lets frames already copied finish writing.
   */
  private enqueue(task: () => Promise<void>): void {
    this.pendingWrites++;
    this.peakPendingWrites = Math.max(this.peakPendingWrites, this.pendingWrites);
    this.writeQueue = this.writeQueue
      .then(() => (this.writeFailed ? undefined : task()))
      .catch((error: unknown) => {
        this.writeFailed = true;
        this.failure ??= error instanceof RecordingWriteError ? error : toWriteError("write-image", undefined, error);
      })
      .finally(() => {
        this.pendingWrites--;
      });
  }
}

/** Best effort: discards an errored or unfinished stream so it doesn't hold the file. Never throws. */
async function abortQuietly(writable: FileSystemWritableFileStream): Promise<void> {
  try {
    await writable.abort();
  } catch {
    // Already closed or errored beyond abort: nothing more to release.
  }
}

function toWriteError(operation: RecordingOperation, frameIndex: number | undefined, error: unknown): RecordingWriteError {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error);
  return new RecordingWriteError({ operation, ...(frameIndex !== undefined ? { frameIndex } : {}), name, message }, { cause: error });
}

async function uniqueClipName(parent: FileSystemDirectoryHandle, at: Date): Promise<string> {
  const base = `clip-${at.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 23)}`;
  for (let suffix = 1; suffix < 1000; suffix++) {
    const name = suffix === 1 ? base : `${base}-${suffix}`;
    try {
      await parent.getDirectoryHandle(name);
    } catch {
      return name; // does not exist yet
    }
  }
  throw new Error("Could not find a free clip folder name.");
}
