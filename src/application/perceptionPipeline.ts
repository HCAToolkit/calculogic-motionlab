import type { CapturedFrame, FrameSource } from "../capture/capturedFrame";
import type { PerceptionFrame } from "../perception/observations/landmarkObservations";
import type { PerceptionProvider } from "../perception/perceptionProvider";
import { LandmarkMeasurer, type FrameMeasurements } from "../perception/landmarkMeasurements";

export interface PipelineResult {
  /** The frame image is valid only until the source delivers its next frame. */
  readonly frame: CapturedFrame;
  readonly perception: PerceptionFrame;
  readonly measurements: FrameMeasurements;
}

export interface PipelineStats {
  readonly framesProcessed: number;
  readonly framesMissed: number;
  readonly lastInferenceMs: number | null;
  /** Exponential moving average of inference time. */
  readonly meanInferenceMs: number | null;
  readonly sessionStartedAt: number | null;
}

export type PipelineListener = (result: PipelineResult) => void;

const EMPTY_STATS: PipelineStats = {
  framesProcessed: 0,
  framesMissed: 0,
  lastInferenceMs: null,
  meanInferenceMs: null,
  sessionStartedAt: null,
};

/**
 * Runs one frame source through one perception provider. Knows nothing about
 * React, recording or output targets: those subscribe as listeners.
 */
export class PerceptionPipeline {
  private readonly measurer = new LandmarkMeasurer();
  private readonly listeners = new Set<PipelineListener>();
  private source: FrameSource | null = null;
  private latestResult: PipelineResult | null = null;
  private currentStats: PipelineStats = EMPTY_STATS;

  constructor(private provider: PerceptionProvider) {}

  get latest(): PipelineResult | null {
    return this.latestResult;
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

  /** Swaps providers while stopped. The caller owns opening the new provider. */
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
    try {
      await this.provider.resetSession();
      this.measurer.reset();
      this.latestResult = null;
      this.currentStats = { ...EMPTY_STATS, sessionStartedAt: performance.now() };
      await source.run((frame) => this.handle(frame));
    } finally {
      this.source = null;
    }
  }

  stop(): void {
    this.source?.stop();
  }

  private handle(frame: CapturedFrame): void {
    const perception = this.provider.process(frame);
    const result: PipelineResult = { frame, perception, measurements: this.measurer.measure(perception) };

    const s = this.currentStats;
    this.currentStats = {
      ...s,
      framesProcessed: s.framesProcessed + 1,
      framesMissed: s.framesMissed + frame.missedSincePrevious,
      lastInferenceMs: perception.inferenceMs,
      meanInferenceMs:
        s.meanInferenceMs === null ? perception.inferenceMs : s.meanInferenceMs * 0.9 + perception.inferenceMs * 0.1,
    };
    this.latestResult = result;
    this.listeners.forEach((listener) => listener(result));
  }
}
