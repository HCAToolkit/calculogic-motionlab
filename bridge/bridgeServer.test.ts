import { createSocket, type Socket } from "node:dgram";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { decodeBundle } from "../src/testSupport/oscDecode";
import { startBridge, type RunningBridge } from "./bridgeServer";

const quiet = { info: () => {}, warn: () => {} };
const pose = (name: string) => JSON.stringify({ type: "pose", version: 1, bones: [{ name, rotation: [0, 0, 0, 1] }] });
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function udpReceiver(): Promise<{ socket: Socket; port: number; next: () => Promise<Uint8Array> }> {
  const socket = createSocket("udp4");
  const queue: Uint8Array[] = [];
  const waiters: ((packet: Uint8Array) => void)[] = [];
  socket.on("message", (msg) => {
    const packet = new Uint8Array(msg);
    const waiter = waiters.shift();
    if (waiter) waiter(packet);
    else queue.push(packet);
  });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => socket.close(() => resolve())));
  return {
    socket,
    port: socket.address().port,
    next: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise((resolve) => waiters.push(resolve))),
  };
}

async function bridgeTo(vmcPort: number): Promise<RunningBridge> {
  const bridge = await startBridge(
    { listenPort: 0, allowedOrigins: ["http://localhost:5173"], vmcHost: "127.0.0.1", vmcPort },
    quiet,
  );
  cleanups.push(() => bridge.close());
  return bridge;
}

function connect(port: number, origin?: string): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
  cleanups.push(() => socket.terminate());
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

describe("VMC bridge server", () => {
  it("relays a pose from an allowed origin to the configured UDP destination", async () => {
    const receiver = await udpReceiver();
    const bridge = await bridgeTo(receiver.port);
    const socket = await connect(bridge.port, "http://localhost:5173");
    socket.send(JSON.stringify({ type: "pose", version: 1, bones: [{ name: "RightMiddleIntermediate", rotation: [0, 0, 0, 1] }] }));
    const messages = decodeBundle(await receiver.next());
    expect(messages.at(-1)).toMatchObject({ address: "/VMC/Ext/Bone/Pos", args: ["RightMiddleIntermediate", 0, 0, 0, 0, 0, 0, 1] });
  });

  it("refuses connections from other origins and without an origin", async () => {
    const receiver = await udpReceiver();
    const bridge = await bridgeTo(receiver.port);
    await expect(connect(bridge.port, "https://evil.example")).rejects.toThrow(/401/);
    await expect(connect(bridge.port)).rejects.toThrow(/401/);
  });

  it("closes connections that send oversized payloads", async () => {
    const receiver = await udpReceiver();
    const bridge = await bridgeTo(receiver.port);
    const socket = await connect(bridge.port, "http://localhost:5173");
    const closed = new Promise<number>((resolve) => socket.once("close", resolve));
    socket.send("x".repeat(64 * 1024));
    expect(await closed).toBe(1009);
  });

  it("ignores late messages from a connection a newer one replaced", async () => {
    const receiver = await udpReceiver();
    const bridge = await bridgeTo(receiver.port);
    const older = await connect(bridge.port, "http://localhost:5173");
    await connect(bridge.port, "http://localhost:5173");
    // The bridge has started closing `older`, but its close handshake may not have finished.
    expect(older.readyState).toBe(WebSocket.OPEN);
    older.send(pose("LeftIndexProximal"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bridge.stats.relayed).toBe(0);
  });

  it("binds only to loopback", async () => {
    const receiver = await udpReceiver();
    const bridge = await bridgeTo(receiver.port);
    await expect(connect(bridge.port, "http://localhost:5173")).resolves.toBeDefined();
    // The server address is fixed to 127.0.0.1 (LISTEN_HOST); no option widens it.
    expect((await import("./bridgeConfig")).LISTEN_HOST).toBe("127.0.0.1");
  });
});
