import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { parseMonitorMessage, parseMonitorRecords, type MonitorMessage, type MonitorRecords } from "../src/diagnostics/background-timer-protocol.contracts";
import { parseMonitorOptions, startMonitor, type RunningMonitor } from "./background-timer-monitor.host";
import { GAP_LOG_MS, MonitorLedger, MonitorSession } from "./background-timer-monitor.logic";

const HELLO = '{"type":"hello","protocol":"motionlab.x5-monitor","version":2,"condition":"socket-messages","trialId":"x5-0a1b2c3d-1"}';

describe("MonitorSession", () => {
  it("timestamps tick messages on its own clock, acknowledges them, and prints a long gap when it ends", () => {
    let clock = 1_000;
    const lines: string[] = [];
    const session = new MonitorSession(1, () => clock, (line) => lines.push(line));
    expect(session.handle(HELLO)).toBeNull();
    clock = 1_250;
    expect(session.handle('{"type":"tick","seq":1}')).toEqual({ type: "ack", seq: 1 });
    clock = 1_250 + GAP_LOG_MS + 500;
    // Nothing is printed while the silence lasts: only once the next tick ends it.
    expect(lines.some((l) => l.includes("gap"))).toBe(false);
    session.handle('{"type":"tick","seq":2}');
    expect(lines.some((l) => l.includes("a gap of 2.5 s ended with tick 2"))).toBe(true);
    expect(session.handle("garbage")).toBeNull();
    expect(session.handle('{"type":"record-request"}')).toBeNull(); // no longer part of the protocol
    clock = 5_000;
    session.closed(1000);
    clock = 9_000;
    expect(session.record()).toEqual({
      connection: 1,
      trialId: "x5-0a1b2c3d-1",
      condition: "socket-messages",
      openedAtMs: 1_000,
      closedAfterMs: 4_000,
      closeCode: 1000,
      readAfterMs: 8_000,
      ticks: [
        { seq: 1, atMs: 250 },
        { seq: 2, atMs: 250 + GAP_LOG_MS + 500 },
      ],
      unreadableMessages: 2,
    });
    expect(lines.at(-1)).toMatch(/closed \(code 1000\): 2 tick messages received, longest gap 2\.5 s, 2 unreadable/);
  });
});

describe("MonitorLedger", () => {
  it("keeps every connection's record, open, closed and never greeted alike", () => {
    let clock = 0;
    const ledger = new MonitorLedger(() => clock, () => undefined);
    const first = ledger.open();
    first.handle(HELLO);
    clock = 100;
    first.closed(1006);
    const second = ledger.open();
    const records = ledger.records();
    expect(records).toMatchObject({ format: "motionlab.x5-monitor-records", version: 1, clock: "monitor-process" });
    expect(records.connections.map((c) => [c.connection, c.trialId, c.closeCode])).toEqual([
      [1, "x5-0a1b2c3d-1", 1006],
      [2, null, null],
    ]);
    expect(second.record().closedAfterMs).toBeNull();
  });
});

describe("parseMonitorOptions", () => {
  it("defaults to the X5 port and accepts another", () => {
    expect(parseMonitorOptions([])).toEqual({ port: 39610 });
    expect(parseMonitorOptions(["--port", "40000"])).toEqual({ port: 40000 });
    expect(() => parseMonitorOptions(["--port", "x"])).toThrow(/port/);
    expect(() => parseMonitorOptions(["--vmc-port", "1"])).toThrow(/Unknown option/);
  });
});

describe("startMonitor", () => {
  let monitor: RunningMonitor | null = null;
  const sockets: WebSocket[] = [];
  afterEach(async () => {
    sockets.forEach((s) => s.terminate());
    sockets.length = 0;
    await monitor?.close();
    monitor = null;
  });

  function connect(port: number, origin?: string): Promise<WebSocket> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
    sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once("open", () => resolve(socket));
      socket.once("error", reject);
    });
  }

  const next = (socket: WebSocket) =>
    new Promise<MonitorMessage | null>((resolve) => socket.once("message", (data) => resolve(parseMonitorMessage(data.toString()))));

  const records = async (port: number, origin?: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/records`, origin ? { headers: { Origin: origin } } : {});
    return { status: response.status, allow: response.headers.get("access-control-allow-origin"), body: response.ok ? parseMonitorRecords(await response.text()) : null };
  };

  const until = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 100 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it("refuses connections without the X5 page's origin, the development server's included", async () => {
    monitor = await startMonitor({ port: 0 }, () => undefined);
    await expect(connect(monitor.port)).rejects.toThrow();
    await expect(connect(monitor.port, "https://example.com")).rejects.toThrow();
    await expect(connect(monitor.port, "http://localhost:5173")).rejects.toThrow();
  });

  it("acknowledges ticks over the connection and serves its record separately, after the connection is gone", async () => {
    const lines: string[] = [];
    monitor = await startMonitor({ port: 0 }, (line) => lines.push(line));
    const socket = await connect(monitor.port, "http://localhost:4173");
    socket.send(HELLO);
    socket.send('{"type":"tick","seq":1}');
    expect(await next(socket)).toEqual({ type: "ack", seq: 1 });
    expect(lines[0]).toMatch(/\[connection 1\] \+0\.\d s opened/);

    // While open: the record is there, with no close yet.
    const open = await records(monitor.port, "http://localhost:4173");
    expect(open.allow).toBe("http://localhost:4173");
    expect(open.body?.connections).toMatchObject([{ trialId: "x5-0a1b2c3d-1", closedAfterMs: null, ticks: [{ seq: 1 }] }]);

    // The connection drops without a close handshake, as when a page is discarded: the record stays.
    socket.terminate();
    let after: MonitorRecords | null = null;
    await until(async () => {
      after = (await records(monitor!.port)).body;
      return after?.connections[0]?.closeCode !== null;
    });
    expect(after!.connections).toMatchObject([{ trialId: "x5-0a1b2c3d-1", closeCode: 1006, ticks: [{ seq: 1 }] }]);
  });

  it("serves the records to the X5 page's origin or a direct visit, and nothing else", async () => {
    monitor = await startMonitor({ port: 0 }, () => undefined);
    expect(await records(monitor.port, "http://127.0.0.1:4173")).toMatchObject({ status: 200, allow: "http://127.0.0.1:4173" });
    expect(await records(monitor.port)).toMatchObject({ status: 200, allow: null, body: { connections: [] } });
    expect((await records(monitor.port, "http://localhost:5173")).status).toBe(403);
    expect((await records(monitor.port, "https://example.com")).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${monitor.port}/other`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${monitor.port}/records`, { method: "POST" })).status).toBe(404);
  });
});

describe("X5 independence from the VMC bridge", () => {
  it("imports nothing from bridge/ in the monitor or the page's X5 modules", () => {
    const files = [
      ...readdirSync("scripts").filter((f) => f.startsWith("background-timer-monitor.")).map((f) => `scripts/${f}`),
      ...readdirSync("src/diagnostics").filter((f) => f.startsWith("background-timer-")).map((f) => `src/diagnostics/${f}`),
      "src/ui/background-timer-panel.build.tsx",
    ];
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(file, "utf8"), file).not.toMatch(/from\s+["'][^"']*bridge\//);
  });
});
