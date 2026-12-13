import type { ProviderProvenance, ProviderRef } from "./landmarkObservations";

/**
 * Checks a provider description read from disk (a clip manifest or a raw
 * observation record) against the ProviderRef contract before it is trusted
 * (issue #33). Provider-independent: whether a provider is one this build can
 * interpret is decided at that provider's own boundary.
 *
 * Provenance is optional in the contract (absent before a provider loads), so
 * an absent one stays unknown. A present but malformed one is refused, never
 * passed on as if it were valid. Errors name the field, never its value.
 */

export type ProviderRefCheck = { readonly ok: true; readonly ref: ProviderRef } | { readonly ok: false; readonly error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isSha256 = (v: unknown): boolean => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
/** JSON.parse reads an out-of-range number such as 1e400 as Infinity; it would be misleading report metadata. */
const isConfigurationValue = (v: unknown): boolean => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
const VERIFICATIONS = new Set<string>(["verified", "custom-unverified"] satisfies ProviderProvenance["modelAsset"]["verification"][]);

function provenanceProblem(value: unknown): string | null {
  if (!isObj(value)) return "provenance is not an object";
  const { runtime, modelAsset, configuration } = value;
  if (!isObj(runtime) || !isText(runtime.name) || !isText(runtime.version)) return "provenance.runtime needs a name and a version";
  if (!isObj(modelAsset)) return "provenance.modelAsset is not an object";
  if (!isText(modelAsset.url) || !isSha256(modelAsset.sha256) || !Number.isInteger(modelAsset.byteLength) || (modelAsset.byteLength as number) < 0) {
    return "provenance.modelAsset needs a url, a SHA-256 hash and a byte length";
  }
  if (!VERIFICATIONS.has(modelAsset.verification as string)) return "provenance.modelAsset.verification is not a known verification";
  if (modelAsset.expectedSha256 !== undefined && !isSha256(modelAsset.expectedSha256)) return "provenance.modelAsset.expectedSha256 is not a SHA-256 hash";
  if (modelAsset.verification === "verified" && modelAsset.expectedSha256 !== modelAsset.sha256) {
    return "provenance.modelAsset is marked verified but its hash isn't the expected one";
  }
  if (!isObj(configuration) || !Object.values(configuration).every(isConfigurationValue)) {
    return "provenance.configuration must hold only text, finite numbers and booleans";
  }
  return null;
}

export function checkProviderRef(value: unknown): ProviderRefCheck {
  if (!isObj(value)) return { ok: false, error: "the provider description is not an object." };
  if (!isText(value.id)) return { ok: false, error: "the provider description has no id." };
  if (!isText(value.model)) return { ok: false, error: "the provider description has no model." };
  if (value.provenance !== undefined) {
    const problem = provenanceProblem(value.provenance);
    if (problem) return { ok: false, error: `the provider description's ${problem}.` };
  }
  return { ok: true, ref: value as unknown as ProviderRef };
}
