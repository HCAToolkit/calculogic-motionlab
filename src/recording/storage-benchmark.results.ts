import type { OperationTiming, StrategyRun } from "./storage-benchmark.logic";

/** Median, 95th percentile and maximum of a set of durations, in milliseconds. */
export interface DurationSummary {
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

export interface StrategySummary {
  readonly label: string;
  readonly frames: number;
  readonly payloadKiB: number;
  readonly elapsedMs: number;
  /** Frames stored per second of wall time: the strategy's storage capacity. */
  readonly framesPerSecond: number;
  /** Wall time per frame. */
  readonly msPerFrame: number;
  readonly files: number;
  readonly open: DurationSummary;
  readonly write: DurationSummary;
  readonly close: DurationSummary;
  /** Per-frame append time inside a chunk; null for one file per frame. */
  readonly append: DurationSummary | null;
}

export function summarizeDurations(values: readonly number[]): DurationSummary {
  if (values.length === 0) return { median: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => {
    const k = (sorted.length - 1) * p;
    const low = Math.floor(k);
    const high = Math.min(low + 1, sorted.length - 1);
    return sorted[low]! + (sorted[high]! - sorted[low]!) * (k - low);
  };
  return { median: at(0.5), p95: at(0.95), max: sorted.at(-1)! };
}

export function summarizeRun(run: StrategyRun): StrategySummary {
  const pick = (key: keyof OperationTiming) => summarizeDurations(run.files.map((file) => file[key]));
  return {
    label: run.label,
    frames: run.frames,
    payloadKiB: run.payloadBytes / 1024,
    elapsedMs: run.elapsedMs,
    framesPerSecond: run.elapsedMs > 0 ? (run.frames * 1000) / run.elapsedMs : 0,
    msPerFrame: run.elapsedMs / run.frames,
    files: run.files.length + (run.index ? 1 : 0),
    open: pick("openMs"),
    write: pick("writeMs"),
    close: pick("closeMs"),
    append: run.strategy.kind === "chunked" ? summarizeDurations(run.appendMs) : null,
  };
}

/** A shareable report: derived timings only, no file contents or paths. */
export interface StorageBenchmarkReport {
  readonly kind: "calculogic-motionlab.storage-benchmark";
  readonly version: 1;
  readonly createdAt: string;
  readonly userAgent: string;
  readonly note: string;
  readonly summaries: readonly StrategySummary[];
}

export function storageBenchmarkReport(runs: readonly StrategyRun[], context: { createdAt: string; userAgent: string; note: string }): StorageBenchmarkReport {
  return { kind: "calculogic-motionlab.storage-benchmark", version: 1, ...context, summaries: runs.map(summarizeRun) };
}
