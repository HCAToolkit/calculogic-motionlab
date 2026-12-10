import type { CapturedFrame, FrameConsumer, FrameSource, ReplayConditions } from "../capture/capturedFrame";
import { CLIP_FILES, type ClipManifest } from "./clipFormat";
import { readFile } from "./clipStorage";
import { validateClipManifest } from "./validateClipManifest";

export type ReplayPacing = "realtime" | "as-fast-as-possible";

/**
 * Replays a recorded clip frame by frame with its recorded timestamps.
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
    let parsed: unknown;
    try {
      parsed = JSON.parse(await (await readFile(clipDir, CLIP_FILES.manifest)).text());
    } catch {
      throw new Error(`${clipDir.name} has no readable manifest.json. Pick a clip folder.`);
    }
    const result = validateClipManifest(parsed);
    if (!result.ok) throw new Error(`${clipDir.name} cannot be replayed: ${result.errors.join(" ")}`);
    return new ClipReplaySource(clipDir, result.manifest, pacing);
  }

  get name(): string {
    return this.clipDir.name;
  }

  conditions(): ReplayConditions {
    return { kind: "replay", clipName: this.name, frameCount: this.manifest.frames.length, pacing: this.pacing };
  }

  async run(consumer: FrameConsumer): Promise<void> {
    const startedAt = performance.now();
    for (const entry of this.manifest.frames) {
      if (this.stopped) break;
      let file: File;
      try {
        file = await readFile(this.clipDir, entry.file);
      } catch {
        throw new Error(`${this.name} is missing ${entry.file}.`);
      }
      const bitmap = await createImageBitmap(file);
      try {
        if (this.pacing === "realtime") {
          const wait = entry.timestampMs - (performance.now() - startedAt);
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        }
        if (this.stopped) break;
        const frame: CapturedFrame = {
          index: entry.index,
          timestampMs: entry.timestampMs,
          timing: { basis: "recorded", arrivalMs: performance.now() },
          image: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          missedSincePrevious: 0,
        };
        await consumer(frame);
      } finally {
        // The image's lifetime ends with its delivery.
        bitmap.close();
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }
}
