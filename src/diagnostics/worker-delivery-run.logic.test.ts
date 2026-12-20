import { describe, expect, it, vi } from "vitest";
import { deferred, flush, ManualSessionTimer } from "../testSupport/fakes";
import type { ProbeVideoFrame } from "./frame-stream-reader.logic";
import type { ProbeTrackProcessor } from "./track-frame-probe.logic";
import type { PageToWorker } from "./worker-delivery-protocol.contracts";
import { WorkerDeliveryRun, X2_TRIAL_PLAN, type PathWorker, type WorkerDeliveryMedia } from "./worker-delivery-run.logic";
import type { PathSelection, WorkerTrialCondition } from "./worker-delivery-trial.logic";
import { WorkerFrameSession } from "./worker-frame-session.logic";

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
    this.readyState = "ended";
    this.listeners.forEach((l) => l());
  }
  get all(): FakeTrack[] {
    return [this, ...this.clones.flatMap((c) => c.all)];
  }
}

/** A frame stream the test drives. */
function fakeStream() {
  let controller!: ReadableStreamDefaultController<ProbeVideoFrame>;
  const cancel = vi.fn();
  const readable = new ReadableStream<ProbeVideoFrame>({ start: (c) => void (controller = c), cancel });
  return {
    readable,
    cancel,
    frame: (timestamp: number) => controller.enqueue({ timestamp, close: vi.fn() }),
    end: () => controller.close(),
  };
}

interface WorkerBehavior {
  /** False: the worker never reports ready. */
  ready?: boolean;
  /** Throw DataCloneError when the post transfers anything. */
  refuseTransfer?: boolean;
  processorInWorker?: boolean;
  /** False: the worker stops answering after it is ready (no clock answers, no record). */
  answers?: boolean;
}

/**
 * A worker running the real WorkerFrameSession, with messages crossing as
 * tasks in both directions, as between a page and a worker.
 */
class FakeWorker implements PathWorker {
  readonly posts: PageToWorker[] = [];
  terminated = false;
  readonly workerStream = fakeStream();
  private readonly session: WorkerFrameSession;

  constructor(
    onMessage: (data: unknown) => void,
    private readonly behavior: WorkerBehavior,
    timer: ManualSessionTimer,
    private readonly log: string[],
  ) {
    this.session = new WorkerFrameSession({
      post: (message) => setTimeout(() => !this.terminated && onMessage(message), 0),
      timer,
      timeOriginMs: 1_000,
      createTrackProcessor: behavior.processorInWorker === false ? null : () => ({ readable: this.workerStream.readable }),
      videoFrameInWorker: true,
    });
    if (behavior.ready !== false) setTimeout(() => !this.terminated && this.session.announce(), 0);
  }

  post(message: PageToWorker, transfer: Transferable[] = []): void {
    if (transfer.length > 0 && this.behavior.refuseTransfer) throw new DOMException("not transferable", "DataCloneError");
    this.posts.push(message);
    this.log.push(`post:${message.type}`);
    setTimeout(() => {
      if (!this.terminated && this.behavior.answers !== false) this.session.receive(message);
    }, 0);
  }

  terminate(): void {
    this.terminated = true;
    this.log.push("terminate");
  }
}

