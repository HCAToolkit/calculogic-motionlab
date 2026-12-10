import { describe, expect, it, vi } from "vitest";
import { deferred, flush } from "../testSupport/fakes";
import { CameraFrameSource, type CameraMedia } from "./cameraFrameSource";
import type { CapturedFrame } from "./capturedFrame";

class FakeVideo {
  srcObject: unknown = null;
  playGate: Promise<void> = Promise.resolve();
  private callbacks = new Map<number, VideoFrameRequestCallback>();
  private nextId = 1;
  play() {
    return this.playGate;
  }
  requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
    const id = this.nextId++;
    this.callbacks.set(id, cb);
    return id;
  }
  cancelVideoFrameCallback(id: number) {
    this.callbacks.delete(id);
  }
  get pendingCallbacks() {
    return this.callbacks.size;
  }
  /** Presents a frame to the pending callback. */
  present(metadata: Partial<VideoFrameCallbackMetadata>) {
    const [id, cb] = [...this.callbacks][0] ?? [];
    if (!cb || id === undefined) throw new Error("no pending frame callback");
    this.callbacks.delete(id);
    cb(0, { width: 640, height: 480, presentedFrames: 1, mediaTime: 0, expectedDisplayTime: 0, presentationTime: 0, ...metadata } as VideoFrameCallbackMetadata);
  }
}

function setup() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const video = new FakeVideo();
  const userMedia = deferred<MediaStream>();
  let clock = 5000;
  const media: CameraMedia = {
    getUserMedia: vi.fn(() => userMedia.promise),
    createVideo: () => video as unknown as HTMLVideoElement,
    now: () => clock,
  };
  return {
    camera: new CameraFrameSource({}, media),
    media,
    video,
    track,
    grantCamera: () => userMedia.resolve(stream),
    denyCamera: (e: unknown) => userMedia.reject(e),
    tick: (ms: number) => (clock += ms),
  };
}

