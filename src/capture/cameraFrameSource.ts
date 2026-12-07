import type { CapturedFrame, FrameConsumer, FrameSource } from "./capturedFrame";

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
      if (this.stopRequested) return;

      await this.deliverFrames(video, consumer);
    } finally {
      this.release();
    }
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
      let firstCaptureMs: number | null = null;
      let firstArrivalMs: number | null = null;
      let lastTimestamp = -Infinity;
      let lastPresented: number | null = null;

      const schedule = () => {
        if (!this.stopRequested) this.callbackId = video.requestVideoFrameCallback(onFrame);
      };

      const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
        this.callbackId = null;
        if (this.stopRequested) return;

        const arrivalMs = this.media.now();
        const sourceCaptureMs = metadata.captureTime;
        firstArrivalMs ??= arrivalMs;
        if (sourceCaptureMs !== undefined) firstCaptureMs ??= sourceCaptureMs;
        const basis = sourceCaptureMs !== undefined && firstCaptureMs !== null ? "source-capture" : "callback-arrival";
        const raw = basis === "source-capture" ? sourceCaptureMs! - firstCaptureMs! : arrivalMs - firstArrivalMs;
        // Perception requires strictly increasing timestamps.
        const timestampMs = Math.max(raw, lastTimestamp + 0.001);
        lastTimestamp = timestampMs;

        const missed = lastPresented === null ? 0 : Math.max(0, metadata.presentedFrames - lastPresented - 1);
        lastPresented = metadata.presentedFrames;

        const frame: CapturedFrame = {
          index: index++,
          timestampMs,
          timing: { basis, sourceCaptureMs, arrivalMs },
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

  private constraints(): MediaStreamConstraints {
    const { deviceId, width = 1280, height = 720, frameRate = 30 } = this.options;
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
