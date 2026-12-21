import { CameraFrameSource, negotiatedSettings } from "../capture/cameraFrameSource";
import type { SessionTimer } from "./perception-benchmark.logic";
import { countersOf, type CreateTrackProcessor, type ProbeTrackProcessor, type ProcessorCounters } from "./track-frame-probe.logic";
import { workerMessageOf, type PageToWorker, type WorkerPath, type WorkerPathRecord, type WorkerToPage } from "./worker-delivery-protocol.contracts";
import {
  FINAL_PATH_STATUSES,
  pathsOf,
  WorkerDeliveryTrial,
  type LifecycleEventType,
  type PageVisibility,
  type PathSelection,
  type PathStatus,
  type PathStatusChange,
  type UnavailableReason,
  type WorkerTrialCondition,
  type WorkerTrialEnd,
  type WorkerTrialRecord,
} from "./worker-delivery-trial.logic";

/**
 * One trial of experiment X2 from camera start to release
 * (docs/ARCHITECTURE.md, "X2 experiment page"). The run owns the camera and
 * every worker for the trial: it acquires one stream, detects and starts each
 * selected path on its own clone of the video track and in its own worker,
 * waits until every path has settled, sequences the phases, and releases
 * everything. Development-only.
 *
 * The paths are independent: a path that is unavailable, fails or ends is
 * recorded on that path, and the trial goes on while any path is reading.
 *
 * Two ways to release: the orderly release (the trial completed, was
 * stopped, the camera ended or no path is reading) collects each worker's
 * record before stopping anything on the page; the teardown (the page is
 * being hidden or unloaded) stops every page track and terminates every
 * worker at once, and the workers' buffered measurements are lost.
 */

/** Durations and waits. Protocol settings, not acceptance thresholds. */
export interface WorkerTrialPlan {
  /** From the moment every path has settled; excluded from every phase. */
  readonly warmUpMs: number;
  readonly beforeMs: number;
  /** The visible condition's length; the minimized condition ends when the operator returns. */
  readonly visibleConditionMs: number;
  readonly afterMs: number;
  /** The hidden span the operator is asked for in the minimized condition. Shown, not enforced. */
  readonly plannedHiddenMs: number;
  /** How long a worker has to report ready before its path is `worker-unavailable`. */
  readonly readyTimeoutMs: number;
  /** After a successful transfer, how long the worker has to report that its reader started (or why not) before the path is `reader-not-started`. */
  readonly readerStartTimeoutMs: number;
  /** How long the release waits for each worker's record. */
  readonly recordTimeoutMs: number;
  /** How long a clock check waits for the worker's answer. */
  readonly clockTimeoutMs: number;
}

export const X2_TRIAL_PLAN: WorkerTrialPlan = {
  warmUpMs: 5_000,
  beforeMs: 30_000,
  visibleConditionMs: 60_000,
  afterMs: 30_000,
  plannedHiddenMs: 20 * 60_000,
  readyTimeoutMs: 5_000,
  readerStartTimeoutMs: 5_000,
  recordTimeoutMs: 3_000,
  clockTimeoutMs: 1_000,
};

/** One path's worker as the run uses it. `post` throws when a transfer fails (for example `DataCloneError`). */
export interface PathWorker {
  post(message: PageToWorker, transfer?: Transferable[]): void;
  terminate(): void;
}

/** The browser services a run uses, injectable for tests. */
export interface WorkerDeliveryMedia {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  /** Starts one path's worker. Its messages and errors go to the handlers. May throw where workers can't start. */
  createWorker(onMessage: (data: unknown) => void, onError: (message: string) => void): PathWorker;
  /** The page's `MediaStreamTrackProcessor`, or null where the page has none. */
  createTrackProcessor: CreateTrackProcessor | null;
  /** The page's clock: `performance.now()`. */
  timer: SessionTimer;
  /** The page's `performance.timeOrigin`. */
  timeOriginMs: number;
  visibility(): PageVisibility;
}

/** What the page shows for a path while the trial runs. Display only. */
export interface PathProgress {
  readonly status: PathStatus | null;
  readonly frames: number;
  readonly heartbeats: number;
}

type Ending = { by: WorkerTrialEnd; error?: string };

interface Waiter<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function waiter<T>(): Waiter<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type ReadyMessage = Extract<WorkerToPage, { type: "ready" }>;

