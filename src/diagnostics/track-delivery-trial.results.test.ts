import { describe, expect, it } from "vitest";
import { X1_TRIAL_PLAN } from "./track-delivery-run.logic";
import { TrackDeliveryTrial, type TrialCondition } from "./track-delivery-trial.logic";
import { hiddenSpansOf, measuredSpanOf, presentationTimelineOf, recoveryOf, silencesOf, summarizeWindow, trialReport, x1Report } from "./track-delivery-trial.results";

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
    expect(summary).toMatchObject({ framesWithSourceTime: 2, framesWithoutSourceTime: 1 });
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
    paths: "both",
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

  it("carries the termination evidence into the report", () => {
    const { trial } = trialWith("covered", 40_000);
    const termination = { observedBy: "ended-event", track: "presentation-clone", path: null, acquiredTrackState: "live" } as const;
    trial.end(30_000, "path-ended", null, undefined, termination);
    const report = trialReport(trial.record, X1_TRIAL_PLAN);
    expect(report).toMatchObject({ endedBy: "path-ended", termination });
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

describe("continuous measured span (X1-R4)", () => {
  it("keeps a gap that crosses the condition-to-after boundary as one silence, with both phases", () => {
    const { trial, t } = trialWith("minimized", 40_000);
    // Delivery stops 10 s before the return and resumes 5 s into the after phase.
    for (let at = t.before; at <= t.after - 10_000; at += 1_000) trial.addArrival("presentation", { arrivalMs: at, sourceMs: null });
    trial.addArrival("presentation", { arrivalMs: t.after + 5_000, sourceMs: null });
    trial.noteOperatorReturn(t.after);
    trial.beginPhase("after", t.after, null);
    trial.end(t.end, "completed", null);

    const report = trialReport(trial.record, X1_TRIAL_PLAN);
    // The phases see two pieces of it.
    expect(report.phases.find((p) => p.name === "condition")!.presentation.trailingSilenceMs).toBe(10_000);
    expect(report.phases.find((p) => p.name === "after")!.presentation.leadingSilenceMs).toBe(5_000);
    // The continuous span sees one 15 s gap, across both phases.
    const measured = measuredSpanOf(trial.record)!;
    expect(measured).toMatchObject({ startOffsetMs: t.before, durationMs: t.end - t.before });
    expect(measured.presentation.longestSilences[0]).toEqual({
      kind: "between",
      startOffsetMs: t.after - 10_000,
      durationMs: 15_000,
      phases: ["condition", "after"],
    });
    expect(report.measured).toEqual(measured);
  });

  it("excludes warm-up, and is absent before the before phase starts", () => {
    const { trial } = trialWith("visible", 40_000);
    trial.addArrival("track", { arrivalMs: 1_000, sourceMs: null });
    trial.end(30_000, "stopped", null);
    expect(measuredSpanOf(trial.record)!.track!.frames).toBe(0);

    const early = new TrackDeliveryTrial({
      condition: "visible",
      startedAtMs: 0,
      paths: "both",
      trackPath: "available",
      initialVisibility: "visible",
      requested: { width: 1280, height: 720, frameRate: 30 },
    });
    early.beginPhase("warm-up", 0, null);
    early.end(2_000, "stopped", null);
    expect(measuredSpanOf(early.record)).toBeNull();
  });
});

describe("presentation timeline provenance (X1-R3)", () => {
  it("reports capture-only, arrival-fallback-only, mixed or no frames over the measured span", () => {
    const { trial, t } = trialWith("visible", 40_000);
    const frame = (at: number, basis: "source-capture" | "callback-arrival") =>
      trial.addArrival("presentation", { arrivalMs: at, sourceMs: basis === "source-capture" ? at - 5 : null, timelineBasis: basis });
    frame(t.before + 10, "source-capture");
    frame(t.before + 60, "source-capture");
    const record = () => trial.record;
    expect(presentationTimelineOf(record(), t.before, t.end)).toEqual({ captureBasisFrames: 2, arrivalFallbackFrames: 0, provenance: "capture-only" });
    frame(t.before + 110, "callback-arrival");
    expect(presentationTimelineOf(record(), t.before, t.end).provenance).toBe("mixed");
    expect(presentationTimelineOf(record(), t.before + 100, t.end).provenance).toBe("arrival-fallback-only");
    expect(presentationTimelineOf(record(), t.end, t.end + 1).provenance).toBe("no-frames");
    // Source intervals use only consecutive frames that both have a capture time: one interval, never the fallback.
    expect(summarizeWindow(record().arrivals.presentation, t.before, t.end, 0).sourceIntervalMs).toMatchObject({ count: 1, max: 50 });
  });
});
