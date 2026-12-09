import { describe, expect, it } from "vitest";
import type { StrategyRun } from "./storage-benchmark.logic";
import { storageBenchmarkReport, summarizeDurations, summarizeRun } from "./storage-benchmark.results";

const run = (overrides: Partial<StrategyRun> = {}): StrategyRun => ({
  strategy: { kind: "per-file", extension: "jpg", concurrency: 1 },
  label: "per file",
  frames: 4,
  payloadBytes: 2048,
  elapsedMs: 200,
  files: [10, 20, 30, 40].map((closeMs) => ({ openMs: 1, writeMs: 2, closeMs })),
  appendMs: [],
  index: null,
  ...overrides,
});

describe("summarizeDurations", () => {
  it("interpolates the median and 95th percentile", () => {
    expect(summarizeDurations([40, 10, 30, 20])).toEqual({ median: 25, p95: 38.5, max: 40 });
  });
  it("is zero for no values", () => {
    expect(summarizeDurations([])).toEqual({ median: 0, p95: 0, max: 0 });
  });
});

describe("summarizeRun", () => {
  it("derives storage capacity from wall time", () => {
    const summary = summarizeRun(run());
    expect(summary.framesPerSecond).toBe(20);
    expect(summary.msPerFrame).toBe(50);
    expect(summary.payloadKiB).toBe(2);
    expect(summary.close.median).toBe(25);
    expect(summary.append).toBeNull();
    expect(summary.files).toBe(4);
  });

  it("counts the index file and summarizes appends for chunked runs", () => {
    const summary = summarizeRun(
      run({ strategy: { kind: "chunked", framesPerChunk: 2 }, files: run().files.slice(0, 2), appendMs: [1, 2, 3, 4], index: { openMs: 1, writeMs: 1, closeMs: 1 } }),
    );
    expect(summary.files).toBe(3);
    expect(summary.append?.max).toBe(4);
  });
});

describe("storageBenchmarkReport", () => {
  it("carries derived summaries only", () => {
    const report = storageBenchmarkReport([run()], { createdAt: "t", userAgent: "ua", note: "local" });
    expect(report.kind).toBe("calculogic-motionlab.storage-benchmark");
    expect(report.summaries).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain("000000");
  });
});
