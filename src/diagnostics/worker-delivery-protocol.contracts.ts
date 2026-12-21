import type { FrameArrival, ProbeVideoFrame } from "./frame-stream-reader.logic";
import type { ProcessorCounters } from "./track-frame-probe.logic";

/**
 * Experiment X2's messages between the page and one path's dedicated worker
 * (docs/ARCHITECTURE.md, "X2 experiment page"). Development-only.
 *
 * Each path has its own worker, so no message names its path. Times measured
 * in the worker are on the worker's own clock (its `performance.now()`); the
 * worker reports its `performance.timeOrigin` once, and the page converts.
 */

/** The two worker acquisition paths (docs: "Options compared"). */
export type WorkerPath = "o2a" | "o2b";

export const WORKER_PATHS: readonly WorkerPath[] = ["o2a", "o2b"];

export type PageToWorker =
  /** O2a: a clone of the camera track, transferred; the worker creates the processor and owns the track. */
  | { readonly type: "start-o2a"; readonly track: MediaStreamTrack }
  /** O2b: the page-side processor's readable stream, transferred; the worker reads it. */
  | { readonly type: "start-o2b"; readonly readable: ReadableStream<ProbeVideoFrame> }
  /** A clock check: the worker answers at once with its own time. */
  | { readonly type: "clock"; readonly id: number }
  /** The trial has ended: stop reading and the heartbeat, then send the record. */
  | { readonly type: "finish" };

/** Why a worker's path ended, as the worker saw it. */
export type WorkerPathEnd = "finished" | "stream-ended" | "unavailable" | "failed";

/** A processor counter reading in the worker (O2a), with the heartbeat it was read on. */
export interface WorkerCounterSample extends ProcessorCounters {
  readonly atMs: number;
}

/** Everything one worker measured, on the worker's clock. Image-free. Sent once, when the page says finish. */
export interface WorkerPathRecord {
  /** When the reader started; null if it never did. */
  readonly readStartedMs: number | null;
  /** When the worker stopped reading (finish, stream end or failure); null if it never read. */
  readonly readEndedMs: number | null;
  readonly end: WorkerPathEnd | null;
  readonly error: string | null;
  readonly arrivals: readonly FrameArrival[];
  /** When each heartbeat actually ran. */
  readonly heartbeats: readonly number[];
  /** O2a only, where the browser has the counters: one sample per heartbeat. Empty otherwise. */
  readonly counters: readonly WorkerCounterSample[];
}

/**
 * Why the worker couldn't start reading what it was given:
 * - "no-processor-in-worker": O2a, the worker has no `MediaStreamTrackProcessor`;
 * - "processor-construction-failed": O2a, creating the processor on the transferred track threw;
 * - "reader-start-failed": O2b, reading the transferred stream couldn't start.
 */
export type WorkerStartupFailure = "no-processor-in-worker" | "processor-construction-failed" | "reader-start-failed";

/** A status the worker reports. `atMs` is when it happened, on the worker's clock; the page records when it received it apart. */
export type WorkerStatus =
  /** The worker's reader has started: the stream is locked and the first read requested. */
  | { readonly type: "status"; readonly status: "reading"; readonly atMs: number }
  | { readonly type: "status"; readonly status: "unavailable"; readonly reason: WorkerStartupFailure; readonly error?: string; readonly atMs: number }
  /** The stream ended without the page asking. */
  | { readonly type: "status"; readonly status: "stream-ended"; readonly atMs: number }
  /** Reading failed after it had started. */
  | { readonly type: "status"; readonly status: "failed"; readonly error: string; readonly atMs: number };

export type WorkerToPage =
  /** Sent once the worker's code runs: what the worker has, and its clock's origin. */
  | {
      readonly type: "ready";
      readonly processorInWorker: boolean;
      readonly videoFrameInWorker: boolean;
      /** The worker's `performance.timeOrigin`, in ms since the epoch. */
      readonly timeOriginMs: number;
    }
  | WorkerStatus
  /** With each heartbeat, for the page's display only: counts, not measurements. */
  | { readonly type: "progress"; readonly frames: number; readonly heartbeats: number }
  | { readonly type: "clock"; readonly id: number; readonly workerMs: number }
  | { readonly type: "record"; readonly record: WorkerPathRecord };

const WORKER_MESSAGE_TYPES = new Set<WorkerToPage["type"]>(["ready", "status", "progress", "clock", "record"]);

/** A message from a path's worker, or null for anything else. The worker is this page's own code, so the check is by type only. */
export function workerMessageOf(data: unknown): WorkerToPage | null {
  if (typeof data !== "object" || data === null) return null;
  const type = (data as { type?: unknown }).type;
  return typeof type === "string" && WORKER_MESSAGE_TYPES.has(type as WorkerToPage["type"]) ? (data as WorkerToPage) : null;
}

/** A page message, or null for anything else. */
export function pageMessageOf(data: unknown): PageToWorker | null {
  if (typeof data !== "object" || data === null) return null;
  const type = (data as { type?: unknown }).type;
  return type === "start-o2a" || type === "start-o2b" || type === "clock" || type === "finish" ? (data as PageToWorker) : null;
}
