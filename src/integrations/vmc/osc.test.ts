import { describe, expect, it } from "vitest";
import { decodeBundle, decodeMessage } from "../../testSupport/oscDecode";
import { encodeOscBundle, encodeOscMessage } from "./osc";
import { MAX_BONES_PER_BUNDLE, vmcBundles } from "./vmcMessages";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("OSC encoding", () => {
  it("encodes the OSC 1.0 spec example byte for byte", () => {
    // "/oscillator/4/frequency" ,f 440.0 (OSC 1.0 specification example)
    const encoded = encodeOscMessage({ address: "/oscillator/4/frequency", args: [{ type: "f", value: 440 }] });
    const expected = new Uint8Array([
      ...new TextEncoder().encode("/oscillator/4/frequency"), 0,
      0x2c, 0x66, 0x00, 0x00,
      0x43, 0xdc, 0x00, 0x00,
    ]);
    expect(encoded).toEqual(expected);
  });

  it("pads strings whose length is already a multiple of 4 with a full null word", () => {
    expect(encodeOscMessage({ address: "/abc", args: [] })).toEqual(bytes(0x2f, 0x61, 0x62, 0x63, 0, 0, 0, 0, 0x2c, 0, 0, 0));
  });

  it("encodes int32 and strings, including non-ASCII, as UTF-8", () => {
    const decoded = decodeMessage(
      encodeOscMessage({ address: "/x", args: [{ type: "i", value: -2 }, { type: "s", value: "ä指" }] }),
    );
    expect(decoded).toEqual({ address: "/x", types: "is", args: [-2, "ä指"] });
  });

  it("refuses non-finite numbers and addresses without a leading slash", () => {
    expect(() => encodeOscMessage({ address: "/x", args: [{ type: "f", value: NaN }] })).toThrow();
    expect(() => encodeOscMessage({ address: "x", args: [] })).toThrow();
  });

  it("wraps messages in an 'immediately' bundle with size-prefixed elements", () => {
    const bundle = encodeOscBundle([
      { address: "/a", args: [{ type: "i", value: 1 }] },
      { address: "/b", args: [] },
    ]);
    expect(decodeBundle(bundle)).toEqual([
      { address: "/a", types: "i", args: [1] },
      { address: "/b", types: "", args: [] },
    ]);
  });
});

describe("VMC bundles", () => {
  const bone = (name: string) => ({ name, rotation: [0, 0, 0.6, 0.8] as const });

  it("sends availability and time first, then Bone/Pos with zero position and xyzw rotation", () => {
    const [first] = vmcBundles([bone("LeftIndexProximal")], 1.5).map(encodeOscBundle);
    expect(decodeBundle(first!)).toEqual([
      { address: "/VMC/Ext/OK", types: "i", args: [1] },
      { address: "/VMC/Ext/T", types: "f", args: [1.5] },
      {
        address: "/VMC/Ext/Bone/Pos",
        types: "sfffffff",
        args: ["LeftIndexProximal", 0, 0, 0, 0, 0, expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)],
      },
    ]);
  });

  it("splits 30 bones into bundles of at most one hand", () => {
    const names = Array.from({ length: 30 }, (_, i) => `B${i}`);
    const groups = vmcBundles(names.map(bone), 0);
    expect(groups).toHaveLength(2);
    expect(groups[1]!.length).toBe(MAX_BONES_PER_BUNDLE);
    for (const packet of groups.map(encodeOscBundle)) expect(packet.length).toBeLessThan(1500);
  });
});
