import { describe, expect, it, vi } from "vitest";
import { deferred, flush, ManualSessionTimer } from "../testSupport/fakes";
import { TrackDeliveryRun, X1_TRIAL_PLAN, type TrackDeliveryMedia } from "./track-delivery-run.logic";
import type { ProbeTrackProcessor, ProbeVideoFrame } from "./track-frame-probe.logic";
import type { PageVisibility } from "./track-delivery-trial.logic";

class FakeVideo {
  srcObject: unknown = null;
  /** Replace to hold playback startup open. */
  playGate: Promise<void> = Promise.resolve();
  private callbacks = new Map<number, VideoFrameRequestCallback>();
  private nextId = 1;
  play() {
    return this.playGate;
  }
  get pendingCallbacks() {
    return this.callbacks.size;
  }
  requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
    const id = this.nextId++;
    this.callbacks.set(id, cb);
    return id;
  }
  cancelVideoFrameCallback(id: number) {
    this.callbacks.delete(id);
  }
  present(presentedFrames: number, captureTime?: number) {
    const [id, cb] = [...this.callbacks][0] ?? [];
    if (!cb || id === undefined) return false;
    this.callbacks.delete(id);
    cb(0, {
      width: 1280,
      height: 720,
      presentedFrames,
      mediaTime: presentedFrames / 30,
      expectedDisplayTime: 0,
      presentationTime: 0,
      ...(captureTime !== undefined ? { captureTime } : {}),
    } as VideoFrameCallbackMetadata);
    return true;
  }
}

/** A track whose stop() ends it silently, as in browsers; `endExternally` is the camera ending (fires "ended"). */
class FakeTrack {
  readyState: MediaStreamTrackState = "live";
  readonly clones: FakeTrack[] = [];
  private listeners = new Set<() => void>();
  readonly stop = vi.fn(() => {
    this.readyState = "ended";
  });
  clone(): FakeTrack {
    const c = new FakeTrack();
    this.clones.push(c);
    return c;
  }
  getSettings(): MediaTrackSettings {
    return { width: 1280, height: 720, frameRate: 30, deviceId: "secret-device", groupId: "secret-group" };
  }
  addEventListener(_type: "ended", listener: () => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "ended", listener: () => void) {
    this.listeners.delete(listener);
  }
  endExternally() {
    if (this.readyState === "ended") return;
    this.readyState = "ended";
    this.listeners.forEach((l) => l());
  }
  /** This track and every clone, recursively. */
  get all(): FakeTrack[] {
    return [this, ...this.clones.flatMap((c) => c.all)];
  }
}

