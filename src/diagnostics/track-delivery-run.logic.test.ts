import { describe, expect, it, vi } from "vitest";
import { deferred, flush, ManualSessionTimer } from "../testSupport/fakes";
import { TrackDeliveryRun, X1_TRIAL_PLAN, type TrackDeliveryMedia } from "./track-delivery-run.logic";
import type { ProbeTrackProcessor, ProbeVideoFrame } from "./track-frame-probe.logic";
import type { PageVisibility } from "./track-delivery-trial.logic";

class FakeVideo {
  srcObject: unknown = null;
  private callbacks = new Map<number, VideoFrameRequestCallback>();
  private nextId = 1;
  play() {
    return Promise.resolve();
  }
  requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
    const id = this.nextId++;
    this.callbacks.set(id, cb);
    return id;
  }
  cancelVideoFrameCallback(id: number) {
    this.callbacks.delete(id);
  }
  present(presentedFrames: number) {
    const [id, cb] = [...this.callbacks][0] ?? [];
    if (!cb || id === undefined) return false;
    this.callbacks.delete(id);
    cb(0, { width: 1280, height: 720, presentedFrames, mediaTime: presentedFrames / 30, expectedDisplayTime: 0, presentationTime: 0 } as VideoFrameCallbackMetadata);
    return true;
  }
}

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
  clone(): FakeTrack;
  getSettings(): MediaTrackSettings;
  clones: FakeTrack[];
}

function fakeTrack(): FakeTrack {
  const track: FakeTrack = {
    stop: vi.fn(),
    clones: [],
    clone: () => {
      const c = fakeTrack();
      track.clones.push(c);
      return c;
    },
    getSettings: () => ({ width: 1280, height: 720, frameRate: 30, deviceId: "secret-device", groupId: "secret-group" }),
  };
  return track;
}

function setup(options: { trackPath?: boolean } = {}) {
  const timer = new ManualSessionTimer();
  const original = fakeTrack();
  const stream = { getVideoTracks: () => [original], getTracks: () => [original] } as unknown as MediaStream;
  const userMedia = deferred<MediaStream>();
  const video = new FakeVideo();
  let controller: ReadableStreamDefaultController<ProbeVideoFrame> | null = null;
  const closed: number[] = [];
  let visibility: PageVisibility = "visible";
  const media: TrackDeliveryMedia = {
    getUserMedia: vi.fn(() => userMedia.promise),
    streamOf: (tracks) => ({ getTracks: () => tracks, getVideoTracks: () => tracks }) as unknown as MediaStream,
    createVideo: () => video as unknown as HTMLVideoElement,
    createTrackProcessor:
      options.trackPath === false
        ? null
        : (): ProbeTrackProcessor => ({
            readable: new ReadableStream<ProbeVideoFrame>({
              start: (c) => {
                controller = c;
              },
            }),
          }),
    timer,
    visibility: () => visibility,
  };
  let presented = 0;
  return {
    timer,
    media,
    original,
    video,
    grant: () => userMedia.resolve(stream),
    deny: (e: unknown) => userMedia.reject(e),
    setVisibility: (v: PageVisibility) => (visibility = v),
    /** One frame on each available path at the current time. */
    async frame(paths: { presentation?: boolean; track?: boolean } = { presentation: true, track: true }) {
      if (paths.presentation) video.present(++presented);
      if (paths.track && controller) {
        const index = closed.length;
        controller.enqueue({ timestamp: timer.now() * 1000, close: () => closed.push(index) });
      }
      await flush();
    },
    closed,
  };
}