function setup(
  options: {
    condition?: WorkerTrialCondition;
    selection?: PathSelection;
    o2a?: WorkerBehavior;
    o2b?: WorkerBehavior;
    pageProcessor?: boolean;
    workersStart?: boolean;
  } = {},
) {
  const timer = new ManualSessionTimer();
  const original = new FakeTrack();
  const stream = { getVideoTracks: () => [original], getTracks: () => [original] } as unknown as MediaStream;
  const userMedia = deferred<MediaStream>();
  const log: string[] = [];
  const workers: FakeWorker[] = [];
  const pageStreams: ReturnType<typeof fakeStream>[] = [];
  const order: ("o2a" | "o2b")[] = options.selection === "o2a-only" ? ["o2a"] : options.selection === "o2b-only" ? ["o2b"] : ["o2a", "o2b"];
  let created = 0;
  const media: WorkerDeliveryMedia = {
    getUserMedia: vi.fn(() => userMedia.promise),
    createWorker: (onMessage) => {
      if (options.workersStart === false) throw new Error("workers unavailable");
      // Workers are created in path order, but O2b may be skipped before its worker exists.
      const path = order[created++]!;
      const worker = new FakeWorker(onMessage, (path === "o2a" ? options.o2a : options.o2b) ?? {}, timer, log);
      workers.push(worker);
      return worker;
    },
    createTrackProcessor:
      options.pageProcessor === false
        ? null
        : (track) => {
            const s = fakeStream();
            pageStreams.push(s);
            log.push(`page-processor`);
            void track;
            return { readable: s.readable, discardedFrames: 1, totalFrames: 50 } as ProbeTrackProcessor;
          },
    timer,
    timeOriginMs: 1_000,
    visibility: () => "visible",
  };
  const run = new WorkerDeliveryRun(options.condition ?? "visible", options.selection ?? "both", media, X2_TRIAL_PLAN);
  const settle = async () => {
    for (let i = 0; i < 20; i++) await flush();
  };
  const at = async (ms: number) => {
    timer.advance(ms);
    await settle();
  };
  const grant = async () => {
    userMedia.resolve(stream);
    await settle();
  };
  return { timer, original, run, media, log, workers, pageStreams, settle, at, grant, userMedia, stream };
}

const plan = X2_TRIAL_PLAN;
const visibleEnd = plan.warmUpMs + plan.beforeMs + plan.visibleConditionMs + plan.afterMs;

describe("WorkerDeliveryRun: detection", () => {
  it("records O2a's transfer failure as track-not-transferable and keeps O2b reading", async () => {
    const s = setup({ o2a: { refuseTransfer: true, processorInWorker: false } });
    const result = s.run.run();
    await s.grant();
    expect(s.run.trial.statusOf("o2a")).toBe("unavailable");
    expect(s.run.trial.statusOf("o2b")).toBe("reading");
    const o2a = s.run.trial.record.paths.find((p) => p.path === "o2a")!;
    expect(o2a.detection).toEqual({
      workerReady: true,
      processorInWorker: false,
      videoFrameInWorker: true,
      processorOnPage: null,
      transferred: false,
      reason: "track-not-transferable",
    });
    // The clone that couldn't be transferred is still the page's, and is stopped at once.
    expect(s.original.clones[0]!.stop).toHaveBeenCalled();
    await s.at(plan.warmUpMs);
    await s.at(plan.warmUpMs + plan.beforeMs);
    await s.at(plan.warmUpMs + plan.beforeMs + plan.visibleConditionMs);
    await s.at(visibleEnd);
    const record = await result;
    expect(record.endedBy).toBe("completed");
  });

  it("records no-processor-in-worker when the track reached a worker without a processor", async () => {
    const s = setup({ selection: "o2a-only", o2a: { processorInWorker: false } });
    const result = s.run.run();
    await s.grant();
    const o2a = s.run.trial.record.paths[0]!;
    expect(o2a.detection).toMatchObject({ transferred: true, processorInWorker: false, reason: "no-processor-in-worker" });
    // O2a alone, unavailable: nothing is left reading.
    const record = await result;
    expect(record.endedBy).toBe("no-path-reading");
    expect(s.workers[0]!.terminated).toBe(true);
  });

  it("records no-processor-on-page for O2b without creating its worker", async () => {
    const s = setup({ pageProcessor: false });
    void s.run.run();
    await s.grant();
    expect(s.run.trial.record.paths.find((p) => p.path === "o2b")!.detection).toMatchObject({ processorOnPage: false, reason: "no-processor-on-page" });
    expect(s.workers).toHaveLength(1);
    expect(s.run.trial.statusOf("o2a")).toBe("reading");
    s.run.stop();
  });

  it("records stream-not-transferable when O2b's stream can't be transferred, and stops its clone", async () => {
    const s = setup({ selection: "o2b-only", o2b: { refuseTransfer: true } });
    const result = s.run.run();
    await s.grant();
    expect(s.run.trial.record.paths[0]!.detection).toMatchObject({ processorOnPage: true, transferred: false, reason: "stream-not-transferable" });
    expect(s.original.clones[0]!.stop).toHaveBeenCalled();
    expect((await result).endedBy).toBe("no-path-reading");
  });

  it("records worker-unavailable when a worker doesn't report ready within 5 s, and terminates it", async () => {
    const s = setup({ o2a: { ready: false } });
    void s.run.run();
    await s.grant();
    expect(s.run.trial.statusOf("o2a")).toBe("detecting");
    await s.at(plan.readyTimeoutMs - 1);
    expect(s.run.trial.statusOf("o2a")).toBe("detecting");
    await s.at(plan.readyTimeoutMs);
    expect(s.run.trial.statusOf("o2a")).toBe("unavailable");
    expect(s.run.trial.record.paths[0]!.detection).toMatchObject({ workerReady: false, reason: "worker-unavailable" });
    expect(s.workers[0]!.terminated).toBe(true);
    expect(s.run.trial.statusOf("o2b")).toBe("reading");
    s.run.stop();
  });

  it("records worker-unavailable when workers can't be created, and ends with no path reading", async () => {
    const s = setup({ workersStart: false });
    const result = s.run.run();
    await s.grant();
    const record = await result;
    expect(record.paths.map((p) => p.detection.reason)).toEqual(["worker-unavailable", "worker-unavailable"]);
    expect(record.endedBy).toBe("no-path-reading");
    expect(s.original.stop).toHaveBeenCalled();
  });
});

