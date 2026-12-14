import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import * as nodePath from "node:path";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  analyzeRecordedClip,
  MAX_MANIFEST_BYTES,
  observationByteLimit,
  prepareRecordedClip,
} from "../src/application/offline-motion-quality.logic";
import { compareRecordedClipFilters, MAX_PARAMETER_SETS, validateParameterSets } from "../src/application/offline-filter-comparison.logic";
import type { FilterComparisonReport } from "../src/diagnostics/filter-comparison.results";
import type { AnalysisRevision, MotionQualityReport } from "../src/diagnostics/hand-motion-quality.results";
import { EXPLORATORY_ONE_EURO_GRID, type OneEuroRotationParameters } from "../src/motion/hand/filters/filtered-hand-pose.contracts";
import { CLIP_FILES } from "../src/recording/clipFormat";

/**
 * Offline motion-quality runner (issue #33; docs/ARCHITECTURE.md, "Offline
 * analysis of recorded observations"). The Node host: it owns the command
 * line, reading clips, hashing, the Git revision and writing reports, and
 * hands each clip to analyzeRecordedClip, which owns the analysis.
 *
 *   npm run diagnose:motion-quality -- <clip-or-folder-of-clips> --out <folder> [--created-at <ISO time>]
 *     [--one-euro <minCutoffHz>:<beta>:<derivativeCutoffHz>]... [--one-euro-grid]
 *
 * With --one-euro or --one-euro-grid (issue #49), each clip gets one offline
 * filter comparison per parameter set (compareRecordedClipFilters) instead of
 * the motion-quality report: <clip>.filter-comparison.<parameter set>.json.
 *
 * Clips are read only. Reports go to the output folder, never into a clip
 * folder, and never replace an existing file. Real clips and their reports
 * are personal data: keep both out of the repository.
 *
 * Each clip is loaded in order: the manifest's size is checked, the manifest
 * is prepared (prepareRecordedClip), and only then is the observation file's
 * size checked against the clip's limit (observationByteLimit) and the file
 * read. A clip that is too large is refused before its observations load.
 */

type PlatformPath = typeof nodePath.posix;

