import { readFileSync } from "node:fs";
import path, { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The bridge must stay extractable: its runtime import graph may reach only
 * the shared protocol and encoders, never camera, perception, application,
 * UI, MediaPipe or React code. Type-only imports are erased and allowed.
 */
const ROOT = resolve(__dirname, "..");
const FORBIDDEN = [/^src\/(capture|perception|application|ui|recording|diagnostics)\//, /^@mediapipe\//, /^react/];

type PathApi = Pick<typeof path, "relative" | "sep">;

/**
 * A reached module as a repository path with "/" separators, so FORBIDDEN and the
 * reachability assertions see the same spelling on Windows and POSIX. Package
 * specifiers (not under the root) are returned unchanged.
 */
function toRepositoryPath(file: string, root: string = ROOT, pathApi: PathApi = path): string {
  if (!file.startsWith(root)) return file;
  return pathApi.relative(root, file).split(pathApi.sep).join("/");
}

const forbiddenOf = (reached: string[]) => reached.filter((f) => FORBIDDEN.some((re) => re.test(f)));

function runtimeImports(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^import\s+(type\s+)?([^;]*?)\s+from\s+"([^"]+)";/gms)) {
    if (match[1]) continue; // import type { ... }
    const clause = match[2]!;
    // import { type A, type B } from "x" is erased entirely.
    const names = clause.replace(/^\{|\}$/g, "").split(",").map((n) => n.trim()).filter(Boolean);
    if (clause.startsWith("{") && names.every((n) => n.startsWith("type "))) continue;
    specifiers.push(match[3]!);
  }
  return specifiers;
}

function graph(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of runtimeImports(file)) {
      if (spec.startsWith(".")) visit(resolve(dirname(file), spec.endsWith(".ts") ? spec : `${spec}.ts`));
      else seen.add(spec);
    }
  };
  visit(entry);
  return seen;
}

describe("bridge boundary", () => {
  it("reaches no camera, perception, application, UI, MediaPipe or React code at runtime", () => {
    const reached = [...graph(resolve(ROOT, "bridge/vmcBridge.ts"))].map((f) => toRepositoryPath(f));
    expect(forbiddenOf(reached)).toEqual([]);
    // Sanity: the walk did reach the shared encoders.
    expect(reached).toContain("src/integrations/vmc/osc.ts");
    expect(reached).toContain("src/motion/retargeting/unityHumanoid/fingerBones.ts");
  });

  // The check must hold whichever separator the platform uses: a native Windows path
  // ("src\\ui\\…") would otherwise slip past FORBIDDEN and miss the reachability checks.
  it.each([
    ["Windows", path.win32, "C:\\work\\motionlab", (...segments: string[]) => `C:\\work\\motionlab\\${segments.join("\\")}`],
    ["POSIX", path.posix, "/work/motionlab", (...segments: string[]) => `/work/motionlab/${segments.join("/")}`],
  ] as const)("normalizes %s paths before both checks", (_platform, pathApi, root, at) => {
    const reached = [
      at("bridge", "vmcBridge.ts"),
      at("src", "integrations", "vmc", "osc.ts"),
      at("src", "ui", "viewer.ts"),
      at("src", "perception", "landmarks.ts"),
      "@mediapipe/tasks-vision",
      "react",
      "node:dgram",
    ].map((f) => toRepositoryPath(f, root, pathApi));
    expect(reached).toContain("src/integrations/vmc/osc.ts");
    expect(forbiddenOf(reached)).toEqual(["src/ui/viewer.ts", "src/perception/landmarks.ts", "@mediapipe/tasks-vision", "react"]);
  });
});