describe("CameraFrameSource", () => {
  it("rejects and releases the camera when the consumer throws synchronously", async () => {
    const { camera, video, track, grantCamera } = setup();
    const run = camera.run(() => {
      throw new Error("inference failed");
    });
    grantCamera();
    await flush();
    video.present({ presentedFrames: 1 });
    await expect(run).rejects.toThrow("inference failed");
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
  });

  it("rejects and releases the camera when the consumer rejects asynchronously", async () => {
    const { camera, video, track, grantCamera } = setup();
    const run = camera.run(async () => {
      throw new Error("async failure");
    });
    grantCamera();
    await flush();
    video.present({ presentedFrames: 1 });
    await expect(run).rejects.toThrow("async failure");
    expect(track.stop).toHaveBeenCalled();
  });

  it("never opens the camera when stopped before running", async () => {
    const { camera, media } = setup();
    camera.stop();
    await camera.run(() => {});
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it("releases a camera granted after stop was requested", async () => {
    const { camera, track, grantCamera } = setup();
    const run = camera.run(() => {});
    camera.stop();
    grantCamera();
    await run;
    expect(track.stop).toHaveBeenCalled();
  });

  it("releases the camera when video playback fails to start", async () => {
    const { camera, video, track, grantCamera } = setup();
    video.playGate = Promise.reject(new Error("play blocked"));
    video.playGate.catch(() => {});
    const run = camera.run(() => {});
    grantCamera();
    await expect(run).rejects.toThrow("play blocked");
    expect(track.stop).toHaveBeenCalled();
  });

  it("propagates a denied camera", async () => {
    const { camera, denyCamera } = setup();
    const run = camera.run(() => {});
    denyCamera(new Error("NotAllowedError"));
    await expect(run).rejects.toThrow("NotAllowedError");
  });

  it("timestamps from capture time when available, and counts missed frames", async () => {
    const { camera, video, grantCamera, tick } = setup();
    const frames: CapturedFrame[] = [];
    const run = camera.run((f) => {
      frames.push(f);
    });
    grantCamera();
    await flush();
    video.present({ presentedFrames: 1, captureTime: 1000 });
    await flush();
    tick(80); // callback arrives late; capture time is what counts
    video.present({ presentedFrames: 4, captureTime: 1033 });
    await flush();
    camera.stop();
    await run;

    expect(frames.map((f) => f.timestampMs)).toEqual([0, 33]);
    expect(frames[1]?.timing).toEqual({ basis: "source-capture", sourceCaptureMs: 1033, sourceMediaTimeMs: 0, arrivalMs: 5080 });
    expect(frames[1]?.missedSincePrevious).toBe(2);
  });

  it("falls back to arrival time and keeps timestamps strictly increasing", async () => {
    const { camera, video, grantCamera } = setup();
    const frames: CapturedFrame[] = [];
    const run = camera.run((f) => {
      frames.push(f);
    });
    grantCamera();
    await flush();
    video.present({ presentedFrames: 1 });
    await flush();
    video.present({ presentedFrames: 2 }); // same clock reading
    await flush();
    camera.stop();
    await run;
    expect(frames[0]?.timing.basis).toBe("callback-arrival");
    expect(frames[1]!.timestampMs).toBeGreaterThan(frames[0]!.timestampMs);
  });

  it("waits for the consumer before requesting the next frame", async () => {
    const { camera, video, grantCamera } = setup();
    const gate = deferred();
    const run = camera.run(() => gate.promise);
    grantCamera();
    await flush();
    video.present({ presentedFrames: 1 });
    expect(video.pendingCallbacks).toBe(0);
    gate.resolve();
    await flush();
    expect(video.pendingCallbacks).toBe(1);
    camera.stop();
    await run;
  });

  /** Runs the camera through a sequence of frames, advancing the app clock between them. */
  async function timeline(steps: { arriveAfterMs: number; captureTime?: number; mediaTime?: number }[]) {
    const { camera, video, grantCamera, tick } = setup();
    const frames: CapturedFrame[] = [];
    const run = camera.run((f) => {
      frames.push(f);
    });
    grantCamera();
    await flush();
    let presented = 0;
    for (const step of steps) {
      tick(step.arriveAfterMs);
      video.present({ presentedFrames: ++presented, captureTime: step.captureTime, mediaTime: step.mediaTime ?? 0 });
      await flush();
    }
    camera.stop();
    await run;
    return frames;
  }

  it("keeps one continuous timeline when capture time drops out and returns", async () => {
    const frames = await timeline([
      { arriveAfterMs: 0, captureTime: 1000 },
      { arriveAfterMs: 33, captureTime: 1033 },
      { arriveAfterMs: 34 }, // capture time missing: continue by arrival interval
      { arriveAfterMs: 33, captureTime: 1100 },
    ]);
    expect(frames.map((f) => f.timestampMs)).toEqual([0, 33, 67, 100]);
    expect(frames.map((f) => f.timing.basis)).toEqual(["source-capture", "source-capture", "callback-arrival", "source-capture"]);
  });

  it("stays on the arrival clock when capture time only appears later", async () => {
    const frames = await timeline([
      { arriveAfterMs: 0 },
      { arriveAfterMs: 33, captureTime: 1 }, // a different clock's origin must not cause a jump
      { arriveAfterMs: 33, captureTime: 34 },
    ]);
    expect(frames.map((f) => f.timestampMs)).toEqual([0, 33, 66]);
    expect(frames.every((f) => f.timing.basis === "callback-arrival")).toBe(true);
    expect(frames[2]?.timing.sourceCaptureMs).toBe(34); // still kept as a measurement
  });

  it("records the video media time in milliseconds", async () => {
    const frames = await timeline([{ arriveAfterMs: 0, captureTime: 10, mediaTime: 1.5 }]);
    expect(frames[0]?.timing.sourceMediaTimeMs).toBe(1500);
  });

  it("reports requested, negotiated and intrinsic conditions apart, without device identifiers", async () => {
    const track = {
      stop: vi.fn(),
      getSettings: () => ({ width: 640, height: 360, frameRate: 15, aspectRatio: 16 / 9, deviceId: "secret-device", groupId: "secret-group" }),
    };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
    const video = Object.assign(new FakeVideo(), { videoWidth: 640, videoHeight: 360 });
    const media: CameraMedia = {
      getUserMedia: async () => stream,
      createVideo: () => video as unknown as HTMLVideoElement,
      now: () => 0,
    };
    const camera = new CameraFrameSource({}, media);
    expect(camera.conditions()).toEqual({ kind: "camera", requested: { width: 1280, height: 720, frameRate: 30 }, negotiated: null, intrinsic: null });

    const run = camera.run(() => {});
    await flush();
    const conditions = camera.conditions();
    expect(conditions).toEqual({
      kind: "camera",
      requested: { width: 1280, height: 720, frameRate: 30 },
      negotiated: { width: 640, height: 360, frameRate: 15, aspectRatio: 16 / 9 },
      intrinsic: { width: 640, height: 360 },
    });
    expect(JSON.stringify(conditions)).not.toMatch(/secret/);
    camera.stop();
    await run;
  });
});
