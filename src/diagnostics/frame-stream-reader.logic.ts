/**
 * Reads a stream of video frames and reports when each one arrived
 * (docs/ARCHITECTURE.md, "X1 experiment page" and "X2 experiment page").
 * Development-only; the production pipeline doesn't use it. Shared by X1's
 * track path and both of X2's paths, on the page or in a worker; moved out
 * of track-frame-probe.logic.ts without a change in behavior.
 *
 * Each frame is closed as soon as its timestamp is read, so the reader never
 * holds the producer's buffer. The reader owns the stream it is given: it
 * locks it, and cancels it when stopped.
 */

/** One frame's arrival. Image-free. */
export interface FrameArrival {
  /** When the read resolved, on the reading context's clock (performance.now timebase). */
  readonly arrivalMs: number;
  /** The frame's own timestamp, converted from microseconds; null when the frame has none. Its origin is the browser's, so use it only for intervals. */
  readonly sourceMs: number | null;
}

/** The parts of a `VideoFrame` the reader touches. */
export interface ProbeVideoFrame {
  readonly timestamp: number | null;
  close(): void;
}

export class FrameStreamReader {
  private reader: ReadableStreamDefaultReader<ProbeVideoFrame> | null = null;
  private started = false;
  private stopRequested = false;

  constructor(
    private readonly readable: ReadableStream<ProbeVideoFrame>,
    private readonly now: () => number,
  ) {}

  /**
   * Reads frames until stopped or until the stream ends. Resolves then;
   * rejects if a read or the consumer fails. A frame read after a stop is
   * closed and not reported. `onStarted` runs once the stream is locked and
   * the first read is about to be requested, so a caller can tell a reader
   * that never started from one that stopped.
   */
  async run(onFrame: (arrival: FrameArrival) => void, onStarted?: () => void): Promise<void> {
    if (this.started) throw new Error("A FrameStreamReader can only run once.");
    this.started = true;
    if (this.stopRequested) return;
    this.reader = this.readable.getReader();
    onStarted?.();
    while (!this.stopRequested) {
      const { value, done } = await this.reader.read();
      if (done || !value) break;
      const arrivalMs = this.now();
      const timestamp = value.timestamp;
      value.close();
      if (this.stopRequested) break;
      onFrame({ arrivalMs, sourceMs: typeof timestamp === "number" ? timestamp / 1000 : null });
    }
  }

  /** Safe to call at any time. Ends a pending read by cancelling the stream. */
  stop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    // Cancelling resolves a pending read as done; a failure to cancel has nothing left to release.
    this.reader?.cancel().catch(() => undefined);
  }
}
