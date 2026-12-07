import { describe, expect, it } from "vitest";
import { verifyModelAsset, type LoadedModelAsset } from "./modelAsset";

const asset = (sha256: string): LoadedModelAsset => ({ url: "https://example.test/m.task", bytes: new Uint8Array(), sha256 });

describe("verifyModelAsset", () => {
  it("verifies a pinned model whose hash matches", () => {
    expect(verifyModelAsset(asset("abc"), { kind: "pinned", url: "u", sha256: "abc" })).toBe("verified");
  });

  it("refuses a pinned model whose hash differs", () => {
    expect(() => verifyModelAsset(asset("xyz"), { kind: "pinned", url: "u", sha256: "abc" })).toThrow(/does not match the pinned version/);
  });

  it("allows a custom model but marks it unverified", () => {
    expect(verifyModelAsset(asset("anything"), { kind: "custom", url: "u" })).toBe("custom-unverified");
  });
});
