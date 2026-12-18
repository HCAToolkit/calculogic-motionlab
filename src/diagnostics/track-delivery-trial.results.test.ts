import { describe, expect, it } from "vitest";
import { X1_TRIAL_PLAN } from "./track-delivery-run.logic";
import { TrackDeliveryTrial, type TrialCondition } from "./track-delivery-trial.logic";
import { hiddenSpansOf, recoveryOf, silencesOf, summarizeWindow, trialReport, x1Report } from "./track-delivery-trial.results";

const at = (...times: number[]) => times.map((arrivalMs) => ({ arrivalMs, sourceMs: arrivalMs + 1000 }));

describe("silencesOf", () => {
  it("separates the leading, between and trailing silences of a window", () => {
    expect(silencesOf([1100, 1150, 1400], 1000, 1500, 0)).toEqual([
      { kind: "leading", startOffsetMs: 1000, durationMs: 100 },
      { kind: "between", startOffsetMs: 1100, durationMs: 50 },
      { kind: "between", startOffsetMs: 1150, durationMs: 250 },
      { kind: "trailing", startOffsetMs: 1400, durationMs: 100 },
    ]);
  });

  it("reports a window without frames as one whole-window silence", () => {
    expect(silencesOf([], 1000, 31_000, 1000)).toEqual([{ kind: "whole-window", startOffsetMs: 0, durationMs: 30_000 }]);
  });
});

describe("summarizeWindow", () => {
  it("tells an absence from sparse delivery", () => {
    const absent = summarizeWindow([], 0, 10_000, 0);
    expect(absent).toMatchObject({ frames: 0, absent: true, ratePerS: 0, leadingSilenceMs: 10_000, trailingSilenceMs: 10_000, longestSilenceMs: 10_000 });
    expect(absent.arrivalIntervalMs).toBeNull();

    const sparse = summarizeWindow(at(4000, 9000), 0, 10_000, 0);
    expect(sparse).toMatchObject({ frames: 2, absent: false, ratePerS: 0.2, leadingSilenceMs: 4000, trailingSilenceMs: 1000, longestSilenceMs: 5000 });
  });

  it("counts only arrivals in [start, end), with arrival and source intervals kept apart", () => {
    const arrivals = [
      { arrivalMs: 990, sourceMs: 0 },
      { arrivalMs: 1000, sourceMs: 10 },
      { arrivalMs: 1040, sourceMs: 43 },
      { arrivalMs: 1060, sourceMs: null },
      { arrivalMs: 1100, sourceMs: 110 },
    ];
    const summary = summarizeWindow(arrivals, 1000, 1100, 0);
    expect(summary.frames).toBe(3);
    expect(summary.arrivalIntervalMs).toMatchObject({ count: 2, max: 40 });
    // Only consecutive frames that both have a source time.
    expect(summary.sourceIntervalMs).toMatchObject({ count: 1, max: 33 });
  });

  it("keeps the five longest silences, longest first", () => {
    const summary = summarizeWindow(at(10, 30, 60, 100, 150, 210, 280), 0, 300, 0);
    expect(summary.longestSilences.map((s) => s.durationMs)).toEqual([70, 60, 50, 40, 30]);
  });
});

/** A trial with the phases of the plan; the condition phase lasts `conditionMs`. */
function trialWith(condition: TrialCondition, conditionMs: number, initial: "visible" | "hidden" = "visible") {
  const trial = new TrackDeliveryTrial({
    condition,
    startedAtMs: 0,
    trackPath: "available",
    initialVisibility: initial,
    requested: { width: 1280, height: 720, frameRate: 30 },
  });
  const t = { before: 5_000, condition: 20_000, after: 20_000 + conditionMs, end: 20_000 + conditionMs + 15_000 };
  trial.beginPhase("warm-up", 0, null);
  trial.beginPhase("before", t.before, null);
  trial.beginPhase("condition", t.condition, { discardedFrames: 0, totalFrames: 450 });
  return { trial, t };
}

