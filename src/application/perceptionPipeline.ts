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

/**
 * How long one frame's synchronous handling took, step by step, in
 * milliseconds on the pipeline's clock. Image-free. `inferenceMs` is the
 * provider's own measurement; `perceptionMs` is the whole provider call
 * around it (inference plus the provider's conversion of its output).
 */
export interface FrameHandling {
  readonly frame: FrameInfo;
  readonly inferenceMs: number;
  readonly perceptionMs: number;
  readonly measurementMs: number;
  /** Time spent in each subscribed responsibility, by the name it subscribed under. */
  readonly responsibilitiesMs: Readonly<Record<string, number>>;
  /** The whole synchronous call, from receiving the frame to the last listener returning. */
  readonly handlingMs: number;
}

export type FrameHandlingObserver = (handling: FrameHandling) => void;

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
  private readonly listeners = new Map<string, PipelineListener>();
  private readonly runObservers = new Set<RunObserver>();
  private readonly handlingObservers = new Set<FrameHandlingObserver>();
  private source: FrameSource | null = null;
  private latestSnapshot: PipelineSnapshot | null = null;
  private currentStats: PipelineStats = EMPTY_STATS;

  constructor(
    private provider: PerceptionProvider,
    private readonly onListenerError: ListenerErrorHandler = (error) => console.error(error),
    private readonly now: () => number = () => performance.now(),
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

  /**
   * Adds a listener under a name that says what it does (for example
   * "preview"). Its time per frame is reported under that name. A name is
   * unique while subscribed.
   */
  subscribe(responsibility: string, listener: PipelineListener): () => void {
    if (this.listeners.has(responsibility)) throw new Error(`A listener named "${responsibility}" is already subscribed.`);
    this.listeners.set(responsibility, listener);
    return () => {
      if (this.listeners.get(responsibility) === listener) this.listeners.delete(responsibility);
    };
  }

  /** The names of the listeners currently subscribed, in delivery order. */
  get responsibilities(): readonly string[] {
    return [...this.listeners.keys()];
  }

  /** Receives the handling timings of every processed frame, after its listeners have run. */
  observeHandling(observer: FrameHandlingObserver): () => void {
    this.handlingObservers.add(observer);
    return () => this.handlingObservers.delete(observer);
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
    const started = this.now();
    const perception = this.provider.process(frame);
    const perceived = this.now();
    const measurements = this.measurer.measure(perception);
    const measured = this.now();

    const s = this.currentStats;
    this.currentStats = {
      framesProcessed: s.framesProcessed + 1,
      framesMissed: s.framesMissed + frame.missedSincePrevious,
      lastInferenceMs: perception.inferenceMs,
      meanInferenceMs:
        s.meanInferenceMs === null ? perception.inferenceMs : s.meanInferenceMs * 0.9 + perception.inferenceMs * 0.1,
    };
    const snapshot: PipelineSnapshot = { frame: frameInfoOf(frame), perception, measurements };
    this.latestSnapshot = snapshot;

    const delivery: PipelineDelivery = { frame, perception, measurements };
    const responsibilitiesMs: Record<string, number> = {};
    for (const [responsibility, listener] of this.listeners) {
      // Timed around the call alone, so the pipeline's own bookkeeping isn't attributed to a listener.
      const invoked = this.now();
      try {
        listener(delivery);
      } catch (error) {
        this.onListenerError(error);
      }
      responsibilitiesMs[responsibility] = this.now() - invoked;
    }
    const handled = this.now();

    if (this.handlingObservers.size === 0) return;
    const handling: FrameHandling = {
      frame: snapshot.frame,
      inferenceMs: perception.inferenceMs,
      perceptionMs: perceived - started,
      measurementMs: measured - perceived,
      responsibilitiesMs,
      handlingMs: handled - started,
    };
    for (const observer of this.handlingObservers) {
      try {
        observer(handling);
      } catch (error) {
        this.onListenerError(error);
      }
    }
  }
}
