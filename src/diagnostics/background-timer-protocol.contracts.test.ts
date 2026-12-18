import { describe, expect, it } from "vitest";
import { parseMonitorMessage, parsePageMessage, x5MonitorUrl } from "./background-timer-protocol.contracts";

describe("X5 page messages", () => {
  it("reads the greeting, ticks and the record request", () => {
    expect(parsePageMessage('{"type":"hello","protocol":"motionlab.x5-monitor","version":1,"condition":"socket-idle"}')).toEqual({
      type: "hello",
      protocol: "motionlab.x5-monitor",
      version: 1,
      condition: "socket-idle",
    });
    expect(parsePageMessage('{"type":"tick","seq":12}')).toEqual({ type: "tick", seq: 12 });
    expect(parsePageMessage('{"type":"record-request"}')).toEqual({ type: "record-request" });
  });

  it("refuses anything else", () => {
    for (const text of [
      "not json",
      "[]",
      '{"type":"tick","seq":-1}',
      '{"type":"tick","seq":1.5}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-idle"}',
      '{"type":"hello","protocol":"other","version":1,"condition":"socket-idle"}',
      '{"type":"hello","protocol":"motionlab.x5-monitor","version":1,"condition":"visible"}',
      '{"type":"pose"}',
    ]) {
      expect(parsePageMessage(text)).toBeNull();
    }
  });
});

describe("X5 monitor messages", () => {
  const record = { clock: "monitor-process", condition: "socket-messages", openForMs: 12.5, ticks: [{ seq: 1, atMs: 300 }], unreadableMessages: 0 };

  it("reads acknowledgements and well-formed records", () => {
    expect(parseMonitorMessage('{"type":"ack","seq":3}')).toEqual({ type: "ack", seq: 3 });
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record }))).toEqual({ type: "record", record });
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record: { ...record, condition: null } }))?.type).toBe("record");
  });

  it("refuses a record that isn't on the monitor's clock or has malformed ticks", () => {
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record: { ...record, clock: "page" } }))).toBeNull();
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record: { ...record, ticks: [{ seq: 1 }] } }))).toBeNull();
    expect(parseMonitorMessage(JSON.stringify({ type: "record", record: { ...record, openForMs: -1 } }))).toBeNull();
  });

  it("addresses the monitor on loopback", () => {
    expect(x5MonitorUrl()).toBe("ws://127.0.0.1:39610");
  });
});
