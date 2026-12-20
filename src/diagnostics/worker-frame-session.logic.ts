import { FrameStreamReader, type FrameArrival } from "./frame-stream-reader.logic";
import type { SessionTimer } from "./perception-benchmark.logic";
import { TrackFrameProbe, type CreateTrackProcessor } from "./track-frame-probe.logic";
import {
  pageMessageOf,
  type WorkerCounterSample,
  type WorkerPathEnd,
  type WorkerPathRecord,
  type WorkerStartupFailure,
  type WorkerToPage,
} from "./worker-delivery-protocol.contracts";

/**
 * The worker side of one X2 path (docs/ARCHITECTURE.md, "X2 experiment
 * page"): reports what the worker has, starts reading what the page
 * transferred, runs the heartbeat, answers clock checks, and sends its record
 * once, when the page says the trial has ended. Development-only.
 *
 * Everything is measured on the worker's clock and buffered here. While
 * reading, the worker sends only a progress count with each heartbeat, so the
 * page's scheduling can't delay or drop a worker-side timestamp.
 *
 * Frames are closed as soon as their timestamp is read (FrameStreamReader).
 * In O2a the session's TrackFrameProbe owns the transferred track and stops it.
 */

/** What the session needs from the worker, injectable for tests. */
export interface WorkerSessionServices {
  post(message: WorkerToPage): void;
  /** The worker's clock: `performance.now()`. */
  timer: SessionTimer;
  /** The worker's `performance.timeOrigin`. */
  timeOriginMs: number;
  /** The worker's own `MediaStreamTrackProcessor`, or null where it has none. */
  createTrackProcessor: CreateTrackProcessor | null;
  videoFrameInWorker: boolean;
}

export const WORKER_HEARTBEAT_MS = 1_000;

type Reading = { stop(): void; counters(): WorkerCounterSample | null };

export class WorkerFrameSession {
  private reading: Reading | null = null;
  private started = false;
  private finished = false;
  private readStartedMs: number | null = null;
  private readEndedMs: number | null = null;
  private end: WorkerPathEnd | null = null;
  private error: string | null = null;
  private readonly arrivals: FrameArrival[] = [];
  private readonly heartbeats: number[] = [];
  private readonly counters: WorkerCounterSample[] = [];
  private heartbeat: unknown = null;

  constructor(
    private readonly services: WorkerSessionServices,
    private readonly heartbeatMs = WORKER_HEARTBEAT_MS,
  ) {}

  /** Tells the page the worker runs, what it has, and its clock's origin. */
  announce(): void {
    this.services.post({
      type: "ready",
      processorInWorker: this.services.createTrackProcessor !== null,
      videoFrameInWorker: this.services.videoFrameInWorker,
      timeOriginMs: this.services.timeOriginMs,
    });
  }

  receive(data: unknown): void {
    const message = pageMessageOf(data);
    if (!message) return;
    switch (message.type) {
      case "clock":
        this.services.post({ type: "clock", id: message.id, workerMs: this.now() });
        return;
      case "finish":
        this.finish();
        return;
      case "start-o2a":
        this.startO2a(message.track);
        return;
      case "start-o2b":
        this.startO2b(message.readable);
        return;
    }
  }

  private startO2a(track: MediaStreamTrack): void {
    if (!this.claimStart()) {
      track.stop();
      return;
    }
    const create = this.services.createTrackProcessor;
    if (!create) {
      // The transferred track is this worker's now; nothing will read it.
      track.stop();
      this.startupFailed("no-processor-in-worker");
      return;
    }
    const probe = new TrackFrameProbe(track, create, () => this.now());
    this.reading = {
      stop: () => probe.stop(),
      counters: () => {
        const counters = probe.counters();
        return counters ? { atMs: this.now(), ...counters } : null;
      },
    };
    // Before the reader starts, a failure can only be the processor's construction (the probe stops the track).
    this.read((onStarted) => probe.run((arrival) => this.arrivals.push(arrival), onStarted), "processor-construction-failed");
  }

  private startO2b(readable: ReadableStream): void {
    if (!this.claimStart()) {
      readable.cancel().catch(() => undefined);
      return;
    }
    const reader = new FrameStreamReader(readable, () => this.now());
    this.reading = { stop: () => reader.stop(), counters: () => null };
    this.read((onStarted) => reader.run((arrival) => this.arrivals.push(arrival), onStarted), "reader-start-failed");
  }

  /** One start per session; a start after finish is refused too. */
  private claimStart(): boolean {
    if (this.started || this.finished) return false;
    this.started = true;
    return true;
  }

  /**
   * Runs a reader. "reading" is reported only once it has started; a
   * failure before that is a startup failure, after it a read failure.
   */
  private read(run: (onStarted: () => void) => Promise<void>, startupFailure: WorkerStartupFailure): void {
    const running = run(() => {
      if (this.end !== null) return;
      this.readStartedMs = this.now();
      this.services.post({ type: "status", status: "reading", atMs: this.readStartedMs });
      this.scheduleHeartbeat();
    });
    running.then(
      () => {
        if (this.finished || this.end !== null) return;
        this.stopReading("stream-ended");
        this.services.post({ type: "status", status: "stream-ended", atMs: this.readEndedMs ?? this.now() });
      },
      (error: unknown) => {
        if (this.finished || this.end !== null) return;
        const message = error instanceof Error ? error.message : String(error);
        if (this.readStartedMs === null) {
          this.startupFailed(startupFailure, message);
          return;
        }
        this.stopReading("failed", message);
        this.services.post({ type: "status", status: "failed", error: message, atMs: this.readEndedMs! });
      },
    );
  }

  private startupFailed(reason: WorkerStartupFailure, error?: string): void {
    this.stopReading("unavailable", error);
    this.services.post({ type: "status", status: "unavailable", reason, ...(error !== undefined ? { error } : {}), atMs: this.now() });
  }

  /** A chained timer: each beat schedules the next, so a late beat shows as a gap, not as a burst. */
  private scheduleHeartbeat(): void {
    this.heartbeat = this.services.timer.setTimeout(() => {
      this.heartbeat = null;
      if (this.end !== null) return;
      this.heartbeats.push(this.now());
      const sample = this.reading?.counters() ?? null;
      if (sample) this.counters.push(sample);
      this.services.post({ type: "progress", frames: this.arrivals.length, heartbeats: this.heartbeats.length });
      this.scheduleHeartbeat();
    }, this.heartbeatMs);
  }

  private stopReading(end: WorkerPathEnd, error?: string): void {
    if (this.end !== null) return;
    this.end = end;
    if (error !== undefined) this.error = error;
    if (this.readStartedMs !== null) this.readEndedMs = this.now();
    if (this.heartbeat !== null) this.services.timer.clearTimeout(this.heartbeat);
    this.heartbeat = null;
    this.reading?.stop();
  }

  /** Stops reading at once, then sends the record. Answered once; clock checks are still answered after it. */
  private finish(): void {
    if (this.finished) return;
    this.stopReading("finished");
    this.finished = true;
    this.services.post({ type: "record", record: this.record() });
  }

  private record(): WorkerPathRecord {
    return {
      readStartedMs: this.readStartedMs,
      readEndedMs: this.readEndedMs,
      end: this.end,
      error: this.error,
      arrivals: [...this.arrivals],
      heartbeats: [...this.heartbeats],
      counters: [...this.counters],
    };
  }

  private now(): number {
    return this.services.timer.now();
  }
}
