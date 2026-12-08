import { describe, expect, it } from "vitest";
import { describeVmcOutput } from "./vmcOutputStatus";

const url = "ws://127.0.0.1:39600";
const running = { status: "running", kind: "camera" } as const;

describe("describeVmcOutput", () => {
  it("says the bridge is connected, never that Warudo is receiving", () => {
    const status = describeVmcOutput({ status: "connected", url }, running, { sent: 12, dropped: 1 })!;
    expect(status.text).toBe("VMC: bridge connected · 12 poses submitted, 1 dropped");
    expect(status.text).not.toMatch(/sending fingers|Warudo|received|applied/);
  });

  it("says nothing is being sent once the source stops, and that the receiver may hold the pose", () => {
    const status = describeVmcOutput({ status: "connected", url }, { status: "idle" }, { sent: 12, dropped: 0 })!;
    expect(status.text).toContain("not sending (no source)");
    expect(status.text).toContain("may keep the last finger pose");
  });

  it("shows nothing when off and errors as errors", () => {
    expect(describeVmcOutput({ status: "off" }, running, null)).toBeNull();
    expect(describeVmcOutput({ status: "error", url, error: "unreachable" }, running, null)).toEqual({ text: "VMC: unreachable", isError: true });
  });
});
