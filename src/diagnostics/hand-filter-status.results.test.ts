import { describe, expect, it } from "vitest";
import type { HandFilterState, VmcOutputState } from "../application/appState";
import { describeHandFilter } from "./hand-filter-status.results";

const ON: HandFilterState = { status: "on", parameterSetId: "one-euro-mc1-b0.05-dc1", parameters: { minCutoffHz: 1, beta: 0.05, derivativeCutoffHz: 1 } };
const CONNECTED: VmcOutputState = { status: "connected", url: "ws://localhost" };

describe("hand filter status wording", () => {
  it("adds nothing while filtering is off", () => {
    expect(describeHandFilter({ status: "off" }, { left: "unfiltered", right: "none" }, CONNECTED)).toBeNull();
  });

  it("names the parameter set and each hand's selected pose, keeping a fallback apart from filtered", () => {
    expect(describeHandFilter(ON, { left: "filtered", right: "unfiltered-fallback" }, CONNECTED)).toBe(
      "Fingers: filter on (one-euro-mc1-b0.05-dc1) · selected pose: left filtered, right unfiltered fallback (no filtered pose yet)",
    );
    expect(describeHandFilter(ON, { left: "none", right: "filtered" }, CONNECTED)).toContain("left no pose (released), right filtered");
  });

  it("says when nothing has been selected yet, and when nothing is being sent", () => {
    expect(describeHandFilter(ON, null, CONNECTED)).toBe("Fingers: filter on (one-euro-mc1-b0.05-dc1) · no frame processed since the filter or source changed");
    expect(describeHandFilter(ON, { left: "filtered", right: "none" }, { status: "off" })).toMatch(/· not sent \(VMC output not connected\)$/);
  });

  it("never claims what the receiver applied", () => {
    const text = describeHandFilter(ON, { left: "filtered", right: "unfiltered-fallback" }, CONNECTED)!;
    expect(text).not.toMatch(/applied|avatar|warudo|received/i);
    expect(text).not.toContain("right filtered");
  });
});
