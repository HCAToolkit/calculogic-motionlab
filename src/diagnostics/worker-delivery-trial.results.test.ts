import { describe, expect, it } from "vitest";
import type { WorkerPathRecord } from "./worker-delivery-protocol.contracts";
import { X2_TRIAL_PLAN } from "./worker-delivery-run.logic";
import { WorkerDeliveryTrial, type WorkerTrialCondition } from "./worker-delivery-trial.logic";
import {
  clockChecksOf,
  heartbeatIn,
  pathTimeline,
  sinceHidingWindows,
  trialReport,
  X2_REPORT_FORMAT,
  x2Report,
} from "./worker-delivery-trial.results";

/** The worker's clock origin is 250 ms after the page's: worker time + 250 = page time. */
const PAGE_ORIGIN = 10_000;
const WORKER_ORIGIN = 10_250;
const toWorker = (pageMs: number) => pageMs - 250;

function workerRecord(pageArrivals: number[], pageHeartbeats: number[], counters: { atPageMs: number; total: number }[] = []): WorkerPathRecord {
  return {
    readStartedMs: toWorker(0),
    readEndedMs: null,
    end: "finished",
    error: null,
    arrivals: pageArrivals.map((ms, i) => ({ arrivalMs: toWorker(ms), sourceMs: i * 50 })),
    heartbeats: pageHeartbeats.map(toWorker),
    counters: counters.map((c) => ({ atMs: toWorker(c.atPageMs), discardedFrames: 0, totalFrames: c.total })),
  };
}

const t = { warmUp: 0, before: 5_000, condition: 35_000 };
/** The end of a visible trial whose condition lasts 60 s. */
const visibleEnd = t.condition + 60_000 + 30_000;

/** A trial with both paths; O2a unavailable, O2b with the given worker record. The condition lasts `conditionMs`. */
function trialWith(condition: WorkerTrialCondition, conditionMs: number, o2b: WorkerPathRecord | null) {
  const trial = new WorkerDeliveryTrial({
    condition,
    selection: "both",
    pageTimeOriginMs: PAGE_ORIGIN,
    startedAtMs: 0,
    initialVisibility: "visible",
    requested: { width: 1280, height: 720, frameRate: 30 },
  });
  const after = t.condition + conditionMs;
  const end = after + 30_000;
  trial.noteDetection("o2a", { workerReady: true, transferred: false, reason: "track-not-transferable" });
  trial.noteStatus("o2a", { atMs: 40, status: "unavailable", reason: "track-not-transferable" });
  trial.noteDetection("o2b", { workerReady: true, processorOnPage: true, transferred: true });
  trial.setWorkerTimeOrigin("o2b", WORKER_ORIGIN);
  trial.noteStatus("o2b", { atMs: 50, status: "reading" });
  trial.beginPhase("warm-up", t.warmUp, null);
  trial.beginPhase("before", t.before, { discardedFrames: 0, totalFrames: 100 });
  trial.beginPhase("condition", t.condition, { discardedFrames: 0, totalFrames: 700 });
  trial.beginPhase("after", after, { discardedFrames: 3, totalFrames: 900 });
  return {
    trial,
    after,
    end,
    finish: () => {
      trial.end(end, "completed", { discardedFrames: 3, totalFrames: 1500 });
      trial.setWorkerRecord("o2b", o2b);
      trial.noteStatus("o2b", { atMs: end + 20, status: "finished" });
      return trial.record;
    },
  };
}