const USAGE =
  "Usage: npm run diagnose:motion-quality -- <clip-or-folder-of-clips> --out <folder> [--created-at <ISO time>] [--one-euro <minCutoffHz>:<beta>:<derivativeCutoffHz>]... [--one-euro-grid]";
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** What decides the analysis: a change here makes the recorded revision "modified". */
const ANALYSIS_PATHS = ["src", "scripts", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.scripts.json"];

export interface RunnerIo {
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

interface Options {
  readonly input: string;
  readonly out: string;
  readonly createdAt: string | null;
  /** Empty: the motion-quality report. Otherwise one filter comparison per set. */
  readonly parameterSets: readonly OneEuroRotationParameters[];
}

const DECIMAL = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** "<minCutoffHz>:<beta>:<derivativeCutoffHz>", three plain decimal numbers; null when malformed. Ranges are checked later. */
export function parseOneEuroSet(text: string): OneEuroRotationParameters | null {
  const parts = text.split(":");
  if (parts.length !== 3 || !parts.every((p) => DECIMAL.test(p))) return null;
  const [minCutoffHz, beta, derivativeCutoffHz] = parts.map(Number) as [number, number, number];
  return { minCutoffHz, beta, derivativeCutoffHz };
}

function parseArgs(argv: readonly string[]): Options | string {
  let input: string | null = null;
  let out: string | null = null;
  let createdAt: string | null = null;
  const parameterSets: OneEuroRotationParameters[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--one-euro-grid") {
      parameterSets.push(...EXPLORATORY_ONE_EURO_GRID);
    } else if (arg === "--one-euro") {
      const value = argv[++i];
      if (value === undefined) return `${arg} needs a value.`;
      const set = parseOneEuroSet(value);
      if (!set) return "--one-euro takes <minCutoffHz>:<beta>:<derivativeCutoffHz>, three decimal numbers.";
      parameterSets.push(set);
    } else if (arg === "--out" || arg === "--created-at") {
      const value = argv[++i];
      if (value === undefined) return `${arg} needs a value.`;
      if (arg === "--out") out = value;
      else createdAt = value;
    } else if (arg.startsWith("--")) {
      return `unknown option ${arg}.`;
    } else if (input === null) {
      input = arg;
    } else {
      return "give one clip folder or one folder of clips.";
    }
  }
  if (input === null) return "no clip folder given.";
  if (out === null) return "--out is required: reports are never written next to the clips.";
  if (createdAt !== null && Number.isNaN(Date.parse(createdAt))) return "--created-at must be an ISO date and time.";
  if (parameterSets.length > 0) {
    try {
      validateParameterSets(parameterSets);
    } catch (error) {
      return `filter parameter sets: ${(error as Error).message} (at most ${MAX_PARAMETER_SETS}; see docs/ARCHITECTURE.md for the ranges).`;
    }
  }
  return { input, out, createdAt, parameterSets };
}

/**
 * Whether `child` is `parent` or inside it, by path segments: "..reports" is
 * a child, "../reports" is not. Both paths should already be real paths
 * (symbolic links resolved); `path` lets tests check Windows paths too.
 */
export function isInside(child: string, parent: string, path: PlatformPath = nodePath): boolean {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  if (path.isAbsolute(rel)) return false;
  return rel.split(path.sep)[0] !== "..";
}

/** Reads a file only if it is at most `limit` bytes; a missing file reads as "" when `missingAsEmpty`. */
function readBounded(file: string, limit: number, label: string, missingAsEmpty = false): string {
  if (missingAsEmpty && !existsSync(file)) return "";
  const size = statSync(file).size;
  if (size > limit) throw new Error(`${label} is ${size} bytes, more than this clip's limit of ${limit}; the clip is not analysed.`);
  return readFileSync(file, "utf8");
}

/** The real path of a folder that may not exist yet: its nearest existing ancestor resolved, the rest appended. */
function realPathOfFutureFolder(path: string): string {
  const absolute = resolve(path);
  let existing = absolute;
  while (!existsSync(existing)) existing = dirname(existing);
  return join(realpathSync(existing), relative(existing, absolute));
}

const hasManifest = (folder: string) => existsSync(join(folder, CLIP_FILES.manifest));

function clipFolders(input: string): string[] {
  if (hasManifest(input)) return [input];
  return readdirSync(input)
    .sort()
    .map((name) => join(input, name))
    .filter((path) => statSync(path).isDirectory() && hasManifest(path));
}

/** The revision from Git, or null when it can't be read. Never a package version. */
export function gitRevision(repo: string = REPO): AnalysisRevision | null {
  try {
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const commit = git("rev-parse", "HEAD").trim();
    if (!/^[0-9a-f]{40}$/.test(commit)) return null;
    const modified = git("status", "--porcelain", "--", ...ANALYSIS_PATHS).trim() !== "";
    return { commit, modified };
  } catch {
    return null;
  }
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function summary(report: MotionQualityReport): string {
  const hand = (side: "left" | "right") => {
    const { evaluations, outputs } = report.hands[side].tracking;
    return `${side} solved ${evaluations.solved ?? 0}, held ${outputs.held ?? 0}`;
  };
  const source = report.provenance?.source;
  const excluded = source?.kind === "recorded-observations" ? source.clip.excludedObservationLines : 0;
  return `${report.frames.processed} frames analysed, ${excluded} excluded observation lines; ${hand("left")}; ${hand("right")}`;
}

function comparisonSummary(reports: readonly FilterComparisonReport[]): string {
  const disagreements = reports.filter((r) => !r.hands.left.tracking.equal || !r.hands.right.tracking.equal).length;
  return `${reports.length} parameter sets compared over ${reports[0]?.frames.processed ?? 0} frames; tracking differs in ${disagreements}`;
}

/** Writes a new file; never replaces one. */
function writeExclusive(target: string, value: unknown): void {
  try {
    writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`${basename(target)} already exists in the output folder; it was not replaced.`);
    throw error;
  }
}

/** Runs the command; returns the process exit code (0: every clip analysed; 1: a clip failed; 2: usage or setup). */
export function runOfflineMotionQuality(argv: readonly string[], io: RunnerIo, revision: () => AnalysisRevision | null = gitRevision): number {
  const options = parseArgs(argv);
  if (typeof options === "string") {
    io.error(`${options}\n${USAGE}`);
    return 2;
  }
  if (!existsSync(options.input) || !statSync(options.input).isDirectory()) {
    io.error(`${options.input} is not a folder.`);
    return 2;
  }
  const clips = clipFolders(options.input);
  if (clips.length === 0) {
    io.error(`${options.input} is not a clip folder and holds none (no ${CLIP_FILES.manifest}).`);
    return 2;
  }
  const out = realPathOfFutureFolder(options.out);
  const inside = clips.find((clip) => isInside(out, realpathSync(clip)));
  if (inside) {
    io.error(`The output folder is inside the clip ${basename(inside)}; clips are read only. Choose a folder outside every clip.`);
    return 2;
  }
  mkdirSync(out, { recursive: true });

  const context = { createdAt: options.createdAt ?? new Date().toISOString(), revision: revision(), sha256 };
  let failed = 0;
  for (const clip of clips) {
    const name = basename(clip);
    try {
      const prepared = prepareRecordedClip(name, readBounded(join(clip, CLIP_FILES.manifest), MAX_MANIFEST_BYTES, CLIP_FILES.manifest));
      if (!prepared.ok) throw new Error(prepared.error);
      const observationsText = readBounded(
        join(clip, CLIP_FILES.rawObservations),
        observationByteLimit(prepared.clip),
        CLIP_FILES.rawObservations,
        true,
      );
      if (options.parameterSets.length > 0) {
        const result = compareRecordedClipFilters(prepared.clip, observationsText, options.parameterSets, context);
        if (!result.ok) throw new Error(result.error);
        const targets = result.reports.map((r) => join(out, `${name}.filter-comparison.${r.parameterSetId}.json`));
        // Refuse before writing any, so a collision doesn't leave this clip half written.
        const existing = targets.find((target) => existsSync(target));
        if (existing) throw new Error(`${basename(existing)} already exists in the output folder; nothing was written for this clip.`);
        result.reports.forEach((r, i) => writeExclusive(targets[i]!, r.report));
        io.log(`ok      ${name}: ${comparisonSummary(result.reports.map((r) => r.report))}`);
      } else {
        const result = analyzeRecordedClip(prepared.clip, observationsText, context);
        if (!result.ok) throw new Error(result.error);
        writeExclusive(join(out, `${name}.motion-quality.json`), result.report);
        io.log(`ok      ${name}: ${summary(result.report)}`);
      }
    } catch (error) {
      failed++;
      io.error(`failed  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  io.log(`${clips.length - failed} of ${clips.length} clips analysed; reports in ${out}`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = runOfflineMotionQuality(process.argv.slice(2), { log: console.log, error: console.error });
}
