import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYNTHETIC_MOTION_SCRIPT, syntheticClip } from "../src/testSupport/syntheticHand";
import { gitRevision, runOfflineMotionQuality } from "./offline-motion-quality.host";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const REVISION = () => ({ commit: "d".repeat(40), modified: false });

let root: string;
let lines: { log: string[]; error: string[] };
const io = () => ({ log: (line: string) => lines.log.push(line), error: (line: string) => lines.error.push(line) });

function writeClip(name: string, frames = SYNTHETIC_MOTION_SCRIPT.slice(0, 10), observationsText?: string): string {
  const clip = syntheticClip(frames);
  const folder = join(root, "clips", name);
  mkdirSync(join(folder, "frames"), { recursive: true });
  writeFileSync(join(folder, "manifest.json"), clip.manifestText);
  writeFileSync(join(folder, "raw-observations.jsonl"), observationsText ?? clip.observationsText);
  return folder;
}

/** Every file under a folder with its content hash and modification time. */
function snapshot(folder: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[path] = `${sha256(readFileSync(path, "utf8"))}@${statSync(path).mtimeMs}`;
    }
  };
  walk(folder);
  return files;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "motionlab-offline-"));
  lines = { log: [], error: [] };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("offline motion-quality runner", () => {
  it("writes one report per clip with SHA-256 input fingerprints, leaving the clips untouched", () => {
    const a = writeClip("clip-a");
    writeClip("clip-b");
    const before = snapshot(join(root, "clips"));
    const out = join(root, "reports");
    expect(runOfflineMotionQuality([join(root, "clips"), "--out", out, "--created-at", "2026-01-01T00:00:00Z"], io(), REVISION)).toBe(0);
    expect(snapshot(join(root, "clips"))).toEqual(before);
    expect(readdirSync(out).sort()).toEqual(["clip-a.motion-quality.json", "clip-b.motion-quality.json"]);
    const report = JSON.parse(readFileSync(join(out, "clip-a.motion-quality.json"), "utf8"));
    expect(report.createdAt).toBe("2026-01-01T00:00:00Z");
    expect(report.analysis.revision).toEqual(REVISION());
    expect(report.provenance.source.clip.fingerprints).toEqual({
      algorithm: "sha256",
      manifest: sha256(readFileSync(join(a, "manifest.json"), "utf8")),
      committedObservations: sha256(readFileSync(join(a, "raw-observations.jsonl"), "utf8")),
    });
    expect(lines.log.filter((line) => line.startsWith("ok"))).toHaveLength(2);
    expect(lines.error).toEqual([]);
  });

  it("is byte-for-byte deterministic for the same inputs, code and --created-at", () => {
    writeClip("clip-a");
    const run = (out: string) => {
      runOfflineMotionQuality([join(root, "clips", "clip-a"), "--out", join(root, out), "--created-at", "2026-01-01T00:00:00Z"], io(), REVISION);
      return readFileSync(join(root, out, "clip-a.motion-quality.json"), "utf8");
    };
    expect(run("first")).toBe(run("second"));
  });

  it("refuses an output folder inside a clip folder, and writes nothing", () => {
    const clip = writeClip("clip-a");
    const before = snapshot(clip);
    expect(runOfflineMotionQuality([clip, "--out", join(clip, "reports")], io(), REVISION)).toBe(2);
    expect(runOfflineMotionQuality([join(root, "clips"), "--out", clip], io(), REVISION)).toBe(2);
    expect(lines.error.join("\n")).toMatch(/inside the clip clip-a; clips are read only/);
    expect(snapshot(clip)).toEqual(before);
  });

  it("never replaces an existing report, and goes on with the other clips", () => {
    writeClip("clip-a");
    writeClip("clip-b");
    const out = join(root, "reports");
    mkdirSync(out);
    writeFileSync(join(out, "clip-a.motion-quality.json"), "unrelated");
    expect(runOfflineMotionQuality([join(root, "clips"), "--out", out], io(), REVISION)).toBe(1);
    expect(readFileSync(join(out, "clip-a.motion-quality.json"), "utf8")).toBe("unrelated");
    expect(lines.error).toEqual(["failed  clip-a: clip-a.motion-quality.json already exists in the output folder; it was not replaced."]);
    expect(readdirSync(out)).toContain("clip-b.motion-quality.json");
  });

  it("reports a clip's failure without its recorded contents", () => {
    const clip = syntheticClip(SYNTHETIC_MOTION_SCRIPT.slice(0, 3));
    writeClip("clip-bad", SYNTHETIC_MOTION_SCRIPT.slice(0, 3), clip.observationsText.replace('"leftHandLandmarks":[[', '"leftHandLandmarks":[["SECRET-VALUE",'));
    writeClip("clip-missing");
    writeFileSync(join(root, "clips", "clip-missing", "raw-observations.jsonl"), "");
    expect(runOfflineMotionQuality([join(root, "clips"), "--out", join(root, "reports")], io(), REVISION)).toBe(1);
    expect(lines.error).toEqual([
      "failed  clip-bad: observation line 1 (committed frame 0): output.leftHandLandmarks[0] is not a set of 21 landmarks.",
      "failed  clip-missing: the clip has 10 committed frames but only 0 complete observation lines.",
    ]);
    expect(lines.error.join("\n")).not.toMatch(/SECRET/);
  });

  it("explains usage problems instead of guessing", () => {
    writeClip("clip-a");
    expect(runOfflineMotionQuality([join(root, "clips")], io(), REVISION)).toBe(2);
    expect(runOfflineMotionQuality([join(root, "clips"), "--out", join(root, "r"), "--created-at", "yesterday"], io(), REVISION)).toBe(2);
    expect(runOfflineMotionQuality([join(root, "nothing-here"), "--out", join(root, "r")], io(), REVISION)).toBe(2);
    mkdirSync(join(root, "empty"));
    expect(runOfflineMotionQuality([join(root, "empty"), "--out", join(root, "r")], io(), REVISION)).toBe(2);
    expect(lines.error.join("\n")).toMatch(/--out is required[\s\S]*--created-at must be an ISO date[\s\S]*is not a folder[\s\S]*holds none/);
  });

  it("records the Git revision when there is one, and nothing in its place when there isn't", () => {
    const revision = gitRevision();
    if (revision !== null) expect(revision.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(gitRevision(join(root))).toBeNull();
  });

  it("analyses through modules that load no inference runtime", () => {
    const source = readFileSync(new URL("../src/perception/providers/mediapipe/holistic/holistic-perception-frame.logic.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/^import .* from "(.+)";$/gm)].map((match) => match[1]!);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((path) => /tasks-vision|visionRuntime|modelAsset|holisticProvider/.test(path))).toEqual([]);
  });
});
