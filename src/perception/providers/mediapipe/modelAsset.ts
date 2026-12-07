/** A downloaded model file plus the identity needed to reproduce results with it. */
export interface LoadedModelAsset {
  readonly url: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

export async function loadModelAsset(url: string): Promise<LoadedModelAsset> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Downloading the model failed (${response.status}): ${url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { url, bytes, sha256 };
}
