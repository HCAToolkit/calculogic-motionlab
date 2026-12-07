import type { CapturedFrame, FrameConsumer, FrameSource } from "../capture/capturedFrame";
import { CLIP_FILES, isClipManifest, type ClipManifest } from "./clipFormat";
import { readFile } from "./clipStorage";

export type ReplayPacing = "realtime" | "as-fast-as-possible";

/**
 * Replays a recorded clip frame by frame with its original timestamps.
 * Never drops frames: each frame waits for the consumer, so every replay feeds
 * perception the identical frame sequence.
 */
export class ClipReplaySource implements FrameSource {
  readonly kind = "replay" as const;
  private stopped = false;

  private constructor(
    private readonly clipDir: FileSystemDirectoryHandle,
    readonly manifest: ClipManifest,
    private readonly pacing: ReplayPacing,
  ) {}

  static async open(clipDir: FileSystemDirectoryHandle, pacing: ReplayPacing): Promise<ClipReplaySource> {
    const text = await (await readFile(clipDir, CLIP_FILES.manifest)).text();
    const manifest: unknown = JSON.parse(text);
    if (!isClipManifest(manifest)) throw new Error(`${clipDir.name} is not a v1 perception clip (manifest.json not recognised).`);
    return new ClipReplaySource(clipDir, manifest, pacing);
  }

  get name(): string {
    return this.clipDir.name;
  }

  async run(consumer: FrameConsumer): Promise<void> {
    const startedAt = performance.now();
    let previous: ImageBitmap | null = null;
    try {
      for (const entry of this.manifest.frames) {
        if (this.stopped) break;
        const bitmap = await createImageBitmap(await readFile(this.clipDir, entry.file));
        if (this.pacing === "realtime") {
          const wait = entry.timestampMs - (performance.now() - startedAt);
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        }
        const frame: CapturedFrame = {
          index: entry.index,
          // Offset by 1 ms so the first timestamp is > 0 for MediaPipe.
          timestampMs: entry.timestampMs + 1,
          image: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          missedSincePrevious: 0,
        };
        await consumer(frame);
        // The previous image stays valid until the next frame is delivered.
        previous?.close();
        previous = bitmap;
      }
    } finally {
      previous?.close();
    }
  }

  stop(): void {
    this.stopped = true;
  }
}
