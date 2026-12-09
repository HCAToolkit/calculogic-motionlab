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

/**
 * Image files persisted at the same time. Closing (committing) an image file
 * cost about 55-60 ms on the measured Windows setup (59 KiB benchmark files and
 * real JPEG frames); four concurrent writes overlapped that cost for about 3.3x
 * the storage throughput of one (docs/ARCHITECTURE.md). Frames still commit in
 * capture order.
 */
export const PERSISTENCE_SLOTS = 4;

export interface RecorderProgress {
  readonly clipName: string;
  /** Frames accepted into the clip so far (queued or written). */
  readonly framesCaptured: number;
  /** Frames accepted but not yet committed: waiting, persisting, or persisted and waiting for earlier frames. */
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

/**
 * Where one accepted frame is in its lifecycle. Outstanding frames (queued,
 * persisting, persisted, committing) count against MAX_PENDING_FRAMES;
 * committed and dropped are terminal, and each frame reaches exactly one.
 * A persisting or committing frame belongs to its running operation: only
 * that operation moves it to a terminal state.
 */
type FrameState = "queued" | "persisting" | "persisted" | "committing" | "committed" | "dropped";

/** Stage durations measured while the image was persisted, before commit. */
type PersistenceTiming = Omit<FrameRecordingTiming, "observationWriteMs" | "commitWaitMs">;

interface FrameRecord {
  readonly entry: Omit<ClipFrameEntry, "recording">;
  /** The provider's original output for this frame. Released when the frame is committed or dropped; the manifest entry stays. */
  observation: RawObservationRecord | null;
  readonly copyMs: number;
  readonly acceptedAt: number;
  /** Encodes the pixel copy. Released once persistence starts, so the copy can be freed. */
  encode: (() => Promise<Blob>) | null;
  state: FrameState;
  /** An image file may exist for this frame (opening it was attempted). */
  imageTouched: boolean;
  persistence: PersistenceTiming | null;
  persistedAt: number;
  timing: FrameRecordingTiming | null;
}

/**
 * Records source frames and the provider's original output for one clip.
 *
 * Four responsibilities, each owned by one part of this class:
 * - Frame acceptance (`capture`): copies pixels during delivery, assigns the
 *   capture-order index, and skips frames when MAX_PENDING_FRAMES are
 *   outstanding.
 * - Concurrent image persistence (`pump`, `persist`): encodes and writes image
 *   files, at most PERSISTENCE_SLOTS at a time, started in capture order.
 *   Completion order is not guaranteed.
 * - Ordered frame commitment (`commitReady`): writes observation lines in
 *   capture order. A frame is committed once its image file is closed and its
 *   observation line is written, so committed frames are always a prefix.
 *   A commit under way owns its frame until the write settles.
 *
 * Payload lifetimes: the pixel copy (encoder closure) lives until persistence
 * starts; the raw observation until the frame is committed or dropped; the
 * manifest entry and timings until finish().
 * - Lifecycle and failure (`fail`, `drain`, `finish`, `abort`): the failure at
 *   the lowest frame index stops the recording there. Later frames are refused
 *   or never started; earlier frames still persist and commit. finish() and
 *   abort() settle every outstanding operation before touching the clip.
 */
export class ClipRecorder {
  private readonly records: FrameRecord[] = [];
  private rawMeta: ClipManifest["rawObservations"] = null;
  /** Timing and size of the first recorded frame. Never the frame itself: its image is borrowed. */
  private firstFrame: FrameInfo | null = null;
  /** Index of the next queued frame to start persisting. */
  private nextToPersist = 0;
  private readonly inFlight = new Set<Promise<void>>();
  /** Serializes commits; never rejects. */
  private commitChain: Promise<void> = Promise.resolve();
  /** Accepted frames not yet committed or dropped. */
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
  /** No frame at or past this index starts persisting or commits. */
  private stopIndex = Number.POSITIVE_INFINITY;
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

  /**
   * Raw observations the recorder still holds. Only frames not yet committed
   * or dropped may hold one; for diagnostics and tests of payload lifetimes.
   */
  get retainedObservations(): number {
    return this.records.reduce((count, record) => count + (record.observation ? 1 : 0), 0);
  }

