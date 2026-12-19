import { describe, expect, it } from "vitest";
import { intervals, silencesOf } from "./delivery-silences.logic";

describe("silencesOf", () => {
  it("separates the leading, between and trailing silences of a window", () => {
    expect(silencesOf([1100, 1150, 1400], 1000, 1500, 0)).toEqual([
      { kind: "leading", startOffsetMs: 1000, durationMs: 100 },
      { kind: "between", startOffsetMs: 1100, durationMs: 50 },
      { kind: "between", startOffsetMs: 1150, durationMs: 250 },
      { kind: "trailing", startOffsetMs: 1400, durationMs: 100 },
    ]);
  });

  it("reports a window without arrivals as one whole-window silence", () => {
    expect(silencesOf([], 1000, 31_000, 1000)).toEqual([{ kind: "whole-window", startOffsetMs: 0, durationMs: 30_000 }]);
  });
});

describe("intervals", () => {
  it("gives the differences between consecutive values", () => {
    expect(intervals([0, 250, 1250])).toEqual([250, 1000]);
    expect(intervals([5])).toEqual([]);
  });
});
