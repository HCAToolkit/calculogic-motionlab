import { describe, expect, it } from "vitest";
import { oneEuroParameterSetId } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { HAND_FILTER_SHORTLIST } from "./hand-filter-shortlist.knowledge";

describe("hand filter shortlist", () => {
  it("holds exactly the three adopted parameter sets, in order from stronger to lighter", () => {
    expect(HAND_FILTER_SHORTLIST.map((c) => [c.role, oneEuroParameterSetId(c.parameters)])).toEqual([
      ["stronger", "one-euro-mc0.5-b0.02-dc1"],
      ["middle", "one-euro-mc1-b0.05-dc1"],
      ["lighter", "one-euro-mc2-b0.1-dc1"],
    ]);
  });
});
