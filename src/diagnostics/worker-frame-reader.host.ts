import { browserSessionTimer } from "./perception-benchmark.logic";
import { browserTrackProcessorFactory } from "./track-frame-probe.logic";
import type { WorkerToPage } from "./worker-delivery-protocol.contracts";
import { WorkerFrameSession } from "./worker-frame-session.logic";

/**
 * Experiment X2's worker entry (docs/ARCHITECTURE.md, "X2 experiment page"):
 * starts one path's WorkerFrameSession in this dedicated worker, with the
 * worker's own clock and its own `MediaStreamTrackProcessor`, where it has
 * one. The page creates one worker per path. Development-only.
 */

/** The parts of the dedicated worker's global scope used here; the app's typings describe a window. */
interface DedicatedWorkerScope {
  postMessage(message: WorkerToPage): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

const scope = globalThis as unknown as DedicatedWorkerScope;

const session = new WorkerFrameSession({
  post: (message) => scope.postMessage(message),
  timer: browserSessionTimer,
  timeOriginMs: performance.timeOrigin,
  // Feature detection in the worker: null where the worker has no processor.
  createTrackProcessor: browserTrackProcessorFactory(globalThis),
  videoFrameInWorker: typeof (globalThis as { VideoFrame?: unknown }).VideoFrame === "function",
});

scope.addEventListener("message", (event) => session.receive(event.data));
session.announce();
