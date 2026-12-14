import { describe, expect, it } from "vitest";
import { FILTER_COMPARISON_FORMAT, FILTER_COMPARISON_INTERPRETATION } from "../diagnostics/filter-comparison.results";
import { EXPLORATORY_ONE_EURO_GRID, type OneEuroRotationParameters } from "../motion/hand/filters/filtered-hand-pose.contracts";
import { SYNTHETIC_MOTION_SCRIPT, syntheticClip } from "../testSupport/syntheticHand";
import { compareRecordedClipFilters, MAX_PARAMETER_SETS, validateParameterSets } from "./offline-filter-comparison.logic";
import { analyzeRecordedClip, prepareRecordedClip, type PreparedClip } from "./offline-motion-quality.logic";

const sha256 = (text: string) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
};
const context = { createdAt: "2026-01-01T00:00:00.000Z", revision: { commit: "c".repeat(40), modified: false }, sha256 };
const A: OneEuroRotationParameters = { minCutoffHz: 1, beta: 0.02, derivativeCutoffHz: 1 };
const B: OneEuroRotationParameters = { minCutoffHz: 4, beta: 0, derivativeCutoffHz: 1 };

function prepared(): { clip: PreparedClip; observationsText: string } {
  const clip = syntheticClip(SYNTHETIC_MOTION_SCRIPT);
  const result = prepareRecordedClip("clip-a", clip.manifestText);
  if (!result.ok) throw new Error(result.error);
  return { clip: result.clip, observationsText: clip.observationsText };
}

function compare(sets: readonly OneEuroRotationParameters[]) {
  const { clip, observationsText } = prepared();
  const result = compareRecordedClipFilters(clip, observationsText, sets, context);
  if (!result.ok) throw new Error(result.error);
  return result.reports;
}

describe("compareRecordedClipFilters", () => {
  it("writes one report per parameter set, each with its identity, algorithm and the clip's provenance", () => {
    const reports = compare([A, B]);
    expect(reports.map((r) => r.parameterSetId)).toEqual(["one-euro-mc1-b0.02-dc1", "one-euro-mc4-b0-dc1"]);
    const { clip, observationsText } = prepared();
    const motionQuality = analyzeRecordedClip(clip, observationsText, context);
    if (!motionQuality.ok) throw new Error(motionQuality.error);
    for (const { parameterSetId, report } of reports) {
      expect(report).toMatchObject({ format: FILTER_COMPARISON_FORMAT, version: 1, createdAt: context.createdAt, interpretation: FILTER_COMPARISON_INTERPRETATION });
      expect(report.filter).toMatchObject({ algorithm: "motionlab.one-euro-rotation/v1", parameterSetId });
      expect(report.provenance).toEqual(motionQuality.report.provenance);
      expect(report.analysis).toEqual(motionQuality.report.analysis);
      expect(report.frames.processed).toBe(40);
    }
  });

  it("keeps tracking unchanged and passes the first pose after each reset through", () => {
    for (const { report } of compare([A, B])) {
      for (const side of ["left", "right"] as const) {
        const tracking = report.hands[side].tracking;
        expect(tracking.equal).toBe(true);
        expect(tracking.filtered).toEqual(tracking.unfiltered);
        expect(tracking.passthroughMaxDistanceDeg).toBe(0);
      }
      // Left: the first pose, and the first after each of its two dropouts.
      expect(report.hands.left.tracking.passthroughs).toBe(3);
      expect(report.hands.left.discontinuities.reacquisitions).toBe(2);
    }
  });

  it("filters: the filtered version differs, and less variation means a lag", () => {
    const { report } = compare([{ minCutoffHz: 0.5, beta: 0, derivativeCutoffHz: 1 }])[0]!;
    const left = report.hands.left;
    expect(left.rotations.pooled.distanceDeg!.max).toBeGreaterThan(0);
    expect(left.rotations.pooled.filteredStepDeg!.p50).toBeLessThan(left.rotations.pooled.unfilteredStepDeg!.p50);
    expect(left.lag.pooled.channels).toBe(19);
    expect(left.lag.pooled.measured + Object.values(left.lag.pooled.unidentifiable).reduce((a: number, b: number) => a + b, 0)).toBe(19);
  });

  it("is deterministic, and leaves the unfiltered analysis as it was", () => {
    const { clip, observationsText } = prepared();
    const before = analyzeRecordedClip(clip, observationsText, context);
    expect(JSON.stringify(compare([A]))).toBe(JSON.stringify(compare([A])));
    expect(analyzeRecordedClip(clip, observationsText, context)).toEqual(before);
  });

  it("holds no per-frame data: derived statistics only", () => {
    const report = compare([A])[0]!.report;
    const text = JSON.stringify(report);
    for (const forbidden of ["anglesDeg", "\"rotation\"", "Landmarks", "hingeResidual"]) expect(text).not.toContain(forbidden);
    // Every measurement is a count, a distribution or a single value: the report holds no list at all.
    const lists: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) lists.push(path);
      else if (typeof value === "object" && value !== null) for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
    };
    walk(report, "report");
    expect(lists).toEqual([]);
  });

  it("refuses an empty, oversized, invalid or repeated list of parameter sets", () => {
    expect(() => validateParameterSets([])).toThrow(RangeError);
    expect(() => validateParameterSets(Array.from({ length: MAX_PARAMETER_SETS + 1 }, (_, i) => ({ ...A, minCutoffHz: 1 + i / 100 })))).toThrow(RangeError);
    expect(() => validateParameterSets([{ ...A, beta: -1 }])).toThrow(RangeError);
    expect(() => validateParameterSets([A, { ...A }])).toThrow(/more than once/);
    expect(() => validateParameterSets(EXPLORATORY_ONE_EURO_GRID)).not.toThrow();
  });

  it("reports a clip that can't be replayed, without its contents", () => {
    const { clip } = prepared();
    const result = compareRecordedClipFilters(clip, "", [A], context);
    expect(result.ok).toBe(false);
  });
});
