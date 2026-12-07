import type { CapturedFrame, FrameConsumer, FrameSource } from "./capturedFrame";

export interface CameraOptions {
  readonly deviceId?: string;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
}

/**
 * Live webcam frames, delivered once per presented video frame
 * (requestVideoFrameCallback). Frames the browser presented while a previous
 * callback was still pending are reported through `missedSincePrevious`.
 */
export class CameraFrameSource implements FrameSource {
  readonly kind = "camera" as const;

  private readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private callbackId: number | null = null;
  private finish: (() => void) | null = null;

  constructor(private readonly options: CameraOptions = {}) {
    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;
  }

  async run(consumer: FrameConsumer): Promise<void> {
    const { deviceId, width = 1280, height = 720, frameRate = 30 } = this.options;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: frameRate },
      },
    });
    this.video.srcObject = this.stream;
    await this.video.play();

    return new Promise<void>((resolve) => {
      this.finish = resolve;
      let index = 0;
      let startedAt: number | null = null;
      let lastTimestamp = -Infinity;
      let lastPresented: number | null = null;

      const onFrame: VideoFrameRequestCallback = (now, metadata) => {
        if (!this.stream) return;
        startedAt ??= now;
        // MediaPipe video mode requires strictly increasing timestamps.
        const timestampMs = Math.max(now - startedAt, lastTimestamp + 0.001);
        lastTimestamp = timestampMs;
        const missed =
          lastPresented === null ? 0 : Math.max(0, metadata.presentedFrames - lastPresented - 1);
        lastPresented = metadata.presentedFrames;

        const frame: CapturedFrame = {
          index: index++,
          timestampMs,
          image: this.video,
          width: metadata.width,
          height: metadata.height,
          missedSincePrevious: missed,
        };
        // Inference is synchronous; if a consumer goes async, frames presented
        // meanwhile are counted as missed rather than queued.
        Promise.resolve(consumer(frame)).finally(() => {
          if (this.stream) this.callbackId = this.video.requestVideoFrameCallback(onFrame);
        });
      };
      this.callbackId = this.video.requestVideoFrameCallback(onFrame);
    });
  }

  stop(): void {
    if (this.callbackId !== null) this.video.cancelVideoFrameCallback(this.callbackId);
    this.callbackId = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.finish?.();
    this.finish = null;
  }
}
