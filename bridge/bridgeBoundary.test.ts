import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The bridge must stay extractable: its runtime import graph may reach only
 * the shared protocol and encoders, never camera, perception, application,
 * UI, MediaPipe or React code. Type-only imports are erased and allowed.
 */
const ROOT = resolve(__dirname, "..");
const FORBIDDEN = [/^src\/(capture|perception|application|ui|recording|diagnostics)\//, /^@mediapipe\//, /^react/];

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
    const reached = [...graph(resolve(ROOT, "bridge/vmcBridge.ts"))].map((f) => (f.startsWith(ROOT) ? relative(ROOT, f) : f));
    expect(reached.filter((f) => FORBIDDEN.some((re) => re.test(f)))).toEqual([]);
    // Sanity: the walk did reach the shared encoders.
    expect(reached).toContain("src/integrations/vmc/osc.ts");
    expect(reached).toContain("src/motion/retargeting/unityHumanoid/fingerBones.ts");
  });
});