describe("WorkerDeliveryRun: independence and phases", () => {
  it("one path's stream ending is recorded on that path; the trial ends only when no path is reading", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    s.workers[0]!.workerStream.end();
    await s.settle();
    expect(s.run.trial.statusOf("o2a")).toBe("stream-ended");
    expect(s.run.trial.ended).toBe(false);
    expect(s.run.trial.statusOf("o2b")).toBe("reading");
    // O2b's transferred stream is the page processor's readable; ending it ends O2b.
    s.pageStreams[0]!.end();
    await s.settle();
    const record = await result;
    expect(record.endedBy).toBe("no-path-reading");
    expect(record.paths.map((p) => p.statusChanges.at(-1)!.status)).toEqual(["stream-ended", "stream-ended"]);
  });

  it("runs the phases of the visible condition and completes", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    expect(s.run.trial.phase).toBe("warm-up");
    await s.at(plan.warmUpMs);
    expect(s.run.trial.phase).toBe("before");
    await s.at(plan.warmUpMs + plan.beforeMs);
    expect(s.run.trial.phase).toBe("condition");
    await s.at(plan.warmUpMs + plan.beforeMs + plan.visibleConditionMs);
    expect(s.run.trial.phase).toBe("after");
    await s.at(visibleEnd);
    const record = await result;
    expect(record.endedBy).toBe("completed");
    expect(record.phases.map((p) => [p.name, p.endMs !== null])).toEqual([
      ["warm-up", true],
      ["before", true],
      ["condition", true],
      ["after", true],
    ]);
    // O2b's page-side counters are read at each phase end.
    expect(record.phases.every((p) => p.o2bPageCountersAtEnd?.totalFrames === 50)).toBe(true);
  });

  it("the minimized condition waits for I'm back, which starts the after phase", async () => {
    const s = setup({ condition: "minimized" });
    void s.run.run();
    await s.grant();
    expect(s.run.awaitingReturn).toBe(false);
    await s.at(plan.warmUpMs);
    await s.at(plan.warmUpMs + plan.beforeMs);
    expect(s.run.awaitingReturn).toBe(true);
    await s.at(plan.warmUpMs + plan.beforeMs + 25 * 60_000);
    expect(s.run.trial.phase).toBe("condition");
    s.run.noteVisibility("hidden");
    s.run.noteLifecycle("freeze");
    s.run.operatorReturned();
    expect(s.run.trial.phase).toBe("after");
    expect(s.run.trial.record).toMatchObject({ operatorReturnMs: plan.warmUpMs + plan.beforeMs + 25 * 60_000, lifecycleEvents: [{ type: "freeze" }] });
    s.run.stop();
  });
});

