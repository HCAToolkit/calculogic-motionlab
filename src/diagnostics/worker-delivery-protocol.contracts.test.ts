import { describe, expect, it } from "vitest";
import { pageMessageOf, workerMessageOf } from "./worker-delivery-protocol.contracts";

describe("X2 page and worker messages", () => {
  it("accepts each side's message types and nothing else", () => {
    for (const type of ["ready", "status", "progress", "clock", "record"]) expect(workerMessageOf({ type })).toEqual({ type });
    for (const type of ["start-o2a", "start-o2b", "clock", "finish"]) expect(pageMessageOf({ type })).toEqual({ type });
    expect(workerMessageOf({ type: "finish" })).toBeNull();
    expect(pageMessageOf({ type: "record" })).toBeNull();
    for (const data of [null, undefined, "ready", 3, {}, { type: 1 }]) {
      expect(workerMessageOf(data)).toBeNull();
      expect(pageMessageOf(data)).toBeNull();
    }
  });
});
