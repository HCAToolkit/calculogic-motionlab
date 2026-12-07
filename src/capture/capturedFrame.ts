/**
 * A frame handed from a frame source to perception.
 *
 * `image` is valid until the source delivers its next frame. Consumers that
 * need pixels later (the recorder, the viewer) must copy or draw them before then.
 */
export interface CapturedFrame {
  /** Index within the current source session, starting at 0. */
  readonly index: number;
  /** Milliseconds since the source session started. Strictly increasing within a session. */
  readonly timestampMs: number;
  readonly image: HTMLVideoElement | ImageBitmap;
  readonly width: number;
  readonly height: number;
  /** Frames the source knows it skipped since the previous delivered frame. */
  readonly missedSincePrevious: number;
}

export type FrameConsumer = (frame: CapturedFrame) => void | Promise<void>;

export type FrameSourceKind = "camera" | "replay";

export interface FrameSource {
  readonly kind: FrameSourceKind;
  /** Delivers frames to the consumer. Resolves when the source ends or is stopped. */
  run(consumer: FrameConsumer): Promise<void>;
  stop(): void;
}
