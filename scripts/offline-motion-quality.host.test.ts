import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYNTHETIC_MOTION_SCRIPT, syntheticClip } from "../src/testSupport/syntheticHand";
import { MAX_OBSERVATION_BYTES_PER_LINE } from "../src/application/offline-motion-quality.logic";
import { gitRevision, isInside, parseOneEuroSet, runOfflineMotionQuality } from "./offline-motion-quality.host";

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

  it("compares paths by segment: a dot-prefixed child is inside, a sibling or a parent is not", () => {
    // Clip folders and outputs as real paths, on POSIX and on Windows.
    const posixCases: [string, boolean][] = [
      ["/c/clip", true],
      ["/c/clip/reports", true],
      ["/c/clip/..reports", true],
      ["/c/clip/...", true],
      ["/c/clip/a/../b", true],
      ["/c/clip-reports", false],
      ["/c/clip2", false],
      ["/c", false],
      ["/c/clip/..", false],
      ["/c/clip/../other", false],
      ["/other", false],
    ];
    for (const [child, inside] of posixCases) expect([child, isInside(child, "/c/clip", posix)]).toEqual([child, inside]);
    const win32Cases: [string, boolean][] = [
      ["C:\\c\\clip\\..reports", true],
      ["c:\\C\\CLIP\\reports", true], // Windows paths compare without case
      ["C:\\c\\clip-reports", false],
      ["C:\\c", false],
      ["D:\\c\\clip\\reports", false], // another drive: relative() gives an absolute path
    ];
    for (const [child, inside] of win32Cases) expect([child, isInside(child, "C:\\c\\clip", win32)]).toEqual([child, inside]);
  });

  it("refuses a dot-prefixed child of a clip and a symbolic-link alias into it; allows a sibling", () => {
    const clip = writeClip("clip-a");
    const before = snapshot(clip);
    expect(runOfflineMotionQuality([clip, "--out", join(clip, "..reports")], io(), REVISION)).toBe(2);
    // A directory junction on Windows: unlike a directory symbolic link it needs neither Developer Mode nor
    // elevation. Node ignores the type elsewhere and makes a symbolic link. Both resolve through realpath.
    symlinkSync(clip, join(root, "alias"), process.platform === "win32" ? "junction" : "dir");
    expect(runOfflineMotionQuality([clip, "--out", join(root, "alias", "reports")], io(), REVISION)).toBe(2);
    // The clip given through the alias, the output in the real folder.
    expect(runOfflineMotionQuality([join(root, "alias"), "--out", join(clip, "reports")], io(), REVISION)).toBe(2);
    expect(lines.error.filter((line) => /inside the clip .*; clips are read only/.test(line))).toHaveLength(3);
    expect(snapshot(clip)).toEqual(before);
    expect(existsSync(join(clip, "..reports"))).toBe(false);
    expect(runOfflineMotionQuality([clip, "--out", join(root, "clips", "clip-a-reports")], io(), REVISION)).toBe(0);
  });

  it("refuses an observation file over the clip's size limit before reading it", () => {
    const clip = writeClip("clip-a", SYNTHETIC_MOTION_SCRIPT.slice(0, 1));
    // One committed frame and up to 20 outstanding ones allow 21 lines.
    const limit = 21 * MAX_OBSERVATION_BYTES_PER_LINE;
    truncateSync(join(clip, "raw-observations.jsonl"), limit + 1);
    expect(runOfflineMotionQuality([clip, "--out", join(root, "reports")], io(), REVISION)).toBe(1);
    expect(lines.error).toEqual([`failed  clip-a: raw-observations.jsonl is ${limit + 1} bytes, more than this clip's limit of ${limit}; the clip is not analysed.`]);
    expect(readdirSync(join(root, "reports"))).toEqual([]);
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

describe("offline filter comparison options", () => {
  const run = (...args: string[]) => runOfflineMotionQuality([join(root, "clips"), "--out", join(root, "reports"), "--created-at", "2026-01-01T00:00:00Z", ...args], io(), REVISION);

  it("writes one comparison per clip and parameter set instead of the motion-quality report, leaving the clips untouched", () => {
    writeClip("clip-a");
    writeClip("clip-b");
    const before = snapshot(join(root, "clips"));
    expect(run("--one-euro", "1:0.02:1", "--one-euro", "4:0:1")).toBe(0);
    expect(snapshot(join(root, "clips"))).toEqual(before);
    expect(readdirSync(join(root, "reports")).sort()).toEqual([
      "clip-a.filter-comparison.one-euro-mc1-b0.02-dc1.json",
      "clip-a.filter-comparison.one-euro-mc4-b0-dc1.json",
      "clip-b.filter-comparison.one-euro-mc1-b0.02-dc1.json",
      "clip-b.filter-comparison.one-euro-mc4-b0-dc1.json",
    ]);
    const report = JSON.parse(readFileSync(join(root, "reports", "clip-a.filter-comparison.one-euro-mc4-b0-dc1.json"), "utf8"));
    expect(report.format).toBe("calculogic-motionlab.filter-comparison");
    expect(report.filter.parameters).toEqual({ minCutoffHz: 4, beta: 0, derivativeCutoffHz: 1 });
    expect(report.provenance.source.clip.fingerprints.manifest).toBe(sha256(readFileSync(join(root, "clips", "clip-a", "manifest.json"), "utf8")));
    expect(lines.log[0]).toMatch(/^ok {6}clip-a: 2 parameter sets compared over 10 frames; tracking differs in 0$/);
  });

  it("runs the twenty exploratory sets with --one-euro-grid, deterministically", () => {
    writeClip("clip-a");
    expect(run("--one-euro-grid")).toBe(0);
    const first = readdirSync(join(root, "reports")).sort();
    expect(first).toHaveLength(20);
    const texts = first.map((name) => readFileSync(join(root, "reports", name), "utf8"));
    rmSync(join(root, "reports"), { recursive: true });
    expect(run("--one-euro-grid")).toBe(0);
    expect(first.map((name) => readFileSync(join(root, "reports", name), "utf8"))).toEqual(texts);
  });

  it("refuses malformed, out-of-range, repeated or too many parameter sets before reading any clip", () => {
    writeClip("clip-a");
    for (const args of [
      ["--one-euro"],
      ["--one-euro", "1:0.02"],
      ["--one-euro", "1:0.02:1:3"],
      ["--one-euro", "1:-0.02:1"],
      ["--one-euro", "0x10:0:1"],
      ["--one-euro", "1:abc:1"],
      ["--one-euro", "0:0:1"],
      ["--one-euro", "1:11:1"],
      ["--one-euro", "1:0:1", "--one-euro", "1.0:0:1"],
      ["--one-euro-grid", "--one-euro-grid", "--one-euro-grid"],
    ]) {
      expect(run(...args)).toBe(2);
    }
    expect(existsSync(join(root, "reports"))).toBe(false);
    expect(lines.error.join("\n")).toMatch(/more than once/);
    expect(lines.error.join("\n")).toMatch(/at most 50/);
  });

  it("parses three plain decimal numbers", () => {
    expect(parseOneEuroSet("0.5:0.005:1")).toEqual({ minCutoffHz: 0.5, beta: 0.005, derivativeCutoffHz: 1 });
    expect(parseOneEuroSet("1e-1:0:1")).toEqual({ minCutoffHz: 0.1, beta: 0, derivativeCutoffHz: 1 });
    for (const bad of ["", "1:2", " 1:0:1", "1:0:1 ", "NaN:0:1", "Infinity:0:1", "-1:0:1", "1::1"]) expect(parseOneEuroSet(bad)).toBeNull();
  });

  it("never replaces an existing comparison, writes nothing for that clip, and goes on with the others", () => {
    writeClip("clip-a");
    writeClip("clip-b");
    const out = join(root, "reports");
    mkdirSync(out);
    writeFileSync(join(out, "clip-a.filter-comparison.one-euro-mc4-b0-dc1.json"), "unrelated");
    expect(run("--one-euro", "1:0.02:1", "--one-euro", "4:0:1")).toBe(1);
    expect(readFileSync(join(out, "clip-a.filter-comparison.one-euro-mc4-b0-dc1.json"), "utf8")).toBe("unrelated");
    expect(lines.error).toEqual(["failed  clip-a: clip-a.filter-comparison.one-euro-mc4-b0-dc1.json already exists in the output folder; nothing was written for this clip."]);
    expect(readdirSync(out).sort()).toEqual([
      "clip-a.filter-comparison.one-euro-mc4-b0-dc1.json",
      "clip-b.filter-comparison.one-euro-mc1-b0.02-dc1.json",
      "clip-b.filter-comparison.one-euro-mc4-b0-dc1.json",
    ]);
  });
});
