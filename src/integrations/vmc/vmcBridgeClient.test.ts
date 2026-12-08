import { describe, expect, it } from "vitest";
import type { BridgeSocket } from "./vmcBridgeClient";
import { VmcBridgeClient, type VmcBridgeStatus } from "./vmcBridgeClient";

class FakeSocket implements BridgeSocket {
  readyState = 0;
  bufferedAmount = 0;
  sent: string[] = [];
  closed = false;
  onopen: BridgeSocket["onopen"] = null;
  onclose: BridgeSocket["onclose"] = null;
  onerror: BridgeSocket["onerror"] = null;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
}

const message = { type: "pose" as const, version: 1 as const, bones: [{ name: "LeftIndexProximal", rotation: [0, 0, 0, 1] as const }] };

function setup(maxBufferedBytes = 100) {
  const statuses: VmcBridgeStatus[] = [];
  const sockets: FakeSocket[] = [];
  const client = new VmcBridgeClient("ws://127.0.0.1:39600", (s) => statuses.push(s), {
    maxBufferedBytes,
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  return { client, statuses, sockets };
}

describe("VmcBridgeClient", () => {
  it("reports connecting then connected, and sends JSON once open", () => {
    const { client, statuses, sockets } = setup();
    client.connect();
    expect(client.send(message)).toBe("not-connected");
    sockets[0]!.open();
    expect(statuses).toEqual([{ status: "connecting" }, { status: "connected" }]);
    expect(client.send(message)).toBe("sent");
    expect(JSON.parse(sockets[0]!.sent[0]!)).toEqual(message);
  });

  it("drops poses instead of queueing when the socket is backed up", () => {
    const { client, sockets } = setup(100);
    client.connect();
    sockets[0]!.open();
    sockets[0]!.bufferedAmount = 101;
    expect(client.send(message)).toBe("dropped-backpressure");
    expect(client.stats).toEqual({ sent: 0, dropped: 1 });
    sockets[0]!.bufferedAmount = 0;
    expect(client.send(message)).toBe("sent");
  });

  it("explains an unreachable bridge", () => {
    const { client, statuses, sockets } = setup();
    client.connect();
    sockets[0]!.onerror?.({});
    sockets[0]!.onclose?.({ code: 1006, reason: "" });
    expect(statuses.at(-1)).toEqual({ status: "closed", error: expect.stringContaining("npm run bridge") });
  });

  it("reports nothing for a disconnect the caller asked for, and ignores the old socket's late events", () => {
    const { client, statuses, sockets } = setup();
    client.connect();
    sockets[0]!.open();
    client.disconnect();
    expect(sockets[0]!.closed).toBe(true);
    sockets[0]!.onclose?.({ code: 1000, reason: "" });
    expect(statuses).toEqual([{ status: "connecting" }, { status: "connected" }]);
    expect(client.send(message)).toBe("not-connected");
  });
});