  /** Accepts one frame. Throws the recording's failure, so the caller stops recording. */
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
      // Every frame already accepted has a lower index, so it still persists and commits.
      this.fail(toWriteError("copy-image", index, error));
      throw this.failure;
    }
    const copyMs = this.clock() - copyStart;

    const first = (this.firstFrame ??= frameInfoOf(frame));
    const timestampMs = frame.timestampMs - first.timestampMs;
    const { timing } = frame;
    const offset = (value: number | undefined, origin: number | undefined) =>
      value !== undefined && origin !== undefined ? value - origin : undefined;
    const sourceCaptureOffsetMs = offset(timing.sourceCaptureMs, first.timing.sourceCaptureMs);
    const sourceMediaTimeOffsetMs = offset(timing.sourceMediaTimeMs, first.timing.sourceMediaTimeMs);
    this.rawMeta ??= { file: CLIP_FILES.rawObservations, provider: perception.provider, sourceFormat: perception.source.format };
    this.records.push({
      entry: {
        index,
        timestampMs,
        file: frameFileName(index),
        timing: {
          basis: timing.basis === "recorded" ? "callback-arrival" : timing.basis,
          ...(sourceCaptureOffsetMs !== undefined ? { sourceCaptureOffsetMs } : {}),
          ...(sourceMediaTimeOffsetMs !== undefined ? { sourceMediaTimeOffsetMs } : {}),
          arrivalOffsetMs: timing.arrivalMs - first.timing.arrivalMs,
        },
        sourceMissedBefore: this.sourceMissedSinceLast,
        recorderSkippedBefore: this.skippedSinceLast,
      },
      // The observation travels with its frame record, so it is written with the image it belongs to, whatever order images finish in.
      observation: {
        frameIndex: index,
        timestampMs,
        inferenceMs: perception.inferenceMs,
        provider: perception.provider,
        sourceFormat: perception.source.format,
        output: perception.source.output,
      },
      copyMs,
      acceptedAt: this.clock(),
      encode,
      state: "queued",
      imageTouched: false,
      persistence: null,
      persistedAt: 0,
      timing: null,
    });
    this.skippedSinceLast = 0;
    this.sourceMissedSinceLast = 0;
    this.pendingWrites++;
    this.peakPendingWrites = Math.max(this.peakPendingWrites, this.pendingWrites);
    this.pump();
  }

  /**
   * Settles outstanding work and writes the manifest. After a failure, saves
   * the committed frames as a partial clip; throws only when nothing usable
   * could be saved.
   */
  async finish(): Promise<RecorderResult> {
    this.closed = true;
    await this.drain();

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
    await this.removeUncommittedImages();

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
        persistenceSlots: PERSISTENCE_SLOTS,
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

  /** Discards the clip: starts no more work, settles what is in flight, and removes the folder. */
  async abort(): Promise<void> {
    this.closed = true;
    this.stopAt(this.committed);
    await this.drain();
    await this.rawWriter.close().catch(() => {});
    await this.parent.removeEntry(this.clipName, { recursive: true }).catch(() => {});
  }

  /** Starts queued frames, in capture order, while a persistence slot is free. */
  private pump(): void {
    while (this.inFlight.size < PERSISTENCE_SLOTS && this.nextToPersist < this.records.length) {
      const record = this.records[this.nextToPersist++]!;
      if (record.state !== "queued") continue; // dropped by a failure
      const task: Promise<void> = this.persist(record).finally(() => {
        this.inFlight.delete(task);
        this.pump();
        this.scheduleCommit();
      });
      this.inFlight.add(task);
    }
  }

  /** Encodes and writes one image file. Never rejects: a failure goes to fail(). */
  private async persist(record: FrameRecord): Promise<void> {
    const { index, file } = record.entry;
    const encode = record.encode!;
    record.encode = null;
    record.state = "persisting";
    const startedAt = this.clock();
    const queueWaitMs = startedAt - record.acceptedAt;
    const step = <T>(operation: RecordingOperation, run: () => Promise<T>, cleanup?: () => Promise<void>) =>
      this.step(operation, index, run, cleanup);
    let mark = startedAt;
    const since = () => {
      const now = this.clock();
      const elapsed = now - mark;
      mark = now;
      return elapsed;
    };
    try {
      const blob = await step("encode-image", encode);
      const encodeMs = since();
      record.imageTouched = true;
      const writable = await step("open-image", async () => (await getFileHandle(this.clipDir, file, true)).createWritable());
      const imageOpenMs = since();
      await step("write-image", () => writable.write(blob), () => abortQuietly(writable));
      const imageWriteMs = since();
      await step("close-image", () => writable.close(), () => abortQuietly(writable));
      const imageCloseMs = since();
      record.persistence = { copyMs: record.copyMs, queueWaitMs, encodeMs, imageOpenMs, imageWriteMs, imageCloseMs };
      record.persistedAt = mark;
      // A failure at a lower index may have arrived meanwhile: this frame can then never commit.
      if (index >= this.stopIndex) this.drop(record);
      else record.state = "persisted";
    } catch (error) {
      this.drop(record);
      this.fail(error instanceof RecordingWriteError ? error : toWriteError("write-image", index, error));
    }
  }

  private scheduleCommit(): void {
    this.commitChain = this.commitChain.then(() => this.commitReady());
  }

  /** Commits persisted frames in capture order, stopping at the first one not yet persisted. Never rejects. */
  private async commitReady(): Promise<void> {
    while (this.committed < Math.min(this.records.length, this.stopIndex)) {
      const record = this.records[this.committed]!;
      if (record.state !== "persisted") return;
      // From here the frame belongs to this commit: stopAt() leaves it alone, and it settles here exactly once.
      record.state = "committing";
      const commitStart = this.clock();
      try {
        // Serializing is part of the guarded stage: a provider output that can't be serialized fails this frame like a failed write.
        await this.step("write-observation", record.entry.index, async () => this.rawWriter.write(JSON.stringify(record.observation) + "\n"));
      } catch (error) {
        this.drop(record);
        this.fail(error as RecordingWriteError);
        return;
      }
      record.timing = {
        ...record.persistence!,
        observationWriteMs: this.clock() - commitStart,
        commitWaitMs: commitStart - record.persistedAt,
      };
      record.state = "committed";
      record.observation = null;
      this.committed++;
      this.pendingWrites--;
    }
  }

  /**
   * Records a failure. The failure at the lowest frame index is the one that
   * stops the recording, since that is where the committed frames end; a
   * failure without a frame index stops everything not yet committed.
   */
  private fail(error: RecordingWriteError): void {
    const index = error.failure.frameIndex ?? this.committed;
    if (this.failure && index >= this.stopIndex) return; // a later frame, already beyond the stop
    this.failure = error;
    this.stopAt(index);
  }

  /**
   * No frame at or past `index` starts persisting or commits; frames waiting
   * there are dropped now. Frames persisting or committing are left to their
   * operation, which checks the stop when it settles. A commit already under
   * way completes: its observation line may already be written.
   */
  private stopAt(index: number): void {
    this.stopIndex = Math.min(this.stopIndex, index);
    for (let i = this.stopIndex; i < this.records.length; i++) {
      const record = this.records[i]!;
      if (record.state === "queued" || record.state === "persisted") this.drop(record);
    }
  }

  /** Moves a frame out of the outstanding set without committing it, and releases its payloads. Frames in flight are dropped when they settle. */
  private drop(record: FrameRecord): void {
    if (record.state === "dropped" || record.state === "committed") return;
    record.state = "dropped";
    record.encode = null;
    record.observation = null;
    this.pendingWrites--;
  }

  /** Waits until no image is persisting and every possible commit is done. */
  private async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
    await this.commitChain;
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

  /**
   * Best effort: a frame that was not committed can still have left an image
   * file (empty or partial after a failed write, or complete after it was
   * persisted concurrently past the failure). None of them is part of the clip.
   */
  private async removeUncommittedImages(): Promise<void> {
    const touched = this.records.slice(this.committed).filter((record) => record.imageTouched);
    if (!touched.length) return;
    let frames: FileSystemDirectoryHandle;
    try {
      frames = await this.clipDir.getDirectoryHandle(CLIP_FILES.framesDir);
    } catch {
      return; // never created: nothing to remove
    }
    for (const record of touched) {
      try {
        await frames.removeEntry(record.entry.file.slice(CLIP_FILES.framesDir.length + 1));
      } catch {
        // Absent or locked: the manifest already excludes it.
      }
    }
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