describe("worker times on the page's clock", () => {
  it("converts with the two time origins and drops anything measured after the trial's end", () => {
    const end = visibleEnd;
    const { finish } = trialWith("visible", 60_000, workerRecord([6_000, end - 1, end, end + 500], [6_000, end + 1]));
    const record = finish();
    const timeline = pathTimeline(record, record.paths[1]!)!;
    expect(timeline.arrivals.map((a) => a.arrivalMs)).toEqual([6_000, end - 1]);
    expect(timeline.heartbeats).toEqual([6_000]);
  });

  it("has no timeline without a worker record or without the worker's origin", () => {
    const record = trialWith("visible", 60_000, null).finish();
    expect(pathTimeline(record, record.paths[1]!)).toBeNull();
    expect(pathTimeline(record, record.paths[0]!)).toBeNull();
  });

  it("clock checks: round trip, and the converted worker time's distance from its midpoint", () => {
    const { trial, finish } = trialWith("visible", 60_000, workerRecord([], []));
    trial.addClockCheck("o2b", { at: "start", sentMs: 100, receivedMs: 104, workerMs: toWorker(102.5) });
    trial.addClockCheck("o2b", { at: "end", sentMs: 900, receivedMs: null, workerMs: null });
    const record = finish();
    expect(clockChecksOf(record, record.paths[1]!)).toEqual([
      { at: "start", roundTripMs: 4, residualMs: 0.5 },
      { at: "end", roundTripMs: null, residualMs: null },
    ]);
  });
});

describe("heartbeat", () => {
  it("counts beats in [start, end) and reports the longest gap, edges included", () => {
    expect(heartbeatIn([1_000, 2_000, 62_000], 0, 70_000)).toEqual({ beats: 3, longestGapMs: 60_000 });
    expect(heartbeatIn([], 0, 5_000)).toEqual({ beats: 0, longestGapMs: 5_000 });
  });
});

describe("hidden spans by time since hiding", () => {
  it("cuts a 20-minute span at 1, 5 and 15 minutes", () => {
    const hide = 40_000;
    const span = { startMs: hide, endMs: hide + 20 * 60_000, openAtEnd: false };
    const frames = [hide + 30_000, hide + 120_000, hide + 600_000, hide + 1_000_000];
    const timeline = { arrivals: frames.map((arrivalMs) => ({ arrivalMs, sourceMs: null })), heartbeats: [hide + 59_999, hide + 60_000], counters: [] };
    const windows = sinceHidingWindows(timeline, span, 0);
    expect(windows.map((w) => [w.fromMs, w.toMs, w.cutBySpanEnd, w.summary.frames.frames])).toEqual([
      [0, 60_000, false, 1],
      [60_000, 300_000, false, 1],
      [300_000, 900_000, false, 1],
      [900_000, 1_200_000, true, 1],
    ]);
    // A beat at exactly 1 minute belongs to the second window.
    expect(windows.map((w) => w.summary.heartbeat.beats)).toEqual([1, 1, 0, 0]);
  });

  it("a span shorter than 5 minutes reaches only the windows it covers, the last cut by its end", () => {
    const span = { startMs: 0, endMs: 90_000, openAtEnd: true };
    const windows = sinceHidingWindows({ arrivals: [], heartbeats: [], counters: [] }, span, 0);
    expect(windows.map((w) => [w.fromMs, w.toMs, w.cutBySpanEnd])).toEqual([
      [0, 60_000, false],
      [60_000, 90_000, true],
    ]);
    expect(windows[1]!.summary.frames.absent).toBe(true);
  });
});

