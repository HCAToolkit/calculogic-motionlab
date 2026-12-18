import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { parseMonitorMessage, type MonitorMessage } from "../src/diagnostics/background-timer-protocol.contracts";
import { parseMonitorOptions, startMonitor, type RunningMonitor } from "./background-timer-monitor.host";
import { GAP_LOG_MS, MonitorSession } from "./background-timer-monitor.logic";

describe("MonitorSession", () => {
  it("timestamps tick messages on its own clock, acknowledges them and prints long gaps", () => {
    let clock = 1_000;
    const lines: string[] = [];
    const session = new MonitorSession(1, () => clock, (line) => lines.push(line));
    expect(session.handle('{"type":"hello","protocol":"motionlab.x5-monitor","version":1,"condition":"socket-messages"}')).toBeNull();
    clock = 1_250;
    expect(session.handle('{"type":"tick","seq":1}')).toEqual({ type: "ack", seq: 1 });
    clock = 1_250 + GAP_LOG_MS + 500;
    session.handle('{"type":"tick","seq":2}');
    expect(session.handle("garbage")).toBeNull();
    clock = 5_000;
    const reply = session.handle('{"type":"record-request"}');
    expect(reply).toEqual({
      type: "record",
      record: {
        clock: "monitor-process",
        condition: "socket-messages",
        openForMs: 4_000,
        ticks: [
          { seq: 1, atMs: 250 },
          { seq: 2, atMs: 250 + GAP_LOG_MS + 500 },
        ],
        unreadableMessages: 1,
      },
    });
    session.closed(1000);
    expect(lines.some((l) => l.includes("gap of 2.5 s before tick 2"))).toBe(true);
    expect(lines.at(-1)).toMatch(/closed \(code 1000\) after 4\.0 s: 2 tick messages received, longest gap 2\.5 s, 1 unreadable/);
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

  it("refuses connections without the development page's origin", async () => {
    monitor = await startMonitor({ port: 0 }, () => undefined);
    await expect(connect(monitor.port)).rejects.toThrow();
    await expect(connect(monitor.port, "https://example.com")).rejects.toThrow();
  });

  it("acknowledges ticks and returns its record of the connection", async () => {
    const lines: string[] = [];
    monitor = await startMonitor({ port: 0 }, (line) => lines.push(line));
    const socket = await connect(monitor.port, "http://localhost:5173");
    socket.send('{"type":"hello","protocol":"motionlab.x5-monitor","version":1,"condition":"socket-messages"}');
    socket.send('{"type":"tick","seq":1}');
    expect(await next(socket)).toEqual({ type: "ack", seq: 1 });
    socket.send('{"type":"record-request"}');
    const reply = await next(socket);
    expect(reply?.type).toBe("record");
    if (reply?.type === "record") expect(reply.record).toMatchObject({ condition: "socket-messages", ticks: [{ seq: 1 }], unreadableMessages: 0 });
    expect(lines[0]).toMatch(/\[connection 1\] \+0\.\d s opened/);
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