/** The page side of one path. */
interface PathHandle {
  readonly path: WorkerPath;
  worker: PathWorker | null;
  readonly ready: Waiter<ReadyMessage | null>;
  readyReceived: boolean;
  /** Resolves when the worker reports its reader started, or why it couldn't. */
  readonly readerOutcome: Waiter<void>;
  readonly record: Waiter<WorkerPathRecord>;
  readonly clocks: Map<number, (answer: { receivedMs: number; workerMs: number }) => void>;
  /** O2b: the page-side processor, kept for its counters. */
  processor: ProbeTrackProcessor | null;
  progress: { frames: number; heartbeats: number };
}

export class WorkerDeliveryRun {
  readonly trial: WorkerDeliveryTrial;
  private readonly handles: PathHandle[];
  /** Every track on the page this trial acquired or cloned. A clone transferred to a worker is the worker's; stopping it here does nothing. */
  private tracks: MediaStreamTrack[] = [];
  private removeEndedListener: (() => void) | null = null;
  private timers: unknown[] = [];
  private nextClockId = 1;
  private started = false;
  private tornDown = false;
  private finish: ((end: Ending) => void) | null = null;
  private pendingEnd: Ending | null = null;

  constructor(
    readonly condition: WorkerTrialCondition,
    readonly selection: PathSelection,
    private readonly media: WorkerDeliveryMedia,
    private readonly plan: WorkerTrialPlan = X2_TRIAL_PLAN,
    private readonly onChange: () => void = () => undefined,
  ) {
    this.trial = new WorkerDeliveryTrial({
      condition,
      selection,
      pageTimeOriginMs: media.timeOriginMs,
      startedAtMs: media.timer.now(),
      initialVisibility: media.visibility(),
      requested: new CameraFrameSource().conditions().requested,
    });
    this.handles = pathsOf(selection).map((path) => ({
      path,
      worker: null,
      ready: waiter<ReadyMessage | null>(),
      readyReceived: false,
      readerOutcome: waiter<void>(),
      record: waiter<WorkerPathRecord>(),
      clocks: new Map(),
      processor: null,
      progress: { frames: 0, heartbeats: 0 },
    }));
  }

  /** Whether the operator can report the return now: during the minimized condition's phase. */
  get awaitingReturn(): boolean {
    return !this.trial.ended && this.trial.phase === "condition" && this.condition === "minimized";
  }

  progressOf(path: WorkerPath): PathProgress {
    const handle = this.handle(path);
    return { status: this.trial.statusOf(path), frames: handle?.progress.frames ?? 0, heartbeats: handle?.progress.heartbeats ?? 0 };
  }

  /**
   * Runs the trial and resolves with its record once every track is stopped
   * and every worker terminated. Never rejects: a failure ends the trial as
   * "failed" with its message.
   */
  async run(): Promise<WorkerTrialRecord> {
    if (this.started) throw new Error("A WorkerDeliveryRun can only run once.");
    this.started = true;
    const ended = new Promise<Ending>((resolve) => {
      this.finish = resolve;
    });
    if (this.pendingEnd) this.finish?.(this.pendingEnd);
    // Startup isn't awaited here, so Stop ends the trial at once, even while the camera prompt is open.
    else void this.acquire();

    await ended;
    if (!this.tornDown) await this.release();
    this.onChange();
    return this.trial.record;
  }

  /** The operator pressed "I'm back". Ignored outside the minimized condition's phase. */
  operatorReturned(): void {
    if (!this.awaitingReturn) return;
    this.trial.noteOperatorReturn(this.now());
    this.enter("after");
  }

  noteVisibility(state: PageVisibility): void {
    this.trial.noteVisibility(state, this.now());
  }

  noteLifecycle(type: LifecycleEventType): void {
    this.trial.noteLifecycle(type, this.now());
  }

  /** Safe to call at any time, including before the camera is granted. Releases in order, collecting the records. */
  stop(): void {
    this.end("stopped");
  }

