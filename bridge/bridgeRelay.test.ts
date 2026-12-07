import { describe, expect, it } from "vitest";
import { decodeBundle } from "../src/testSupport/oscDecode";
import { BridgeRelay } from "./bridgeRelay";

const pose = (names: string[]) =>
  JSON.stringify({ type: "pose", version: 1, bones: names.map((name) => ({ name, rotation: [0, 0, 0, 1] })) });

function setup(maxInFlight = 8) {
  const packets: Uint8Array[] = [];
  const pending: ((error: Error | null) => void)[] = [];
  const relay = new BridgeRelay({
    now: () => 2,
    maxInFlight,
    send: (packet, done) => {
      packets.push(packet);
      pending.push(done);
    },
  });
  return { relay, packets, pending };
}

describe("BridgeRelay", () => {
  it("relays a valid pose as VMC bundles", () => {
    const { relay, packets } = setup();
    expect(relay.handle(pose(["LeftIndexProximal", "LeftIndexIntermediate"]))).toEqual({ status: "relayed", packets: 1 });
    const messages = decodeBundle(packets[0]!);
    expect(messages.map((m) => m.address)).toEqual(["/VMC/Ext/OK", "/VMC/Ext/T", "/VMC/Ext/Bone/Pos", "/VMC/Ext/Bone/Pos"]);
    expect(messages[1]!.args).toEqual([2]);
  });

  it("sends nothing for an invalid message and counts the rejection", () => {
    const { relay, packets } = setup();
    expect(relay.handle(pose(["Hips"]))).toMatchObject({ status: "rejected" });
    expect(packets).toHaveLength(0);
    expect(relay.stats).toMatchObject({ rejected: 1, relayed: 0 });
  });

  it("drops whole poses beyond the in-flight bound and recovers when sends complete", () => {
    const { relay, pending } = setup(2);
    expect(relay.handle(pose(["LeftIndexProximal"])).status).toBe("relayed");
    expect(relay.handle(pose(["LeftIndexProximal"])).status).toBe("relayed");
    expect(relay.handle(pose(["LeftIndexProximal"])).status).toBe("dropped");
    pending.shift()!(null);
    expect(relay.handle(pose(["LeftIndexProximal"])).status).toBe("relayed");
    pending.shift()!(new Error("network unreachable"));
    expect(relay.stats).toMatchObject({ relayed: 3, dropped: 1, sendErrors: 1, lastError: "network unreachable" });
  });
});