describe("TrackDeliveryRun", () => {
  it("runs warm-up, before, a hidden condition until the operator returns, and after, then releases every track", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("minimized", s.media);
    const result = run.run();
    s.grant();
    await flush();
    expect(run.trial.phase).toBe("warm-up");
    await s.frame();

    s.timer.advance(X1_TRIAL_PLAN.warmUpMs);
    expect(run.trial.phase).toBe("before");
    await s.frame();

    s.timer.advance(X1_TRIAL_PLAN.warmUpMs + X1_TRIAL_PLAN.beforeMs);
    expect(run.trial.phase).toBe("condition");
    expect(run.awaitingReturn).toBe(true);
    run.noteVisibility("hidden");
    s.timer.advance(30_000);
    await s.frame({ track: true });
    run.noteVisibility("visible");
    s.timer.advance(31_000);
    run.operatorReturned();
    expect(run.trial.phase).toBe("after");
    await s.frame();

    s.timer.advance(31_000 + X1_TRIAL_PLAN.afterMs);
    const record = await result;

    expect(record.endedBy).toBe("completed");
    expect(record.phases.map((p) => p.name)).toEqual(["warm-up", "before", "condition", "after"]);
    expect(record.arrivals.presentation).toHaveLength(3);
    expect(record.arrivals.track).toHaveLength(4);
    expect(s.closed).toHaveLength(4);
    expect(record.operatorReturnMs).toBe(31_000);
    expect(record.visibilityChanges.map((c) => c.state)).toEqual(["hidden", "visible"]);
    expect(record.negotiated).toEqual({ width: 1280, height: 720, frameRate: 30 });
    expect(record.presentationTimeline).toBe("callback-arrival");
    // The original and both clones are stopped.
    expect(s.original.stop).toHaveBeenCalled();
    expect(s.original.clones).toHaveLength(2);
    s.original.clones.forEach((c) => expect(c.stop).toHaveBeenCalled());
    expect(s.timer.pending).toBe(0);
  });

  it("ends the visible condition by itself and ignores I'm back there", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("visible", s.media);
    const result = run.run();
    s.grant();
    await flush();
    s.timer.advance(X1_TRIAL_PLAN.warmUpMs);
    s.timer.advance(X1_TRIAL_PLAN.warmUpMs + X1_TRIAL_PLAN.beforeMs);
    expect(run.awaitingReturn).toBe(false);
    run.operatorReturned();
    expect(run.trial.phase).toBe("condition");
    const conditionEnd = X1_TRIAL_PLAN.warmUpMs + X1_TRIAL_PLAN.beforeMs + X1_TRIAL_PLAN.visibleConditionMs;
    s.timer.advance(conditionEnd);
    expect(run.trial.phase).toBe("after");
    s.timer.advance(conditionEnd + X1_TRIAL_PLAN.afterMs);
    const record = await result;
    expect(record.endedBy).toBe("completed");
    expect(record.operatorReturnMs).toBeNull();
  });

  it("stop during a phase ends the trial as stopped and releases everything", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("covered", s.media);
    const result = run.run();
    s.grant();
    await flush();
    s.timer.advance(X1_TRIAL_PLAN.warmUpMs);
    run.stop();
    const record = await result;
    expect(record.endedBy).toBe("stopped");
    expect(s.original.stop).toHaveBeenCalled();
    s.original.clones.forEach((c) => expect(c.stop).toHaveBeenCalled());
    expect(s.timer.pending).toBe(0);
  });

  it("stop before the camera is granted starts no path and stops the stream once it arrives", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("visible", s.media);
    const result = run.run();
    run.stop();
    // The trial ends without waiting for the camera prompt.
    const record = await result;
    expect(record.endedBy).toBe("stopped");
    expect(record.phases).toEqual([]);
    s.grant();
    await flush();
    expect(s.original.clones).toHaveLength(0);
    expect(s.original.stop).toHaveBeenCalled();
  });

  it("a denied camera ends the trial as failed with its message", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("visible", s.media);
    const result = run.run();
    s.deny(new Error("Permission denied"));
    const record = await result;
    expect(record.endedBy).toBe("failed");
    expect(record.error).toBe("Permission denied");
  });

  it("runs the presentation path alone where the track path is unavailable", async () => {
    const s = setup({ trackPath: false });
    const run = new TrackDeliveryRun("visible", s.media);
    const result = run.run();
    s.grant();
    await flush();
    await s.frame();
    run.stop();
    const record = await result;
    expect(record.trackPath).toBe("unavailable");
    expect(record.arrivals.presentation).toHaveLength(1);
    expect(record.arrivals.track).toHaveLength(0);
    expect(s.original.clones).toHaveLength(1);
  });

  it("records the page's visibility at the start", async () => {
    const s = setup();
    s.setVisibility("hidden");
    const run = new TrackDeliveryRun("background-tab", s.media);
    expect(run.trial.record.initialVisibility).toBe("hidden");
    run.stop();
    const record = await run.run();
    expect(record.endedBy).toBe("stopped");
    expect(s.media.getUserMedia).not.toHaveBeenCalled();
  });
});
