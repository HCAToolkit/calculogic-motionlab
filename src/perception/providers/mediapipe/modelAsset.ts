/** A downloaded model file plus the identity needed to reproduce results with it. */
export interface LoadedModelAsset {
  readonly url: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/**
 * How a model asset is trusted:
 * - pinned: the standard model. Its bytes must match the expected hash, or loading fails.
 * - custom: an explicitly chosen experimental model. Any bytes load, and the
 *   provenance marks the result as unverified.
 */
export type ModelAssetPolicy =
  | { readonly kind: "pinned"; readonly url: string; readonly sha256: string }
  | { readonly kind: "custom"; readonly url: string };

export type ModelVerification = "verified" | "custom-unverified";

export async function loadModelAsset(url: string): Promise<LoadedModelAsset> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Downloading the model failed (${response.status}): ${url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { url, bytes, sha256 };
}

/** Applies the policy to downloaded bytes. Throws when a pinned model does not match. */
export function verifyModelAsset(asset: LoadedModelAsset, policy: ModelAssetPolicy): ModelVerification {
  if (policy.kind === "custom") return "custom-unverified";
  if (asset.sha256 !== policy.sha256) {
    throw new Error(
      `The downloaded model does not match the pinned version (expected SHA-256 ${policy.sha256}, got ${asset.sha256}). ` +
        "Results would not be comparable with other recordings, so it was not loaded.",
    );
  }
  return "verified";
}
