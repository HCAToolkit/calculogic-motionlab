import { describe, expect, it } from "vitest";
import type { HandFilterState, VmcOutputState } from "../application/appState";
import type { HandOutputSelectionKind } from "../application/effective-hand-output.logic";
import { describeHandFilter } from "./hand-filter-status.results";

const ON: HandFilterState = { status: "on", parameterSetId: "one-euro-mc1-b0.05-dc1", parameters: { minCutoffHz: 1, beta: 0.05, derivativeCutoffHz: 1 } };
const CONNECTED: VmcOutputState = { status: "connected", url: "ws://localhost" };
const EPOCH = 3;
const sample = (left: HandOutputSelectionKind, right: HandOutputSelectionKind, epoch = EPOCH) => ({ epoch, left, right });
const NOTHING_YET = "Fingers: filter on (one-euro-mc1-b0.05-dc1) · no frame processed since the filter or source changed";

describe("hand filter status wording", () => {
  it("adds nothing while filtering is off", () => {
    expect(describeHandFilter({ status: "off" }, sample("unfiltered", "none"), EPOCH, CONNECTED)).toBeNull();
  });

  it("names the parameter set and each hand's selected pose, keeping a fallback apart from filtered", () => {
    expect(describeHandFilter(ON, sample("filtered", "unfiltered-fallback"), EPOCH, CONNECTED)).toBe(
      "Fingers: filter on (one-euro-mc1-b0.05-dc1) · selected pose: left filtered, right unfiltered fallback (no filtered pose yet)",
    );
    expect(describeHandFilter(ON, sample("none", "filtered"), EPOCH, CONNECTED)).toContain("left no pose (released), right filtered");
  });

  it("says when nothing has been selected yet", () => {
    expect(describeHandFilter(ON, null, EPOCH, CONNECTED)).toBe(NOTHING_YET);
  });

  it("never shows a sample from an earlier configuration or source with the current configuration", () => {
    // A sample taken before the switch (or source reset) is still held by the sampler when the new state renders.
    expect(describeHandFilter(ON, sample("filtered", "filtered", EPOCH - 1), EPOCH, CONNECTED)).toBe(NOTHING_YET);
  });

  it("describes the connection now, not whether the retained selection was sent", () => {
    const text = describeHandFilter(ON, sample("filtered", "none"), EPOCH, { status: "off" })!;
    expect(text).toMatch(/ · VMC output currently not connected$/);
    expect(text).not.toMatch(/not sent/);
  });

  it("never claims what the receiver applied", () => {
    const text = describeHandFilter(ON, sample("filtered", "unfiltered-fallback"), EPOCH, CONNECTED)!;
    expect(text).not.toMatch(/applied|avatar|warudo|received/i);
    expect(text).not.toContain("right filtered");
  });
});
