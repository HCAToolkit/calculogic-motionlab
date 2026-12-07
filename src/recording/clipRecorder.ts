import { frameInfoOf, type CapturedFrame, type FrameInfo } from "../capture/capturedFrame";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import {
  CLIP_FILES,
  CLIP_FORMAT,
  CLIP_FORMAT_VERSION,
  frameFileName,
  type ClipFrameEntry,
  type ClipManifest,
  type RawObservationRecord,
} from "./clipFormat";
import { getFileHandle, writeFile } from "./clipStorage";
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
  readonly framesCaptured: number;
  /** Frames captured but not yet written to disk. */
  readonly pendingWrites: number;
  /** Frames left out of the clip because the write backlog was full. */
  readonly framesSkipped: number;
}

export interface ClipRecorderOptions {
  readonly encoder?: FrameEncoder;
  readonly now?: () => Date;
}

/**
 * Records source frames and the provider's original output for one clip.
 * Pixels are copied during delivery; encoding and disk writes run on a serial
 * queue afterwards.
 */
export class ClipRecorder {
  private readonly frames: ClipFrameEntry[] = [];
  private rawMeta: ClipManifest["rawObservations"] = null;
  /** Timing and size of the first recorded frame. Never the frame itself: its image is borrowed. */
  private firstFrame: FrameInfo | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private framesSkipped = 0;
  private skippedSinceLast = 0;
  private sourceFramesMissed = 0;
  private writeError: unknown = null;
  private closed = false;

  private constructor(
    private readonly parent: FileSystemDirectoryHandle,
    private readonly clipDir: FileSystemDirectoryHandle,
    private readonly rawWriter: FileSystemWritableFileStream,
    private readonly encoder: FrameEncoder,
    private readonly now: () => Date,
    readonly clipName: string,
  ) {}

  /** Creates a uniquely named clip folder inside `parent`. */
  static async create(parent: FileSystemDirectoryHandle, options: ClipRecorderOptions = {}): Promise<ClipRecorder> {
    const now = options.now ?? (() => new Date());
    const name = await uniqueClipName(parent, now());
    const dir = await parent.getDirectoryHandle(name, { create: true });
    const rawWriter = await (await getFileHandle(dir, CLIP_FILES.rawObservations, true)).createWritable();
    return new ClipRecorder(parent, dir, rawWriter, options.encoder ?? jpegFrameEncoder(JPEG_QUALITY), now, name);
  }

  get progress(): RecorderProgress {
    return {
      clipName: this.clipName,
      framesCaptured: this.frames.length,
      pendingWrites: this.pendingWrites,
      framesSkipped: this.framesSkipped,
    };
  }

  capture(frame: CapturedFrame, perception: PerceptionFrame): void {
    if (this.closed) return;
    if (this.writeError) throw this.writeError;
    this.sourceFramesMissed += frame.missedSincePrevious;
    if (this.pendingWrites >= MAX_PENDING_FRAMES) {
      this.framesSkipped++;
      this.skippedSinceLast++;
      return;
    }

    const first = (this.firstFrame ??= frameInfoOf(frame));
    const index = this.frames.length;
    const timestampMs = frame.timestampMs - first.timestampMs;
    const file = frameFileName(index);
    const { timing } = frame;
    const offset = (value: number | undefined, origin: number | undefined) =>
      value !== undefined && origin !== undefined ? value - origin : undefined;
    const sourceCaptureOffsetMs = offset(timing.sourceCaptureMs, first.timing.sourceCaptureMs);
    const sourceMediaTimeOffsetMs = offset(timing.sourceMediaTimeMs, first.timing.sourceMediaTimeMs);
    this.frames.push({
      index,
      timestampMs,
      file,
      timing: {
        basis: timing.basis === "recorded" ? "callback-arrival" : timing.basis,
        ...(sourceCaptureOffsetMs !== undefined ? { sourceCaptureOffsetMs } : {}),
        ...(sourceMediaTimeOffsetMs !== undefined ? { sourceMediaTimeOffsetMs } : {}),
        arrivalOffsetMs: timing.arrivalMs - first.timing.arrivalMs,
      },
      sourceMissedBefore: frame.missedSincePrevious,
      recorderSkippedBefore: this.skippedSinceLast,
    });
    this.skippedSinceLast = 0;

    const encode = this.encoder(frame);
    this.rawMeta ??= { file: CLIP_FILES.rawObservations, provider: perception.provider, sourceFormat: perception.source.format };
    const record: RawObservationRecord = {
      frameIndex: index,
      timestampMs,
      inferenceMs: perception.inferenceMs,
      provider: perception.provider,
      sourceFormat: perception.source.format,
      output: perception.source.output,
    };
    const line = JSON.stringify(record) + "\n";

    this.enqueue(async () => {
      await writeFile(this.clipDir, file, await encode());
      await this.rawWriter.write(line);
    });
  }

  /** Flushes pending writes and writes the manifest. */
  async finish(): Promise<RecorderProgress> {
    this.closed = true;
    this.enqueue(() => this.rawWriter.close());
    await this.writeQueue;
    if (this.writeError) throw this.writeError;
    if (this.frames.length === 0) {
      await this.parent.removeEntry(this.clipName, { recursive: true });
      throw new Error("No frames were recorded, so no clip was saved.");
    }

    const manifest: ClipManifest = {
      format: CLIP_FORMAT,
      version: CLIP_FORMAT_VERSION,
      createdAt: this.now().toISOString(),
      source: { kind: "camera", width: this.firstFrame?.width ?? 0, height: this.firstFrame?.height ?? 0 },
      frameEncoding: { mimeType: "image/jpeg", quality: JPEG_QUALITY },
      rawObservations: this.rawMeta,
      capture: {
        framesSkipped: this.framesSkipped,
        sourceFramesMissed: this.sourceFramesMissed,
        maxPendingFrames: MAX_PENDING_FRAMES,
      },
      frames: this.frames,
    };
    await writeFile(this.clipDir, CLIP_FILES.manifest, JSON.stringify(manifest, null, 2));
    return this.progress;
  }

  /** Discards the clip: stops writing and removes its folder. */
  async abort(): Promise<void> {
    this.closed = true;
    await this.writeQueue;
    await this.rawWriter.close().catch(() => {});
    await this.parent.removeEntry(this.clipName, { recursive: true }).catch(() => {});
  }

  private enqueue(task: () => Promise<void>): void {
    this.pendingWrites++;
    this.writeQueue = this.writeQueue
      .then(task)
      .catch((error: unknown) => {
        this.writeError ??= error;
      })
      .finally(() => {
        this.pendingWrites--;
      });
  }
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
