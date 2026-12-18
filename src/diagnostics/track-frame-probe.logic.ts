/**
 * Experiment X1's track path (docs/ARCHITECTURE.md, "X1 experiment page"):
 * reads a camera track directly with `MediaStreamTrackProcessor`, without a
 * video element, and reports when each frame arrived. Development-only; the
 * production pipeline doesn't use it.
 *
 * Each frame is closed as soon as its timestamp is read, so the probe's own
 * handling never holds the processor's buffer. The probe owns the track it is
 * given and stops it when it is released.
 */

/** One frame's arrival on the track path. Image-free. */
export interface TrackFrameArrival {
  /** When the read resolved (performance.now timebase). */
  readonly arrivalMs: number;
  /** The frame's own timestamp, converted from microseconds; null when the frame has none. Its origin is the browser's, so use it only for intervals. */
  readonly sourceMs: number | null;
}

/** The processor's own counters, where the browser has them (Chrome 150 and later). */
export interface ProcessorCounters {
  readonly discardedFrames: number;
  readonly totalFrames: number;
}

/** The parts of a `VideoFrame` the probe touches. */
export interface ProbeVideoFrame {
  readonly timestamp: number | null;
  close(): void;
}

/** The parts of a `MediaStreamTrackProcessor` the probe touches. */
export interface ProbeTrackProcessor {
  readonly readable: ReadableStream<ProbeVideoFrame>;
  readonly discardedFrames?: number;
  readonly totalFrames?: number;
}

export type CreateTrackProcessor = (track: MediaStreamTrack) => ProbeTrackProcessor;

type TrackProcessorConstructor = new (init: { track: MediaStreamTrack }) => ProbeTrackProcessor;

/**
 * Feature detection: the page's `MediaStreamTrackProcessor`, created with the
 * default buffer size, or null where this page has none. The DOM typings
 * don't declare it, so it is looked up rather than declared globally.
 */
export function browserTrackProcessorFactory(scope: object = globalThis): CreateTrackProcessor | null {
  const constructor = (scope as { MediaStreamTrackProcessor?: TrackProcessorConstructor }).MediaStreamTrackProcessor;
  if (typeof constructor !== "function") return null;
  return (track) => new constructor({ track });
}

export class TrackFrameProbe {
  private processor: ProbeTrackProcessor | null = null;
  private reader: ReadableStreamDefaultReader<ProbeVideoFrame> | null = null;
  private started = false;
  private stopRequested = false;
  private released = false;

  constructor(
    private readonly track: MediaStreamTrack,
    private readonly createProcessor: CreateTrackProcessor,
    private readonly now: () => number,
  ) {}

  /**
   * Reads frames until stopped or until the track ends. Resolves then; rejects
   * if a read or the consumer fails. Releases the track either way.
   */
  async run(onFrame: (arrival: TrackFrameArrival) => void): Promise<void> {
    if (this.started) throw new Error("A TrackFrameProbe can only run once.");
    this.started = true;
    try {
      if (this.stopRequested) return;
      this.processor = this.createProcessor(this.track);
      this.reader = this.processor.readable.getReader();
      while (!this.stopRequested) {
        const { value, done } = await this.reader.read();
        if (done || !value) break;
        const arrivalMs = this.now();
        const timestamp = value.timestamp;
        value.close();
        if (this.stopRequested) break;
        onFrame({ arrivalMs, sourceMs: typeof timestamp === "number" ? timestamp / 1000 : null });
      }
    } finally {
      this.release();
    }
  }

  /** The processor's counters now; null before it exists or where the browser doesn't report them. */
  counters(): ProcessorCounters | null {
    const processor = this.processor;
    if (!processor || typeof processor.discardedFrames !== "number" || typeof processor.totalFrames !== "number") return null;
    return { discardedFrames: processor.discardedFrames, totalFrames: processor.totalFrames };
  }

  /** Safe to call at any time. Ends a pending read and stops the track. */
  stop(): void {
    this.stopRequested = true;
    this.release();
  }

  private release(): void {
    if (this.released) return;
    this.released = true;
    this.stopRequested = true;
    // Cancelling resolves a pending read as done; a failure to cancel has nothing left to release.
    this.reader?.cancel().catch(() => undefined);
    this.track.stop();
  }
}
