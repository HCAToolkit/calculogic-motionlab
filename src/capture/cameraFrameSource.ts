import type { CameraConditions, CapturedFrame, FrameConsumer, FrameSource, NegotiatedVideoSettings } from "./capturedFrame";

export interface CameraOptions {
  readonly deviceId?: string;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
}

/** The browser media APIs the camera uses, injectable for tests. */
export interface CameraMedia {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createVideo(): HTMLVideoElement;
  now(): number;
}

export const browserCameraMedia: CameraMedia = {
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  createVideo: () => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    return video;
  },
  now: () => performance.now(),
};

/**
 * Live webcam frames, delivered once per presented video frame
 * (requestVideoFrameCallback). The next callback is only requested after the
 * consumer finishes, so frames presented meanwhile are counted as missed.
 */
export class CameraFrameSource implements FrameSource {
  readonly kind = "camera" as const;

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private callbackId: number | null = null;
  private stopRequested = false;
  private started = false;
  private finish: (() => void) | null = null;
  private negotiated: NegotiatedVideoSettings | null = null;
  private intrinsic: { width: number; height: number } | null = null;

  constructor(
    private readonly options: CameraOptions = {},
    private readonly media: CameraMedia = browserCameraMedia,
  ) {}

  async run(consumer: FrameConsumer): Promise<void> {
    if (this.started) throw new Error("A CameraFrameSource can only run once.");
    this.started = true;
    if (this.stopRequested) return;
    try {
      const stream = await this.media.getUserMedia(this.constraints());
      this.stream = stream;
      if (this.stopRequested) return;

      const video = this.media.createVideo();
      this.video = video;
      video.srcObject = stream;
      await video.play();
      this.negotiated = negotiatedSettings(stream);
      this.intrinsic = video.videoWidth > 0 ? { width: video.videoWidth, height: video.videoHeight } : null;
      if (this.stopRequested) return;

      await this.deliverFrames(video, consumer);
    } finally {
      this.release();
    }
  }

  conditions(): CameraConditions {
    const { width, height, frameRate } = this.requestedSize();
    return { kind: "camera", requested: { width, height, frameRate }, negotiated: this.negotiated, intrinsic: this.intrinsic };
  }

  stop(): void {
    this.stopRequested = true;
    this.cancelCallback();
    this.finish?.();
  }

  private deliverFrames(video: HTMLVideoElement, consumer: FrameConsumer): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.finish = resolve;
      let index = 0;
      // The session timeline uses one clock, chosen on the first frame.
      let timeline: { clock: "source-capture" | "callback-arrival"; originMs: number } | null = null;
      let previous: { timestampMs: number; arrivalMs: number } | null = null;
      let lastPresented: number | null = null;

      const schedule = () => {
        if (!this.stopRequested) this.callbackId = video.requestVideoFrameCallback(onFrame);
      };

      const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
        this.callbackId = null;
        if (this.stopRequested) return;

        const arrivalMs = this.media.now();
        const sourceCaptureMs = metadata.captureTime;
        const sourceMediaTimeMs = Number.isFinite(metadata.mediaTime) ? metadata.mediaTime * 1000 : undefined;
        timeline ??= sourceCaptureMs !== undefined
          ? { clock: "source-capture", originMs: sourceCaptureMs }
          : { clock: "callback-arrival", originMs: arrivalMs };

        let raw: number;
        let basis: "source-capture" | "callback-arrival";
        if (timeline.clock === "source-capture" && sourceCaptureMs !== undefined) {
          raw = sourceCaptureMs - timeline.originMs;
          basis = "source-capture";
        } else if (timeline.clock === "callback-arrival") {
          raw = arrivalMs - timeline.originMs;
          basis = "callback-arrival";
        } else {
          // Capture time missing on a capture-clock session: continue from the
          // previous frame by the arrival interval instead of switching clocks.
          raw = previous ? previous.timestampMs + (arrivalMs - previous.arrivalMs) : 0;
          basis = "callback-arrival";
        }
        // Perception requires strictly increasing timestamps.
        const timestampMs = previous ? Math.max(raw, previous.timestampMs + 0.001) : raw;
        previous = { timestampMs, arrivalMs };

        const missed = lastPresented === null ? 0 : Math.max(0, metadata.presentedFrames - lastPresented - 1);
        lastPresented = metadata.presentedFrames;

        const frame: CapturedFrame = {
          index: index++,
          timestampMs,
          timing: {
            basis,
            ...(sourceCaptureMs !== undefined ? { sourceCaptureMs } : {}),
            ...(sourceMediaTimeMs !== undefined ? { sourceMediaTimeMs } : {}),
            arrivalMs,
          },
          image: video,
          width: metadata.width,
          height: metadata.height,
          missedSincePrevious: missed,
        };

        let delivery: void | Promise<void>;
        try {
          delivery = consumer(frame);
        } catch (error) {
          reject(error);
          return;
        }
        Promise.resolve(delivery).then(schedule, reject);
      };

      schedule();
    });
  }

  private requestedSize() {
    const { width = 1280, height = 720, frameRate = 30 } = this.options;
    return { width, height, frameRate };
  }

  private constraints(): MediaStreamConstraints {
    const { deviceId } = this.options;
    const { width, height, frameRate } = this.requestedSize();
    return {
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: frameRate },
      },
    };
  }

  private cancelCallback(): void {
    if (this.callbackId !== null && this.video) this.video.cancelVideoFrameCallback(this.callbackId);
    this.callbackId = null;
  }

  private release(): void {
    this.cancelCallback();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.finish = null;
  }
}

/** The negotiated settings of the stream's video track, without device or group identifiers. */
export function negotiatedSettings(stream: MediaStream): NegotiatedVideoSettings | null {
  const track = stream.getVideoTracks?.()[0];
  if (!track?.getSettings) return null;
  const { width, height, frameRate, aspectRatio, resizeMode } = track.getSettings() as MediaTrackSettings & { resizeMode?: string };
  return {
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(frameRate !== undefined ? { frameRate } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    ...(resizeMode !== undefined ? { resizeMode } : {}),
  };
}
