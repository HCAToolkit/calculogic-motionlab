import { describe, expect, it } from "vitest";
import { parseMonitorMessage, parseMonitorRecords, parsePageMessage, x5MonitorRecordsUrl, x5MonitorUrl } from "./background-timer-protocol.contracts";

describe("X5 page messages", () => {
  it("reads the greeting, with the trial's id, and ticks", () => {
    expect(parsePageMessage('{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-idle","trialId":"x5-0a1b2c3d-1"}')).toEqual({
      type: "hello",
      protocol: "motionlab.x5-monitor",
      version: 2,
      condition: "socket-idle",
      trialId: "x5-0a1b2c3d-1",
    });
    expect(parsePageMessage('{"type":"tick","seq":12}')).toEqual({ type: "tick", seq: 12 });
  });

  it("refuses anything else, the earlier greeting and the record request included", () => {
    for (const text of [
      "not json",
      "[]",
      '{"type":"tick","seq":-1}',
      '{"type":"tick","seq":1.5}',
      '{"type":"record-request"}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":1,"condition":"socket-idle"}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-idle"}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-idle","trialId":"has space"}',
      `{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-idle","trialId":"${"a".repeat(41)}"}`,
      '{"type":"hello","protocol":"other","version":2,"condition":"socket-idle","trialId":"x"}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"visible","trialId":"x"}',
      '{"type":"pose"}',
    ]) {
      expect(parsePageMessage(text)).toBeNull();
    }
  });
});

describe("X5 monitor messages and records", () => {
  const connection = {
    connection: 1,
    trialId: "x5-0a1b2c3d-1",
    condition: "socket-messages",
    openedAtMs: 1_200.5,
    closedAfterMs: 600_000,
    closeCode: 1000,
    readAfterMs: 700_000,
    ticks: [{ seq: 1, atMs: 300 }],
    unreadableMessages: 0,
  };
  const records = { format: "motionlab.x5-monitor-records", version: 1, clock: "monitor-process", connections: [connection] };

  it("reads acknowledgements only over the connection", () => {
    expect(parseMonitorMessage('{"type":"ack","seq":3}')).toEqual({ type: "ack", seq: 3 });
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record: {} }))).toBeNull();
  });

  it("reads well-formed records, an open connection and one that never greeted included", () => {
    expect(parseMonitorRecords(JSON.stringify(records))).toEqual(records);
    const open = { ...connection, closedAfterMs: null, closeCode: null };
    const anonymous = { ...connection, trialId: null, condition: null, ticks: [] };
    expect(parseMonitorRecords(JSON.stringify({ ...records, connections: [open, anonymous] }))?.connections).toEqual([open, anonymous]);
  });

  it("refuses records that aren't on the monitor's clock, or that have a malformed connection", () => {
    for (const bad of [
      { ...records, format: "other" },
      { ...records, version: 2 },
      { ...records, clock: "page" },
      { ...records, connections: [{ ...connection, ticks: [{ seq: 1 }] }] },
      { ...records, connections: [{ ...connection, closedAfterMs: -1 }] },
      { ...records, connections: [{ ...connection, trialId: "has space" }] },
      { ...records, connections: [{ ...connection, condition: "visible" }] },
    ]) {
      expect(parseMonitorRecords(JSON.stringify(bad))).toBeNull();
    }
    expect(parseMonitorRecords("not json")).toBeNull();
  });

  it("addresses the monitor on loopback, with its records on the same port", () => {
    expect(x5MonitorUrl()).toBe("ws://127.0.0.1:39610");
    expect(x5MonitorRecordsUrl()).toBe("http://127.0.0.1:39610/records");
  });
});
