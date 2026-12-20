import { describe, expect, it } from "vitest";
import { summarizeWindow } from "./arrival-window.results";

const at = (...times: number[]) => times.map((arrivalMs) => ({ arrivalMs, sourceMs: arrivalMs + 1000 }));

describe("summarizeWindow", () => {
  it("tells an absence from sparse delivery", () => {
    const absent = summarizeWindow([], 0, 10_000, 0);
    expect(absent).toMatchObject({ frames: 0, absent: true, ratePerS: 0, leadingSilenceMs: 10_000, trailingSilenceMs: 10_000, longestSilenceMs: 10_000 });
    expect(absent.arrivalIntervalMs).toBeNull();

    const sparse = summarizeWindow(at(4000, 9000), 0, 10_000, 0);
    expect(sparse).toMatchObject({ frames: 2, absent: false, ratePerS: 0.2, leadingSilenceMs: 4000, trailingSilenceMs: 1000, longestSilenceMs: 5000 });
  });

  it("counts only arrivals in [start, end), with arrival and source intervals kept apart", () => {
    const arrivals = [
      { arrivalMs: 990, sourceMs: 0 },
      { arrivalMs: 1000, sourceMs: 10 },
      { arrivalMs: 1040, sourceMs: 43 },
      { arrivalMs: 1060, sourceMs: null },
      { arrivalMs: 1100, sourceMs: 110 },
    ];
    const summary = summarizeWindow(arrivals, 1000, 1100, 0);
    expect(summary.frames).toBe(3);
    expect(summary.arrivalIntervalMs).toMatchObject({ count: 2, max: 40 });
    // Only consecutive frames that both have a source time.
    expect(summary.sourceIntervalMs).toMatchObject({ count: 1, max: 33 });
    expect(summary).toMatchObject({ framesWithSourceTime: 2, framesWithoutSourceTime: 1 });
  });

  it("keeps the five longest silences, longest first", () => {
    const summary = summarizeWindow(at(10, 30, 60, 100, 150, 210, 280), 0, 300, 0);
    expect(summary.longestSilences.map((s) => s.durationMs)).toEqual([70, 60, 50, 40, 30]);
  });
});