describe("WorkerDeliveryRun: release", () => {
  it("checks each clock, tells each worker to finish, collects the records, then stops the page's tracks and terminates the workers", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    s.workers[0]!.workerStream.frame(1_000);
    s.pageStreams[0]!.frame(2_000);
    await s.at(3_000);
    s.run.stop();
    await s.settle();
    const record = await result;
    // Per worker: the end clock check, then finish; the page's tracks stop only after the records; termination last.
    const afterStart = s.log.slice(s.log.lastIndexOf("post:start-o2b") + 1);
    expect(afterStart.filter((e) => e.startsWith("post:"))).toEqual(["post:clock", "post:clock", "post:finish", "post:finish"]);
    expect(afterStart.slice(-2)).toEqual(["terminate", "terminate"]);
    expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
    expect(s.workers.every((w) => w.terminated)).toBe(true);
    expect(record.paths.map((p) => p.workerRecord?.arrivals.length)).toEqual([1, 1]);
    expect(record.paths.map((p) => p.statusChanges.at(-1)!.status)).toEqual(["finished", "finished"]);
    expect(record.paths.map((p) => p.clockChecks.map((c) => c.at))).toEqual([
      ["start", "end"],
      ["start", "end"],
    ]);
    expect(record.paths.every((p) => p.clockChecks.every((c) => c.receivedMs !== null))).toBe(true);
  });

  it("keeps the page's tracks live until the workers are told to finish", async () => {
    const s = setup({ selection: "o2b-only" });
    const result = s.run.run();
    await s.grant();
    s.run.stop();
    // Release has started; the clone feeding O2b's transferred stream isn't stopped before "finish" is posted.
    await flush();
    expect(s.original.clones[0]!.readyState).toBe("live");
    await s.settle();
    await result;
    expect(s.original.clones[0]!.readyState).toBe("ended");
    expect(s.workers[0]!.workerStream.cancel).not.toHaveBeenCalled();
    expect(s.pageStreams[0]!.cancel).toHaveBeenCalled();
  });

  it("a record that doesn't arrive within 3 s is reported missing, and the worker is terminated anyway", async () => {
    const s = setup({ selection: "o2b-only", o2b: { answers: false } });
    const result = s.run.run();
    await s.grant();
    // No clock answer at the start either.
    await s.at(plan.clockTimeoutMs);
    s.run.stop();
    await s.settle();
    await s.at(plan.clockTimeoutMs * 2);
    expect(s.workers[0]!.terminated).toBe(false);
    await s.at(plan.clockTimeoutMs * 2 + plan.recordTimeoutMs);
    const record = await result;
    expect(record.paths[0]).toMatchObject({ workerRecord: null, recordUnavailable: true });
    expect(record.paths[0]!.clockChecks.every((c) => c.receivedMs === null && c.workerMs === null)).toBe(true);
    expect(s.workers[0]!.terminated).toBe(true);
    expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
  });

  it("the acquired track's ended event ends the trial as camera-ended", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    s.original.endExternally();
    await s.settle();
    expect((await result).endedBy).toBe("camera-ended");
    expect(s.workers.every((w) => w.terminated)).toBe(true);
  });

  it("stop before the camera is granted ends the trial at once; a stream that arrives later is stopped", async () => {
    const s = setup();
    const result = s.run.run();
    s.run.stop();
    const record = await result;
    expect(record.endedBy).toBe("stopped");
    s.userMedia.resolve(s.stream);
    await s.settle();
    expect(s.original.stop).toHaveBeenCalled();
    expect(s.workers).toHaveLength(0);
  });

  it("the record keeps no device identifiers", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    s.run.stop();
    await s.settle();
    expect(JSON.stringify(await result)).not.toMatch(/secret-/);
  });
});