  /**
   * The page is being hidden or unloaded (`pagehide`): asynchronous work may
   * never complete, so everything is released now, synchronously. Page tracks
   * stop, every worker is terminated without being asked for its record
   * ("forced-on-teardown"), and the workers' buffered measurements are lost.
   */
  teardown(): void {
    if (this.tornDown) return;
    this.tornDown = true;
    this.end("page-hidden");
    this.stopTracks();
    for (const handle of this.handles) {
      if (handle.worker) {
        handle.worker.terminate();
        handle.worker = null;
        this.trial.setCleanup(handle.path, "forced-on-teardown");
      }
      this.trial.setCleanup(handle.path, "no-worker");
    }
  }

  private async acquire(): Promise<void> {
    try {
      const { width, height, frameRate } = this.trial.record.requested;
      const stream = await this.media.getUserMedia({
        audio: false,
        video: { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } },
      });
      this.tracks.push(...stream.getTracks());
      if (this.pendingEnd) {
        this.stopTracks();
        return;
      }
      const original = stream.getVideoTracks()[0];
      if (!original) throw new Error("The camera stream has no video track.");
      // stop() doesn't fire "ended", so the event means the camera track ended without this trial stopping it.
      const onEnded = () => this.end("camera-ended");
      original.addEventListener("ended", onEnded);
      this.removeEndedListener = () => original.removeEventListener("ended", onEnded);
      this.trial.setNegotiated(negotiatedSettings(stream));
      this.trial.beginPhase("starting", this.now(), null);
      this.onChange();
      // Each path starts on its own; the warm-up begins once all have settled.
      await Promise.all(this.handles.map((handle) => this.startPath(handle, original)));
      if (this.pendingEnd) return;
      if (!this.anyPathReading()) {
        this.end("no-path-reading");
        return;
      }
      this.trial.beginPhase("warm-up", this.now(), this.o2bCounters());
      this.after(this.plan.warmUpMs, () => this.enter("before"));
      this.onChange();
    } catch (error) {
      this.end("failed", error);
    }
  }

  /**
   * Detection and start for one path, step by step, each bounded in time.
   * Resolves once the path has settled: reading, or a recorded unsuccessful
   * startup. Every outcome is recorded on the path only.
   */
  private async startPath(handle: PathHandle, original: MediaStreamTrack): Promise<void> {
    const { path } = handle;
    const create = this.media.createTrackProcessor;
    if (path === "o2b") {
      this.trial.noteDetection(path, { processorOnPage: create !== null });
      if (!create) return this.unavailable(handle, "no-processor-on-page");
    }

    try {
      handle.worker = this.media.createWorker(
        (data) => this.onWorkerMessage(handle, data),
        (message) => this.onWorkerError(handle, message),
      );
    } catch (error) {
      this.trial.noteDetection(path, { workerReady: false });
      return this.unavailable(handle, "worker-unavailable", error);
    }
    const ready = await this.within(handle.ready.promise, this.plan.readyTimeoutMs);
    if (this.pendingEnd) return;
    if (!ready) {
      this.trial.noteDetection(path, { workerReady: false });
      handle.worker?.terminate();
      handle.worker = null;
      this.trial.setCleanup(path, "terminated-at-startup");
      return this.unavailable(handle, "worker-unavailable");
    }
    this.trial.noteDetection(path, { workerReady: true, processorInWorker: ready.processorInWorker, videoFrameInWorker: ready.videoFrameInWorker });
    this.trial.setWorkerTimeOrigin(path, ready.timeOriginMs);
    await this.checkClock(handle, "start");
    // The path may have become final while the clock was checked (a worker error): it goes no further.
    if (this.startupOver(handle)) return;

    let clone: MediaStreamTrack;
    try {
      clone = original.clone();
    } catch (error) {
      this.trial.noteDetection(path, { cloned: false });
      return this.unavailable(handle, "clone-failed", error);
    }
    this.tracks.push(clone);
    this.trial.noteDetection(path, { cloned: true });

    let message: PageToWorker;
    let transfer: Transferable;
    if (path === "o2a") {
      message = { type: "start-o2a", track: clone };
      transfer = clone as unknown as Transferable;
    } else {
      let processor: ProbeTrackProcessor;
      try {
        processor = create!(clone);
      } catch (error) {
        clone.stop();
        this.trial.noteDetection(path, { processorCreated: false });
        return this.unavailable(handle, "processor-construction-failed", error);
      }
      handle.processor = processor;
      this.trial.noteDetection(path, { processorCreated: true });
      message = { type: "start-o2b", readable: processor.readable };
      transfer = processor.readable as unknown as Transferable;
    }
    try {
      handle.worker.post(message, [transfer]);
    } catch (error) {
      // Nothing reached the worker; the clone is still the page's.
      clone.stop();
      this.trial.noteDetection(path, { transferred: false });
      return this.unavailable(handle, path === "o2a" ? "track-not-transferable" : "stream-not-transferable", error);
    }
    this.trial.noteDetection(path, { transferred: true });

    // The worker now reports "reading" or why it couldn't start; it gets a bounded time to do so.
    const reported = await this.within(handle.readerOutcome.promise.then(() => true), this.plan.readerStartTimeoutMs);
    if (this.pendingEnd || reported) return;
    // Tell the worker to stop whatever it may still start; a late report is recorded as ignored.
    this.post(handle, { type: "finish" });
    this.trial.noteDetection(path, { readerStarted: false });
    this.unavailable(handle, "reader-not-started");
  }

  /**
   * Whether this path's startup must stop after a wait: the trial is ending,
   * the worker is gone, or the path's status is already final. Nothing more
   * is acquired or transferred for it then.
   */
  private startupOver(handle: PathHandle): boolean {
    const status = this.trial.statusOf(handle.path);
    return this.pendingEnd !== null || !handle.worker || (status !== null && FINAL_PATH_STATUSES.includes(status));
  }

  private onWorkerMessage(handle: PathHandle, data: unknown): void {
    const message = workerMessageOf(data);
    if (!message) return;
    switch (message.type) {
      case "ready":
        handle.readyReceived = true;
        handle.ready.resolve(message);
        return;
      case "clock":
        handle.clocks.get(message.id)?.({ receivedMs: this.now(), workerMs: message.workerMs });
        handle.clocks.delete(message.id);
        return;
      case "progress":
        handle.progress = { frames: message.frames, heartbeats: message.heartbeats };
        return;
      case "record":
        handle.record.resolve(message.record);
        return;
      case "status": {
        const report: PathStatusChange = {
          atMs: this.now(),
          workerAtMs: message.atMs,
          status: message.status,
          ...(message.status === "unavailable" ? { reason: message.reason } : {}),
          ...("error" in message && message.error !== undefined ? { error: message.error } : {}),
        };
        const applied = this.trial.noteStatus(handle.path, report);
        if (!applied) return;
        if (message.status === "reading") this.trial.noteDetection(handle.path, { readerStarted: true });
        if (message.status === "unavailable") this.trial.noteDetection(handle.path, { readerStarted: false, reason: message.reason, error: message.error ?? null });
        if (message.status === "reading" || message.status === "unavailable") handle.readerOutcome.resolve();
        this.onChange();
        this.endIfStartedAndNoPathReading();
        return;
      }
    }
  }

  /** A worker error before ready makes the path unavailable (the ready wait ends); after it, a reading path failed. */
  private onWorkerError(handle: PathHandle, message: string): void {
    if (!handle.readyReceived) {
      handle.ready.resolve(null);
      return;
    }
    if (!this.trial.noteStatus(handle.path, { atMs: this.now(), status: "failed", error: `worker error: ${message}` })) return;
    handle.readerOutcome.resolve();
    this.onChange();
    this.endIfStartedAndNoPathReading();
  }

  private unavailable(handle: PathHandle, reason: UnavailableReason, error?: unknown): void {
    const message = error === undefined ? null : messageOf(error);
    if (!this.trial.noteStatus(handle.path, { atMs: this.now(), status: "unavailable", reason, ...(message !== null ? { error: message } : {}) })) return;
    this.trial.noteDetection(handle.path, { reason, error: message });
    if (!handle.worker) this.trial.setCleanup(handle.path, "no-worker");
    this.onChange();
  }

  private anyPathReading(): boolean {
    return this.handles.some((h) => this.trial.statusOf(h.path) === "reading");
  }

  /** After startup, the trial ends early only when no selected path is still reading. */
  private endIfStartedAndNoPathReading(): void {
    if (this.trial.phase === "starting" || this.trial.phase === null) return;
    if (!this.anyPathReading()) this.end("no-path-reading");
  }

  /** A page-to-worker round trip. A missing answer is recorded as such. */
  private async checkClock(handle: PathHandle, at: "start" | "end"): Promise<void> {
    if (!handle.worker) return;
    const id = this.nextClockId++;
    const answer = waiter<{ receivedMs: number; workerMs: number } | null>();
    handle.clocks.set(id, answer.resolve);
    const sentMs = this.now();
    if (!this.post(handle, { type: "clock", id })) answer.resolve(null);
    const got = await this.within(answer.promise, this.plan.clockTimeoutMs);
    handle.clocks.delete(id);
    this.trial.addClockCheck(handle.path, { at, sentMs, receivedMs: got?.receivedMs ?? null, workerMs: got?.workerMs ?? null });
  }

  /** Posts without a transfer; false when the worker is gone or can't be told. */
  private post(handle: PathHandle, message: PageToWorker): boolean {
    try {
      if (!handle.worker) return false;
      handle.worker.post(message);
      return true;
    } catch {
      return false;
    }
  }

  private enter(phase: "before" | "condition" | "after"): void {
    if (this.trial.ended || this.pendingEnd) return;
    this.trial.beginPhase(phase, this.now(), this.o2bCounters());
    if (phase === "before") this.after(this.plan.beforeMs, () => this.enter("condition"));
    if (phase === "condition" && this.condition === "visible") this.after(this.plan.visibleConditionMs, () => this.enter("after"));
    if (phase === "after") this.after(this.plan.afterMs, () => this.end("completed"));
    this.onChange();
  }

  private o2bCounters(): ProcessorCounters | null {
    return countersOf(this.handle("o2b")?.processor ?? null);
  }

  private after(ms: number, callback: () => void): void {
    this.timers.push(this.media.timer.setTimeout(callback, ms));
  }

  /** Resolves with the promise's value, or null after `ms` on the run's timer. */
  private within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
      const timeout = this.media.timer.setTimeout(() => resolve(null), ms);
      void promise.then((value) => {
        this.media.timer.clearTimeout(timeout);
        resolve(value);
      });
    });
  }

  /** Records the end at once (the trial's measurements stop here) and starts the release. */
  private end(by: WorkerTrialEnd, error?: unknown): void {
    if (this.pendingEnd) return;
    const message = error === undefined ? undefined : messageOf(error);
    this.pendingEnd = { by, ...(message !== undefined ? { error: message } : {}) };
    this.timers.forEach((handle) => this.media.timer.clearTimeout(handle));
    this.timers = [];
    this.trial.end(this.now(), by, this.o2bCounters(), message);
    this.onChange();
    this.finish?.(this.pendingEnd);
  }

  /**
   * The orderly release. Checks each ready worker's clock once more, tells
   * it to finish, collects its record (waiting at most `recordTimeoutMs`),
   * then stops every page-side track and terminates every worker either way.
   * The end clock check comes before "finish", so the record's transfer
   * doesn't lengthen its round trip. The page's tracks stop after the
   * records, so an O2b stream isn't seen to end before its worker has been
   * told to finish; nothing measured after the trial's end is used.
   */
  private async release(): Promise<void> {
    const asked = this.handles.filter((h) => h.worker && h.readyReceived);
    await Promise.all(
      asked.map(async (handle) => {
        await this.checkClock(handle, "end");
        if (this.tornDown) return;
        this.post(handle, { type: "finish" });
        const record = await this.within(handle.record.promise, this.plan.recordTimeoutMs);
        if (this.tornDown) return;
        this.trial.setWorkerRecord(handle.path, record);
        this.trial.setCleanup(handle.path, record ? "acknowledged" : "forced-after-timeout");
      }),
    );
    if (this.tornDown) return;
    this.stopTracks();
    for (const handle of this.handles) {
      // A worker still here that wasn't asked never reported ready: the trial ended during its startup.
      if (handle.worker) this.trial.setCleanup(handle.path, "terminated-at-startup");
      handle.worker?.terminate();
      handle.worker = null;
      this.trial.setCleanup(handle.path, "no-worker");
    }
  }

  private stopTracks(): void {
    this.removeEndedListener?.();
    this.removeEndedListener = null;
    this.tracks.forEach((track) => track.stop());
  }

  private handle(path: WorkerPath): PathHandle | undefined {
    return this.handles.find((h) => h.path === path);
  }

  private now(): number {
    return this.media.timer.now();
  }
}
