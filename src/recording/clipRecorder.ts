import type { CapturedFrame } from "../capture/capturedFrame";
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

const JPEG_QUALITY = 0.92;

/**
 * Most frames allowed to wait for encoding and writing. Each holds a full
 * uncompressed copy of the frame (~3.7 MB at 1280x720), so the backlog must be
 * bounded. Past this, frames are skipped from the clip and counted in the
 * manifest rather than growing memory without limit.
 */
const MAX_PENDING_FRAMES = 20;

export interface RecorderProgress {
  readonly clipName: string;
  readonly framesCaptured: number;
  /** Frames captured but not yet written to disk. */
  readonly pendingWrites: number;
  /** Frames left out of the clip because the write backlog was full. */
  readonly framesSkipped: number;
}

/**
 * Records source frames and the provider's original output for one clip.
 * Pixels are copied synchronously (the frame image is only valid during the
 * call); encoding and disk writes happen on a serial queue afterwards.
 */
export class ClipRecorder {
  private readonly frames: ClipFrameEntry[] = [];
  private rawMeta: ClipManifest["rawObservations"] = null;
  private firstTimestampMs: number | null = null;
  private size: { width: number; height: number } | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private framesSkipped = 0;
  private writeError: unknown = null;
  private closed = false;

  private constructor(
    private readonly clipDir: FileSystemDirectoryHandle,
    private readonly rawWriter: FileSystemWritableFileStream,
    readonly clipName: string,
  ) {}

  static async create(parent: FileSystemDirectoryHandle): Promise<ClipRecorder> {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
    const name = `clip-${stamp}`;
    const dir = await parent.getDirectoryHandle(name, { create: true });
    const rawWriter = await (await getFileHandle(dir, CLIP_FILES.rawObservations, true)).createWritable();
    return new ClipRecorder(dir, rawWriter, name);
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
    if (this.pendingWrites >= MAX_PENDING_FRAMES) {
      this.framesSkipped++;
      return;
    }

    this.firstTimestampMs ??= frame.timestampMs;
    this.size ??= { width: frame.width, height: frame.height };
    const index = this.frames.length;
    const timestampMs = frame.timestampMs - this.firstTimestampMs;
    const file = frameFileName(index);
    this.frames.push({ index, timestampMs, file });

    const canvas = new OffscreenCanvas(frame.width, frame.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable for frame capture");
    ctx.drawImage(frame.image, 0, 0, frame.width, frame.height);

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
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
      await writeFile(this.clipDir, file, blob);
      await this.rawWriter.write(line);
    });
  }

  /** Flushes pending writes and writes the manifest. */
  async finish(): Promise<RecorderProgress> {
    this.closed = true;
    this.enqueue(() => this.rawWriter.close());
    await this.writeQueue;
    if (this.writeError) throw this.writeError;

    const manifest: ClipManifest = {
      format: CLIP_FORMAT,
      version: CLIP_FORMAT_VERSION,
      createdAt: new Date().toISOString(),
      source: { kind: "camera", width: this.size?.width ?? 0, height: this.size?.height ?? 0 },
      frameEncoding: { mimeType: "image/jpeg", quality: JPEG_QUALITY },
      rawObservations: this.rawMeta,
      capture: { framesSkipped: this.framesSkipped, maxPendingFrames: MAX_PENDING_FRAMES },
      frames: this.frames,
    };
    await writeFile(this.clipDir, CLIP_FILES.manifest, JSON.stringify(manifest, null, 2));
    return this.progress;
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
