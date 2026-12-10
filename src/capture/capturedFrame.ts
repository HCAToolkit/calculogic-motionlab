/**
 * A frame handed from a frame source to perception.
 *
 * Lifetime: `image` is valid only while the consumer call that received it is
 * running. A consumer that needs pixels afterwards (recorder, viewer preview)
 * must copy them during that call. Everything else on the frame is plain data
 * and may be kept.
 */
export interface CapturedFrame extends FrameInfo {
  readonly image: HTMLVideoElement | ImageBitmap;
}

/** The image-free part of a frame: safe to retain. */
export interface FrameInfo {
  /** Index within the current source session, starting at 0. */
  readonly index: number;
  /**
   * Session-relative timestamp in ms, strictly increasing. This is the value
   * perception receives. Its basis is stated in `timing.basis`.
   */
  readonly timestampMs: number;
  readonly timing: FrameTiming;
  readonly width: number;
  readonly height: number;
  /** Frames the source knows it skipped since the previous delivered frame. */
  readonly missedSincePrevious: number;
}

export type TimestampBasis =
  /** Derived from when the camera captured the frame. */
  | "source-capture"
  /** Derived from when the frame callback ran (fallback when capture time is unavailable). */
  | "callback-arrival"
  /** Taken from a recording's manifest. */
  | "recorded";

/**
 * The original timing measurements of one frame, kept independently of the
 * session timeline (`timestampMs`). The timeline's clock is fixed by the
 * session's first frame; `basis` says what this particular timestamp came from.
 */
export interface FrameTiming {
  readonly basis: TimestampBasis;
  /** When the source captured the frame (performance.now timebase), if the source reports it. */
  readonly sourceCaptureMs?: number;
  /** The frame's position on the video's own media timeline, in ms, if the source reports it. */
  readonly sourceMediaTimeMs?: number;
  /** When the app received the frame (performance.now timebase). */
  readonly arrivalMs: number;
}

/** The retainable part of a frame (drops the borrowed image). */
export function frameInfoOf({ image: _image, ...info }: CapturedFrame): FrameInfo {
  return info;
}

export type FrameConsumer = (frame: CapturedFrame) => void | Promise<void>;

export type FrameSourceKind = "camera" | "replay";

/** Track settings as the browser negotiated them. Device and group identifiers are left out. */
export interface NegotiatedVideoSettings {
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly aspectRatio?: number;
  readonly resizeMode?: string;
}

/** The conditions a camera session runs under, kept apart: what was asked for, what the track agreed to, and what the video element shows. */
export interface CameraConditions {
  readonly kind: "camera";
  /** The `ideal` values requested from getUserMedia. */
  readonly requested: { readonly width: number; readonly height: number; readonly frameRate: number };
  /** Null until the stream has started. */
  readonly negotiated: NegotiatedVideoSettings | null;
  /** The video element's intrinsic size once playing; null until then. */
  readonly intrinsic: { readonly width: number; readonly height: number } | null;
}

export interface ReplayConditions {
  readonly kind: "replay";
  readonly clipName: string;
  readonly frameCount: number;
  readonly pacing: "realtime" | "as-fast-as-possible";
}

export type SourceConditions = CameraConditions | ReplayConditions;

export interface FrameSource {
  readonly kind: FrameSourceKind;
  /** The conditions this source runs under, for diagnostics. Image-free and safe to keep. */
  conditions?(): SourceConditions;
  /**
   * Delivers frames to the consumer, waiting for each delivery to finish.
   * Resolves when the source ends or is stopped. Rejects if the source fails
   * or the consumer throws; resources are released either way.
   */
  run(consumer: FrameConsumer): Promise<void>;
  /** Safe to call at any time, including before or during startup. */
  stop(): void;
}