describe("trialReport", () => {
  it("reports each path apart: detection, statuses, phases, hidden spans, recovery and labelled counters", () => {
    const hiddenMs = 20 * 60_000;
    const hide = t.condition + 10_000;
    const back = hide + hiddenMs;
    const conditionMs = 10_000 + hiddenMs + 5_000;
    const after = t.condition + conditionMs;
    const frames = [6_000, hide + 1_000, back + 400, after + 1_000];
    const { trial, finish } = trialWith("minimized", conditionMs, workerRecord(frames, [hide + 500, back + 200]));
    trial.noteVisibility("hidden", hide);
    trial.noteLifecycle("freeze", hide + 900_000);
    trial.noteLifecycle("resume", hide + 1_000_000);
    trial.noteVisibility("visible", back);
    trial.noteOperatorReturn(after);
    const report = trialReport(finish());

    expect(report.endedBy).toBe("completed");
    expect(report.phases.map((p) => [p.name, p.complete])).toEqual([
      ["before", true],
      ["condition", true],
      ["after", true],
    ]);
    expect(report.lifecycleEvents).toEqual([
      { offsetMs: hide + 900_000, type: "freeze" },
      { offsetMs: hide + 1_000_000, type: "resume" },
    ]);
    expect(report.hiddenSpans).toEqual([{ startOffsetMs: hide, durationMs: hiddenMs, openAtEnd: false }]);
    expect(report.recovery).toEqual({ basis: "visibility", returnOffsetMs: back });

    const [o2a, o2b] = report.paths;
    expect(o2a).toMatchObject({ path: "o2a", unavailableReason: "track-not-transferable", finalStatus: "unavailable", measured: null, phases: [], counters: null });
    expect(o2b!.unavailableReason).toBeNull();
    expect(o2b!.finalStatus).toBe("finished");
    expect(o2b!.measured!.frames.frames).toBe(4);
    expect(o2b!.phases.map((p) => [p.name, p.frames.frames])).toEqual([
      ["before", 1],
      ["condition", 2],
      ["after", 1],
    ]);
    expect(o2b!.hiddenSpans[0]!.whole.frames.frames).toBe(1);
    expect(o2b!.hiddenSpans[0]!.sinceHiding.map((w) => w.summary.frames.frames)).toEqual([1, 0, 0, 0]);
    expect(o2b!.recovery).toEqual({ framesMs: 400, heartbeatMs: 200 });
    expect(o2b!.counters).toEqual({
      readIn: "page",
      atPhaseEnds: [
        { phase: "warm-up", discardedFrames: 0, totalFrames: 100 },
        { phase: "before", discardedFrames: 0, totalFrames: 700 },
        { phase: "condition", discardedFrames: 3, totalFrames: 900 },
        { phase: "after", discardedFrames: 3, totalFrames: 1500 },
      ],
    });
  });

  it("labels O2a's counters as read in the worker: the last heartbeat reading at or before each phase's end", () => {
    const trial = new WorkerDeliveryTrial({
      condition: "visible",
      selection: "o2a-only",
      pageTimeOriginMs: PAGE_ORIGIN,
      startedAtMs: 0,
      initialVisibility: "visible",
      requested: { width: 1280, height: 720, frameRate: 30 },
    });
    trial.setWorkerTimeOrigin("o2a", WORKER_ORIGIN);
    trial.beginPhase("warm-up", 0, null);
    trial.beginPhase("before", 5_000, null);
    trial.end(35_000, "stopped", null);
    trial.setWorkerRecord("o2a", workerRecord([], [], [{ atPageMs: 4_000, total: 80 }, { atPageMs: 34_000, total: 680 }, { atPageMs: 35_500, total: 700 }]));
    const [o2a] = trialReport(trial.record).paths;
    expect(o2a!.counters).toEqual({
      readIn: "worker",
      atPhaseEnds: [
        { phase: "warm-up", discardedFrames: 0, totalFrames: 80 },
        { phase: "before", discardedFrames: 0, totalFrames: 680 },
      ],
    });
    expect(trialReport(trial.record).phases).toEqual([{ name: "before", startOffsetMs: 5_000, durationMs: 30_000, complete: false }]);
  });

  it("reports a missing record as such, with no worker-side measurements", () => {
    const [, o2b] = trialReport(trialWith("visible", 60_000, null).finish()).paths;
    expect(o2b).toMatchObject({ recordUnavailable: true, measured: null, phases: [], hiddenSpans: [], recovery: { framesMs: null, heartbeatMs: null } });
  });
});

describe("x2Report", () => {
  it("is one self-contained document: format, serving, plan and trials, with no time origins or device identifiers", () => {
    const { finish } = trialWith("visible", 60_000, workerRecord([6_000, visibleEnd - 1], [6_000]));
    const record = finish();
    const report = x2Report([record], X2_TRIAL_PLAN, {
      createdAt: "2026-12-20T00:00:00.000Z",
      userAgent: "test",
      note: "n",
      serving: "static-build",
      heartbeatMs: 1000,
    });
    expect(report).toMatchObject({ format: X2_REPORT_FORMAT, version: 1, serving: "static-build", hiddenWindowBoundsMs: [60_000, 300_000, 900_000] });
    expect(report.trials).toHaveLength(1);
    const text = JSON.stringify(report);
    expect(text).not.toContain("TimeOrigin");
    expect(text).not.toContain(String(WORKER_ORIGIN));
  });
});