const fakeTrack = () => new FakeTrack();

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
    /** Closes the track reader's stream, as when its track ends. */
    endTrackStream: () => controller?.close(),
    timer,
    media,
    original,
    video,
    grant: () => userMedia.resolve(stream),
    deny: (e: unknown) => userMedia.reject(e),
    setVisibility: (v: PageVisibility) => (visibility = v),
    /** One frame on each available path at the current time. */
    async frame(paths: { presentation?: boolean; track?: boolean; captureTime?: number } = { presentation: true, track: true }) {
      if (paths.presentation) video.present(++presented, paths.captureTime);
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
    // No capture time from this fake: no source time, and the arrival fallback recorded as provenance.
    expect(record.arrivals.presentation.every((a) => a.sourceMs === null && a.timelineBasis === "callback-arrival")).toBe(true);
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

  describe("release during partial initialization (X1-R1)", () => {
    it("stop while video.play() is pending releases every track at once, and a late play() starts nothing", async () => {
      const s = setup();
      const play = deferred<void>();
      s.video.playGate = play.promise;
      const run = new TrackDeliveryRun("covered", s.media);
      const result = run.run();
      s.grant();
      await flush();
      expect(s.original.all.filter((t) => t.readyState === "live")).toHaveLength(3);

      run.stop();
      const record = await result;
      expect(record.endedBy).toBe("stopped");
      expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);

      play.resolve();
      await flush();
      expect(s.video.pendingCallbacks).toBe(0);
      expect(record.arrivals.presentation).toHaveLength(0);
      expect(s.timer.pending).toBe(0);
    });

    it("a play() that rejects after Stop changes nothing", async () => {
      const s = setup();
      const play = deferred<void>();
      s.video.playGate = play.promise;
      const run = new TrackDeliveryRun("visible", s.media);
      const result = run.run();
      s.grant();
      await flush();
      run.stop();
      const record = await result;
      play.reject(new Error("play interrupted"));
      await flush();
      expect(record.endedBy).toBe("stopped");
      expect(record.error).toBeNull();
    });
  });

  describe("camera termination (X1-R2)", () => {
    async function inCondition(options: { trackPath?: boolean } = {}) {
      const s = setup(options);
      const run = new TrackDeliveryRun("minimized", s.media);
      const result = run.run();
      s.grant();
      await flush();
      s.timer.advance(X1_TRIAL_PLAN.warmUpMs);
      s.timer.advance(X1_TRIAL_PLAN.warmUpMs + X1_TRIAL_PLAN.beforeMs);
      expect(run.trial.phase).toBe("condition");
      return { s, run, result };
    }

    it("ends as camera-ended when the acquired track ends during the condition, and releases everything", async () => {
      const { s, result } = await inCondition();
      s.timer.advance(30_000);
      s.original.endExternally();
      const record = await result;
      expect(record.endedBy).toBe("camera-ended");
      expect(record.termination).toEqual({ observedBy: "ended-event", track: "acquired", path: null, acquiredTrackState: "ended" });
      expect(record.phases.at(-1)).toMatchObject({ name: "condition", endMs: 30_000 });
      expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
      expect(s.timer.pending).toBe(0);
    });

    it("is camera-ended when a clone's event arrives first but the acquired track has already ended", async () => {
      const { s, result } = await inCondition();
      // The camera ended; the clone's event is dispatched before the acquired track's.
      s.original.readyState = "ended";
      s.original.clones[0]!.endExternally();
      const record = await result;
      expect(record.endedBy).toBe("camera-ended");
      expect(record.termination).toEqual({ observedBy: "ended-event", track: "presentation-clone", path: null, acquiredTrackState: "ended" });
    });

    it("without the track reader, a presentation clone ending while the acquired track is live is path-ended, not a camera end", async () => {
      const { s, result } = await inCondition({ trackPath: false });
      s.timer.advance(30_000);
      s.original.clones[0]!.endExternally();
      const record = await result;
      expect(record.endedBy).toBe("path-ended");
      expect(record.trackPath).toBe("unavailable");
      // The acquired track was live before cleanup; cleanup then stopped it.
      expect(record.termination).toEqual({ observedBy: "ended-event", track: "presentation-clone", path: null, acquiredTrackState: "live" });
      expect(s.original.stop).toHaveBeenCalled();
    });

    it("without the track reader, the acquired track ending is camera-ended, where the presentation path would only go silent", async () => {
      const { s, result } = await inCondition({ trackPath: false });
      s.original.endExternally();
      const record = await result;
      expect(record.endedBy).toBe("camera-ended");
      expect(record.termination?.track).toBe("acquired");
    });

    it("a reader clone ending while the acquired track is live is path-ended", async () => {
      const { s, result } = await inCondition();
      s.original.clones[1]!.endExternally();
      const record = await result;
      expect(record.endedBy).toBe("path-ended");
      expect(record.termination).toEqual({ observedBy: "ended-event", track: "reader-clone", path: null, acquiredTrackState: "live" });
    });

    it("a path end after the acquired track ended, before any event, is camera-ended", async () => {
      const { s, result } = await inCondition();
      s.original.readyState = "ended";
      s.endTrackStream();
      const record = await result;
      expect(record.endedBy).toBe("camera-ended");
      expect(record.termination).toEqual({ observedBy: "path-end", track: null, path: "track", acquiredTrackState: "ended" });
    });

    it("a path end while the acquired track is live is path-ended, though the path stopped its own clone", async () => {
      const { s, result } = await inCondition();
      s.endTrackStream();
      const record = await result;
      expect(record.endedBy).toBe("path-ended");
      expect(record.termination).toEqual({ observedBy: "path-end", track: null, path: "track", acquiredTrackState: "live" });
    });

    it("records no termination for a stop", async () => {
      const { run, result } = await inCondition();
      run.stop();
      expect((await result).termination).toBeNull();
    });

    it("keeps measuring a stall: no frames for a long time doesn't end the trial", async () => {
      const { s, run } = await inCondition();
      s.timer.advance(600_000);
      await flush();
      expect(run.trial.ended).toBe(false);
      expect(run.trial.phase).toBe("condition");
      run.stop();
    });
  });

  it("keeps the camera's capture time as the source time, and records the timeline's basis per frame (X1-R3)", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("visible", s.media);
    const result = run.run();
    s.grant();
    await flush();
    s.timer.advance(100);
    await s.frame({ presentation: true, captureTime: 90 });
    s.timer.advance(133);
    await s.frame({ presentation: true });
    run.stop();
    const record = await result;
    expect(record.arrivals.presentation).toEqual([
      { arrivalMs: 100, sourceMs: 90, timelineBasis: "source-capture" },
      // Capture time missing: no source time, though the production timeline continued from arrival.
      { arrivalMs: 133, sourceMs: null, timelineBasis: "callback-arrival" },
    ]);
  });

  it("the presentation-only control reads one clone and no track processor (X1-R5)", async () => {
    const s = setup();
    const run = new TrackDeliveryRun("background-tab", s.media, X1_TRIAL_PLAN, undefined, "presentation-only");
    const result = run.run();
    s.grant();
    await flush();
    await s.frame();
    run.stop();
    const record = await result;
    expect(record.paths).toBe("presentation-only");
    expect(record.trackPath).toBe("excluded");
    expect(s.original.clones).toHaveLength(1);
    expect(record.arrivals.track).toHaveLength(0);
    expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
  });
});
