import { describe, expect, it } from "vitest";
import { SYNTHETIC_RECORDING_PROVIDER } from "../../testSupport/syntheticHand";
import { checkProviderRef } from "./provider-reference.logic";

describe("checkProviderRef", () => {
  const valid = SYNTHETIC_RECORDING_PROVIDER;
  const provenance = valid.provenance!;
  const asset = provenance.modelAsset;

  it("accepts a complete description, and one whose provenance is absent (unknown, not invalid)", () => {
    expect(checkProviderRef(valid)).toEqual({ ok: true, ref: valid });
    expect(checkProviderRef({ id: "p", model: "m" })).toEqual({ ok: true, ref: { id: "p", model: "m" } });
    const custom = { ...valid, provenance: { ...provenance, modelAsset: { url: asset.url, sha256: asset.sha256, byteLength: 0, verification: "custom-unverified" } } };
    expect(checkProviderRef(custom).ok).toBe(true);
  });

  it("refuses a malformed description, naming the field and never its value", () => {
    const MARKER = "PRIVATE-MARKER";
    const cases: unknown[] = [
      null,
      [MARKER],
      { id: MARKER },
      { id: "", model: MARKER },
      { ...valid, provenance: null },
      { ...valid, provenance: { ...provenance, runtime: { name: MARKER, version: "" } } },
      { ...valid, provenance: { ...provenance, modelAsset: MARKER } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, byteLength: -1 } } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, byteLength: 1.5 } } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, sha256: asset.sha256.toUpperCase() } } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, verification: MARKER } } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, expectedSha256: MARKER, verification: "custom-unverified" } } },
      { ...valid, provenance: { ...provenance, modelAsset: { ...asset, expectedSha256: undefined } } },
      { ...valid, provenance: { ...provenance, configuration: [MARKER] } },
      { ...valid, provenance: { ...provenance, configuration: { delegate: null } } },
    ];
    for (const value of cases) {
      const result = checkProviderRef(JSON.parse(JSON.stringify(value) ?? "null"));
      expect([value, result.ok]).toEqual([value, false]);
      expect(JSON.stringify(result)).not.toContain(MARKER);
    }
  });

  it("refuses a configuration number that JSON read as non-finite", () => {
    const text = JSON.stringify({ ...valid, provenance: { ...provenance, configuration: { delegate: "GPU", numThreads: 0 } } }).replace('"numThreads":0', '"numThreads":1e400');
    const parsed = JSON.parse(text);
    expect(parsed.provenance.configuration.numThreads).toBe(Infinity);
    expect(checkProviderRef(parsed)).toEqual({ ok: false, error: "the provider description's provenance.configuration must hold only text, finite numbers and booleans." });
    expect(checkProviderRef(JSON.parse(text.replace("1e400", "4"))).ok).toBe(true);
  });
});