describe("recovery", () => {
  it("measures from the condition's last change to visible when the page reported one", () => {
    const { trial, t } = trialWith("minimized", 40_000);
    trial.noteVisibility("hidden", 22_000);
    trial.noteVisibility("visible", 55_000);
    trial.addArrival("presentation", { arrivalMs: 55_400, sourceMs: null });
    trial.addArrival("track", { arrivalMs: 54_000, sourceMs: null });
    trial.addArrival("track", { arrivalMs: 55_030, sourceMs: null });
    trial.noteOperatorReturn(t.after);
    trial.beginPhase("after", t.after, null);
    trial.end(t.end, "completed", null);
    expect(recoveryOf(trial.record)).toEqual({ basis: "visibility", returnOffsetMs: 55_000, presentationMs: 400, trackMs: 30 });
  });

  it("falls back to the operator's return when the page stayed visible, and reports no frame as null", () => {
    const { trial, t } = trialWith("covered", 40_000);
    trial.addArrival("track", { arrivalMs: t.after + 10, sourceMs: null });
    trial.noteOperatorReturn(t.after);
    trial.beginPhase("after", t.after, null);
    trial.end(t.end, "completed", null);
    expect(recoveryOf(trial.record)).toEqual({ basis: "operator", returnOffsetMs: 60_000, presentationMs: null, trackMs: 10 });
  });

  it("has no basis for the visible condition", () => {
    const { trial, t } = trialWith("visible", 40_000);
    trial.beginPhase("after", t.after, null);
    trial.end(t.end, "completed", null);
    expect(recoveryOf(trial.record).basis).toBe("none");
  });
});

describe("hiddenSpansOf", () => {
  it("reports each hidden span with each path's frames, including one still open at the end", () => {
    const { trial, t } = trialWith("background-tab", 40_000, "hidden");
    trial.noteVisibility("visible", 1_000);
    trial.noteVisibility("hidden", 22_000);
    trial.addArrival("track", { arrivalMs: 30_000, sourceMs: null });
    trial.noteVisibility("visible", 58_000);
    trial.noteVisibility("hidden", 70_000);
    trial.end(t.end, "stopped", null);
    const spans = hiddenSpansOf(trial.record);
    expect(spans).toHaveLength(3);
    expect(spans[0]).toMatchObject({ startOffsetMs: 0, durationMs: 1_000, openAtEnd: false });
    expect(spans[1]).toMatchObject({
      startOffsetMs: 22_000,
      durationMs: 36_000,
      presentation: { frames: 0, longestSilenceMs: 36_000 },
      track: { frames: 1, longestSilenceMs: 28_000 },
    });
    expect(spans[2]).toMatchObject({ startOffsetMs: 70_000, openAtEnd: true });
  });
});

describe("trialReport", () => {
  it("reports the measured phases, without warm-up, with completeness and counters", () => {
    const { trial, t } = trialWith("minimized", 40_000);
    trial.noteOperatorReturn(t.after);
    trial.beginPhase("after", t.after, { discardedFrames: 3, totalFrames: 1650 });
    trial.end(t.end, "completed", { discardedFrames: 3, totalFrames: 2100 });
    const report = trialReport(trial.record, X1_TRIAL_PLAN);
    expect(report.phases.map((p) => [p.name, p.durationMs, p.complete])).toEqual([
      ["before", 15_000, true],
      ["condition", 40_000, true],
      ["after", 15_000, true],
    ]);
    expect(report.phases[0]!.trackCountersAtEnd).toEqual({ discardedFrames: 0, totalFrames: 450 });
    expect(report.phases[2]!.trackCountersAtEnd).toEqual({ discardedFrames: 3, totalFrames: 2100 });
    expect(report.trackProcessorBufferSize).toBe("default");
  });

  it("marks phases cut short by a stop as incomplete", () => {
    const { trial } = trialWith("covered", 40_000);
    trial.end(30_000, "stopped", null);
    const report = trialReport(trial.record, X1_TRIAL_PLAN);
    expect(report.endedBy).toBe("stopped");
    expect(report.phases.find((p) => p.name === "condition")).toMatchObject({ durationMs: 10_000, complete: false });
  });
});

describe("x1Report", () => {
  it("is self-contained and carries no device identifiers", () => {
    const { trial, t } = trialWith("visible", 40_000);
    trial.setNegotiated({ width: 1280, height: 720, frameRate: 30 });
    trial.beginPhase("after", t.after, null);
    trial.end(t.end, "completed", null);
    const report = x1Report([trial.record], X1_TRIAL_PLAN, { createdAt: "2026-12-18T00:00:00.000Z", userAgent: "UA", note: "rev abc" });
    expect(report).toMatchObject({ format: "motionlab.x1-track-delivery", version: 1, note: "rev abc", plan: X1_TRIAL_PLAN });
    expect(report.trials).toHaveLength(1);
    const text = JSON.stringify(report);
    expect(text).not.toMatch(/deviceId|groupId|label/);
  });
});
