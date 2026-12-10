import { frameInfoOf, type CapturedFrame, type FrameInfo, type FrameSource } from "../capture/capturedFrame";
import { LandmarkMeasurer, type FrameMeasurements } from "../perception/landmarkMeasurements";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import type { PerceptionProvider } from "../perception/perceptionProvider";

/**
 * What listeners receive for each frame. `frame.image` is valid only during
 * the listener call (see CapturedFrame); copy pixels then if needed.
 */
export interface PipelineDelivery {
  readonly frame: CapturedFrame;
  readonly perception: PerceptionFrame;
  readonly measurements: FrameMeasurements;
}

/** The retained result of the latest frame. Holds no image, so it is safe to keep. */
export interface PipelineSnapshot {
  readonly frame: FrameInfo;
  readonly perception: PerceptionFrame;
  readonly measurements: FrameMeasurements;
}

export interface PipelineStats {
  readonly framesProcessed: number;
  readonly framesMissed: number;
  readonly lastInferenceMs: number | null;
  /** Exponential moving average of inference time. */
  readonly meanInferenceMs: number | null;
}

export type PipelineListener = (delivery: PipelineDelivery) => void;

/**
 * Notified when a run begins and ends, so consumers that retain per-source
 * state (the viewer's copied image) can drop it at source boundaries instead
 * of inferring them from timestamps. `runStarted` comes before the run's first
 * frame; `runEnded` after its last frame, however the run ends.
 */
export interface RunObserver {
  runStarted(): void;
  runEnded(): void;
}
export type ListenerErrorHandler = (error: unknown) => void;

const EMPTY_STATS: PipelineStats = {
  framesProcessed: 0,
  framesMissed: 0,
  lastInferenceMs: null,
  meanInferenceMs: null,
};

/**
 * Runs one frame source through one perception provider. Knows nothing about
 * React, recording or output targets: those subscribe as listeners.
 *
 * A provider error fails the run. A listener error is reported through
 * onListenerError and does not stop perception.
 */
export class PerceptionPipeline {
  private readonly measurer = new LandmarkMeasurer();
  private readonly listeners = new Set<PipelineListener>();
  private readonly runObservers = new Set<RunObserver>();
  private source: FrameSource | null = null;
  private latestSnapshot: PipelineSnapshot | null = null;
  private currentStats: PipelineStats = EMPTY_STATS;

  constructor(
    private provider: PerceptionProvider,
    private readonly onListenerError: ListenerErrorHandler = (error) => console.error(error),
  ) {}

  get latest(): PipelineSnapshot | null {
    return this.latestSnapshot;
  }

  get stats(): PipelineStats {
    return this.currentStats;
  }

  get activeProvider(): PerceptionProvider {
    return this.provider;
  }

  get isRunning(): boolean {
    return this.source !== null;
  }

  subscribe(listener: PipelineListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  observeRuns(observer: RunObserver): () => void {
    this.runObservers.add(observer);
    return () => this.runObservers.delete(observer);
  }

  /** Swaps providers while stopped. Returns the previous provider; the caller closes it. */
  replaceProvider(provider: PerceptionProvider): PerceptionProvider {
    if (this.source) throw new Error("Stop the current source before changing providers.");
    const previous = this.provider;
    this.provider = provider;
    return previous;
  }

  /** Runs a source to completion. Each run is a fresh, reproducible session. */
  async run(source: FrameSource): Promise<void> {
    if (this.source) throw new Error("A source is already running.");
    this.source = source;
    this.notifyRuns((observer) => observer.runStarted());
    try {
      await this.provider.resetSession();
      this.measurer.reset();
      this.latestSnapshot = null;
      this.currentStats = EMPTY_STATS;
      await source.run((frame) => this.handle(frame));
    } finally {
      this.source = null;
      this.notifyRuns((observer) => observer.runEnded());
    }
  }

  stop(): void {
    this.source?.stop();
  }

  private notifyRuns(notify: (observer: RunObserver) => void): void {
    for (const observer of this.runObservers) {
      try {
        notify(observer);
      } catch (error) {
        this.onListenerError(error);
      }
    }
  }

  private handle(frame: CapturedFrame): void {
    const perception = this.provider.process(frame);
    const measurements = this.measurer.measure(perception);

    const s = this.currentStats;
    this.currentStats = {
      framesProcessed: s.framesProcessed + 1,
      framesMissed: s.framesMissed + frame.missedSincePrevious,
      lastInferenceMs: perception.inferenceMs,
      meanInferenceMs:
        s.meanInferenceMs === null ? perception.inferenceMs : s.meanInferenceMs * 0.9 + perception.inferenceMs * 0.1,
    };
    this.latestSnapshot = { frame: frameInfoOf(frame), perception, measurements };

    const delivery: PipelineDelivery = { frame, perception, measurements };
    for (const listener of this.listeners) {
      try {
        listener(delivery);
      } catch (error) {
        this.onListenerError(error);
      }
    }
  }
}
