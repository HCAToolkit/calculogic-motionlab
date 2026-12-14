import { describe, expect, it } from "vitest";
import type { FilteredHandPose } from "../motion/hand/filters/filtered-hand-pose.contracts";
import type { SolvedHandPose } from "../motion/hand/solvers/solvedHandPose";
import type { HandOutput } from "../motion/hand/tracking/handHoldPolicy";
import { selectHandOutput } from "./effective-hand-output.logic";

// Only identity matters here: selection never reads inside a pose.
const solved = { side: "left" } as unknown as SolvedHandPose;
const filtered = { side: "left" } as unknown as FilteredHandPose;
const SOLVED: HandOutput = { status: "solved", pose: solved };
const HELD: HandOutput = { status: "held", pose: solved, cause: "missing", ageMs: 66 };
const RELEASED: HandOutput = { status: "released", cause: "missing" };

describe("effective hand output selection", () => {
  it("off, solved or held: the hold policy's output, unfiltered", () => {
    expect(selectHandOutput({ output: SOLVED, filtered: null })).toEqual({ kind: "unfiltered", status: "solved", pose: solved });
    expect(selectHandOutput({ output: HELD, filtered: null })).toEqual({ kind: "unfiltered", status: "held", pose: solved });
  });

  it("on, freshly solved: the filtered pose", () => {
    const selected = selectHandOutput({ output: SOLVED, filtered: { status: "solved", pose: filtered } });
    expect(selected).toEqual({ kind: "filtered", status: "solved", pose: filtered });
    expect(selected.kind !== "none" && selected.pose).toBe(filtered);
  });

  it("on, held with filtered history: the retained filtered pose", () => {
    expect(selectHandOutput({ output: HELD, filtered: { status: "held", pose: filtered } })).toEqual({ kind: "filtered", status: "held", pose: filtered });
  });

  it("on, held without filtered history: the hold policy's held pose, as an unfiltered fallback", () => {
    const selected = selectHandOutput({ output: HELD, filtered: { status: "held", pose: null } });
    expect(selected).toEqual({ kind: "unfiltered-fallback", status: "held", pose: solved });
  });

  it("released, either mode: no pose", () => {
    expect(selectHandOutput({ output: RELEASED, filtered: null })).toEqual({ kind: "none" });
    expect(selectHandOutput({ output: RELEASED, filtered: { status: "released" } })).toEqual({ kind: "none" });
  });

  it("refuses a solved hand without a filtered pose, rather than calling the unfiltered pose filtered", () => {
    expect(() => selectHandOutput({ output: SOLVED, filtered: { status: "held", pose: null } })).toThrow(/disagrees/);
  });
});
