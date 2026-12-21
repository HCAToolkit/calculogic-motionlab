import { describe, expect, it, vi } from "vitest";
import { deferred, flush, ManualSessionTimer } from "../testSupport/fakes";
import type { ProbeVideoFrame } from "./frame-stream-reader.logic";
import type { ProbeTrackProcessor } from "./track-frame-probe.logic";
import type { PageToWorker } from "./worker-delivery-protocol.contracts";
import { WorkerDeliveryRun, X2_TRIAL_PLAN, type PathWorker, type WorkerDeliveryMedia } from "./worker-delivery-run.logic";
import type { PathSelection, WorkerTrialCondition } from "./worker-delivery-trial.logic";
import { trialReport } from "./worker-delivery-trial.results";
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
  /** The worker drops the start message: it never reports reading or why not, but still answers clock checks and finish. */
  ignoreStart?: boolean;
  /** O2a: creating the processor in the worker throws. */
  processorThrows?: boolean;
  /** The worker drops clock checks, so the page waits out the check's bound. */
  ignoreClock?: boolean;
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
  /** While held, the worker's messages wait, as when the page is frozen; `deliver` releases them. */
  private held: unknown[] | null = null;
  private readonly onMessage: (data: unknown) => void;

  hold(): void {
    this.held = [];
  }

  deliver(): void {
    const held = this.held ?? [];
    this.held = null;
    held.forEach((m) => this.onMessage(m));
  }

  /** A message from the worker that its session didn't send (for a late or stray report). */
  emit(message: unknown): void {
    this.onMessage(message);
  }

  /** An uncaught error in the worker, as its error event reports it. */
  fail(message: string): void {
    this.onError(message);
  }

  constructor(
    onMessage: (data: unknown) => void,
    private readonly onError: (message: string) => void,
    private readonly behavior: WorkerBehavior,
    timer: ManualSessionTimer,
    private readonly log: string[],
  ) {
    this.onMessage = onMessage;
    this.session = new WorkerFrameSession({
      post: (message) =>
        setTimeout(() => {
          if (this.terminated) return;
          if (this.held) this.held.push(message);
          else onMessage(message);
        }, 0),
      timer,
      timeOriginMs: 1_000,
      createTrackProcessor:
        behavior.processorInWorker === false
          ? null
          : () => {
              if (behavior.processorThrows) throw new Error("bad track");
              return { readable: this.workerStream.readable };
            },
      videoFrameInWorker: true,
    });
    if (behavior.ready !== false) setTimeout(() => !this.terminated && this.session.announce(), 0);
  }

  post(message: PageToWorker, transfer: Transferable[] = []): void {
    if (transfer.length > 0 && this.behavior.refuseTransfer) throw new DOMException("not transferable", "DataCloneError");
    this.posts.push(message);
    this.log.push(`post:${message.type}`);
    setTimeout(() => {
      if (this.terminated || this.behavior.answers === false) return;
      if (this.behavior.ignoreStart && message.type.startsWith("start-")) return;
      if (this.behavior.ignoreClock && message.type === "clock") return;
      this.session.receive(message);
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
    pageProcessorThrows?: boolean;
    workersStart?: boolean;
    cloneThrows?: boolean;
  } = {},
) {
  const timer = new ManualSessionTimer();
  const original = new FakeTrack();
  if (options.cloneThrows) {
    original.clone = () => {
      throw new Error("clone refused");
    };
  }
  const stream = { getVideoTracks: () => [original], getTracks: () => [original] } as unknown as MediaStream;
  const userMedia = deferred<MediaStream>();
  const log: string[] = [];
  const workers: FakeWorker[] = [];
  const pageStreams: ReturnType<typeof fakeStream>[] = [];
  const order: ("o2a" | "o2b")[] = options.selection === "o2a-only" ? ["o2a"] : options.selection === "o2b-only" ? ["o2b"] : ["o2a", "o2b"];
  let created = 0;
  const media: WorkerDeliveryMedia = {
    getUserMedia: vi.fn(() => userMedia.promise),
    createWorker: (onMessage, onError) => {
      if (options.workersStart === false) throw new Error("workers unavailable");
      // Workers are created in path order, but O2b may be skipped before its worker exists.
      const path = order[created++]!;
      const worker = new FakeWorker(onMessage, onError, (path === "o2a" ? options.o2a : options.o2b) ?? {}, timer, log);
      workers.push(worker);
      return worker;
    },
    createTrackProcessor:
      options.pageProcessor === false
        ? null
        : (track) => {
            if (options.pageProcessorThrows) throw new Error("processor refused");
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
      cloned: true,
      processorCreated: null,
      transferred: false,
      readerStarted: null,
      reason: "track-not-transferable",
      error: "not transferable",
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
      ["starting", true],
      ["warm-up", true],
      ["before", true],
      ["condition", true],
      ["after", true],
    ]);
    // O2b's page-side counters are read at each phase end once its processor exists.
    expect(record.phases.slice(1).every((p) => p.o2bPageCountersAtEnd?.totalFrames === 50)).toBe(true);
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
    // The outcome stays "reading" (read until the end); retrieving the record is recorded apart.
    expect(record.paths.map((p) => p.statusChanges.at(-1)!.status)).toEqual(["reading", "reading"]);
    expect(record.paths.map((p) => p.cleanup)).toEqual(["acknowledged", "acknowledged"]);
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
    expect(record.paths[0]).toMatchObject({ workerRecord: null, recordUnavailable: true, cleanup: "forced-after-timeout" });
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

describe("WorkerDeliveryRun: bounded startup (X2-R3)", () => {
  it("a worker that accepts the transfer but never reports is reader-not-started after the bound, is told to finish, and a late report is ignored", async () => {
    const s = setup({ o2a: { ignoreStart: true } });
    void s.run.run();
    await s.grant();
    expect(s.run.trial.statusOf("o2a")).toBe("detecting");
    expect(s.run.trial.phase).toBe("starting");
    await s.at(plan.readerStartTimeoutMs);
    expect(s.run.trial.statusOf("o2a")).toBe("unavailable");
    const o2a = s.run.trial.record.paths[0]!;
    expect(o2a.detection).toMatchObject({ transferred: true, readerStarted: false, reason: "reader-not-started" });
    expect(s.workers[0]!.posts.at(-1)).toEqual({ type: "finish" });
    // The trial settles and goes on with O2b.
    expect(s.run.trial.phase).toBe("warm-up");
    s.workers[0]!.emit({ type: "status", status: "reading", atMs: plan.readerStartTimeoutMs + 1 });
    await s.settle();
    expect(s.run.trial.statusOf("o2a")).toBe("unavailable");
    expect(s.run.trial.record.paths[0]!.ignoredStatusReports).toMatchObject([{ status: "reading" }]);
    s.run.stop();
  });

  it("the warm-up starts only once every path has settled, so the baseline never begins during startup", async () => {
    const s = setup({ o2a: { ready: false } });
    void s.run.run();
    await s.grant();
    expect(s.run.trial.statusOf("o2b")).toBe("reading");
    expect(s.run.trial.phase).toBe("starting");
    await s.at(plan.readyTimeoutMs);
    expect(s.run.trial.phase).toBe("warm-up");
    expect(s.run.trial.record.phases.find((p) => p.name === "warm-up")!.startMs).toBe(plan.readyTimeoutMs);
    await s.at(plan.readyTimeoutMs + plan.warmUpMs);
    expect(s.run.trial.phase).toBe("before");
    s.run.stop();
  });

  it("tells cloning, page-side processor construction, transfer and worker-side construction failures apart", async () => {
    const clone = setup({ cloneThrows: true });
    const cloneRecord = clone.run.run();
    await clone.grant();
    expect((await cloneRecord).paths.map((p) => [p.detection.reason, p.detection.error])).toEqual([
      ["clone-failed", "clone refused"],
      ["clone-failed", "clone refused"],
    ]);

    const page = setup({ selection: "o2b-only", pageProcessorThrows: true });
    const pageRecord = page.run.run();
    await page.grant();
    expect((await pageRecord).paths[0]!.detection).toMatchObject({ cloned: true, processorCreated: false, transferred: null, reason: "processor-construction-failed", error: "processor refused" });
    expect(page.original.clones[0]!.stop).toHaveBeenCalled();

    const worker = setup({ selection: "o2a-only", o2a: { processorThrows: true } });
    const workerRecord = worker.run.run();
    await worker.grant();
    const [o2a] = (await workerRecord).paths;
    expect(o2a!.detection).toMatchObject({ transferred: true, readerStarted: false, reason: "processor-construction-failed", error: "bad track" });
    expect(o2a!.statusChanges.at(-1)).toMatchObject({ status: "unavailable", reason: "processor-construction-failed", workerAtMs: 0 });
  });

  it("ends as no-path-reading once startup settles with no path reading", async () => {
    const s = setup({ o2a: { refuseTransfer: true }, o2b: { refuseTransfer: true } });
    const result = s.run.run();
    await s.grant();
    const record = await result;
    expect(record.endedBy).toBe("no-path-reading");
    expect(record.phases.map((p) => p.name)).toEqual(["starting"]);
  });
});

describe("WorkerDeliveryRun: outcomes and record collection kept apart (X2-R2)", () => {
  it("an unavailable path stays unavailable when its worker's record is collected", async () => {
    const s = setup({ o2a: { refuseTransfer: true } });
    const result = s.run.run();
    await s.grant();
    s.run.stop();
    await s.settle();
    const [o2a, o2b] = (await result).paths;
    expect(o2a!.statusChanges.at(-1)!.status).toBe("unavailable");
    expect(o2a!.cleanup).toBe("acknowledged");
    expect(o2a!.workerRecord).not.toBeNull();
    expect(o2b!.statusChanges.at(-1)!.status).toBe("reading");
  });

  it("keeps when the worker reported a status apart from when the page received it", async () => {
    const s = setup({ selection: "o2b-only" });
    void s.run.run();
    await s.grant();
    s.workers[0]!.hold();
    await s.at(1_000);
    s.pageStreams[0]!.end(); // The stream ends in the worker at 1 s, while the page isn't receiving.
    await s.settle();
    await s.at(9_000);
    s.workers[0]!.deliver();
    await s.settle();
    expect(s.run.trial.record.paths[0]!.statusChanges.at(-1)).toMatchObject({ status: "stream-ended", workerAtMs: 1_000, atMs: 9_000 });
  });
});

describe("WorkerDeliveryRun: teardown (X2-R4)", () => {
  it("pagehide releases at once: page tracks stopped and workers terminated synchronously, without asking for records", async () => {
    const s = setup();
    const result = s.run.run();
    await s.grant();
    const postsBefore = s.workers.map((w) => w.posts.length);
    s.run.teardown();
    // Synchronously, before any task runs.
    expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
    expect(s.workers.every((w) => w.terminated)).toBe(true);
    expect(s.workers.map((w) => w.posts.length)).toEqual(postsBefore);
    const record = await result;
    expect(record.endedBy).toBe("page-hidden");
    expect(record.paths.map((p) => [p.cleanup, p.workerRecord])).toEqual([
      ["forced-on-teardown", null],
      ["forced-on-teardown", null],
    ]);
  });

  it("teardown during an orderly release stops waiting and releases at once", async () => {
    const s = setup({ selection: "o2b-only", o2b: { answers: false } });
    const result = s.run.run();
    await s.grant();
    await s.at(plan.clockTimeoutMs);
    s.run.stop();
    await s.settle();
    expect(s.workers[0]!.terminated).toBe(false);
    s.run.teardown();
    expect(s.workers[0]!.terminated).toBe(true);
    expect(s.original.all.every((t) => t.readyState === "ended")).toBe(true);
    await s.at(plan.clockTimeoutMs * 3 + plan.recordTimeoutMs);
    const record = await result;
    // The trial had already ended as stopped; the release was interrupted.
    expect(record.endedBy).toBe("stopped");
    expect(record.paths[0]!.cleanup).toBe("forced-on-teardown");
  });
});

describe("WorkerDeliveryRun: late worker evidence and startup after a failure (X2-R2a, X2-R3a)", () => {
  it("a stream that ended in the worker before the trial ended, reported only afterwards, is the outcome from the record", async () => {
    const s = setup({ selection: "o2b-only" });
    const result = s.run.run();
    await s.grant();
    await s.at(1_000);
    s.workers[0]!.hold();
    s.pageStreams[0]!.end(); // The worker's stream ends at 1 s, while the page isn't receiving.
    await s.settle();
    await s.at(3_000);
    s.run.stop(); // The trial ends at 3 s, before the page has learned of the end.
    await s.settle();
    s.workers[0]!.deliver();
    await s.settle();
    await s.at(4_000);
    const record = await result;
    const [o2b] = trialReport(record).paths;
    expect(o2b).toMatchObject({
      outcome: "stream-ended",
      outcomeEvidence: "worker-record",
      pageStatusAtEnd: "reading",
      workerEnd: "stream-ended",
      record: "received",
    });
    expect(o2b!.ignoredStatusReports).toMatchObject([{ status: "stream-ended", offsetMs: 3_000, workerOffsetMs: 1_000 }]);
    expect(o2b!.reading).toMatchObject({ endedOffsetMs: 1_000 });
  });

  it("a worker error during the start clock check stops that path's startup; the other path still starts", async () => {
    const s = setup({ o2a: { ignoreClock: true } });
    void s.run.run();
    await s.grant();
    // O2a is waiting for its clock check; its worker fails meanwhile.
    s.workers[0]!.fail("boom");
    await s.settle();
    await s.at(plan.clockTimeoutMs);
    expect(s.run.trial.statusOf("o2a")).toBe("failed");
    expect(s.workers[0]!.posts.map((m) => m.type)).not.toContain("start-o2a");
    // One clone only, O2b's: nothing was acquired for the failed path.
    expect(s.original.clones).toHaveLength(1);
    expect(s.run.trial.statusOf("o2b")).toBe("reading");
    expect(s.run.trial.ended).toBe(false);
  });
});
