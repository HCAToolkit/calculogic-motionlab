/**
 * Experiment X1's track path (docs/ARCHITECTURE.md, "X1 experiment page"):
 * reads a camera track directly with `MediaStreamTrackProcessor`, without a
 * video element, and reports when each frame arrived. Development-only; the
 * production pipeline doesn't use it.
 *
 * Frames are read by frame-stream-reader.logic.ts, which closes each one as
 * soon as its timestamp is read. The probe owns the track it is given and
 * stops it when it is released.
 */

import { FrameStreamReader, type FrameArrival, type ProbeVideoFrame } from "./frame-stream-reader.logic";

export type { ProbeVideoFrame };

/** One frame's arrival on the track path. Image-free. */
export type TrackFrameArrival = FrameArrival;

/** The processor's own counters, where the browser has them (Chrome 150 and later). */
export interface ProcessorCounters {
  readonly discardedFrames: number;
  readonly totalFrames: number;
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
  private reader: FrameStreamReader | null = null;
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
   * if creating the processor, a read or the consumer fails. Releases the
   * track either way. `onStarted` runs once the processor exists and its
   * reader has started (FrameStreamReader).
   */
  async run(onFrame: (arrival: TrackFrameArrival) => void, onStarted?: () => void): Promise<void> {
    if (this.started) throw new Error("A TrackFrameProbe can only run once.");
    this.started = true;
    try {
      if (this.stopRequested) return;
      this.processor = this.createProcessor(this.track);
      this.reader = new FrameStreamReader(this.processor.readable, this.now);
      await this.reader.run(onFrame, onStarted);
    } finally {
      this.release();
    }
  }

  /** The processor's counters now; null before it exists or where the browser doesn't report them. */
  counters(): ProcessorCounters | null {
    return countersOf(this.processor);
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
    this.reader?.stop();
    this.track.stop();
  }
}

/** A processor's counters; null without a processor or where the browser doesn't report them. */
export function countersOf(processor: Pick<ProbeTrackProcessor, "discardedFrames" | "totalFrames"> | null): ProcessorCounters | null {
  if (!processor || typeof processor.discardedFrames !== "number" || typeof processor.totalFrames !== "number") return null;
  return { discardedFrames: processor.discardedFrames, totalFrames: processor.totalFrames };
}
