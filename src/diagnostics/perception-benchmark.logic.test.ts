import { describe, expect, it } from "vitest";
import type { FrameInfo } from "../capture/capturedFrame";
import { ManualSessionTimer } from "../testSupport/fakes";
import {
  BenchmarkSession,
  LIVE_SESSION_PLAN,
  REPLAY_SESSION_PLAN,
  SessionDeadline,
  type FrameProcessingTimes,
  type RecorderCounts,
  type SessionPlan,
} from "./perception-benchmark.logic";
import {
  distribution,
  measuredDurationMs,
  perceptionBenchmarkReport,
  recorderWindow,
  type ReportContext,
  type RunConfiguration,
} from "./perception-benchmark.results";

/** A frame arriving at `arrivalMs`, with a source timestamp equal to it unless given. */
function frame(index: number, arrivalMs: number, missedSincePrevious = 0, timestampMs = arrivalMs): FrameInfo {
  return {
    index,
    timestampMs,
    timing: { basis: "callback-arrival", arrivalMs },
    width: 640,
    height: 360,
    missedSincePrevious,
  };
}

const processing = (inferenceMs = 40): FrameProcessingTimes => ({
  inferenceMs,
  perceptionMs: inferenceMs + 2,
  measurementMs: 1,
  responsibilitiesMs: { preview: 3, "motion-output": 1 },
  handlingMs: inferenceMs + 7,
});

const counts = (framesCaptured: number, framesSkipped = 0, pendingWrites = 0, clipName = "clip"): RecorderCounts => ({
  clipName,
  framesCaptured,
  framesSkipped,
  pendingWrites,
});

const RUN: RunConfiguration = {
  source: "camera",
  sourceConditions: null,
  delegate: "GPU",
  faceBlendshapes: true,
  recording: false,
  vmcOutput: "off",
  viewer: { privacyMode: "landmarks-only", faceMesh: true },
  responsibilities: ["motion-output", "preview"],
  provider: null,
};

const context = (label: string): ReportContext => ({ createdAt: "t", userAgent: "ua", annotation: { label, note: "" }, run: RUN });
const plan = (warmUp: SessionPlan["warmUp"], durationMs: number | null, source: SessionPlan["source"] = "camera"): SessionPlan => ({
  source,
  warmUp,
  durationMs,
});

describe("BenchmarkSession, live plan", () => {
  it("excludes the first 5 s, measures to 60 s from the first frame, and counts only frames in the window", () => {
    let clock = 0;
    const session = new BenchmarkSession(LIVE_SESSION_PLAN, () => clock);
    expect(session.phase).toBe("waiting");

    // One frame every 64 ms from t = 1000, the first frame starting the session.
    let index = 0;
    for (let t = 1000; t < 1000 + 61_000; t += 64) {
      clock = t;
      session.addFrame({ frame: frame(index++, t), processing: processing() });
      if (t < 6000) expect(session.phase).toBe("warm-up");
    }
    expect(session.phase).toBe("complete");

    const record = session.record;
    expect(record.endedBy).toBe("duration");
    expect(record.windowStartMs).toBe(6000);
    expect(record.windowEndMs).toBe(61_000);
    expect(measuredDurationMs(record)).toBe(55_000);
    // Frames arriving in [6000, 61000): every 64 ms from 6056.
    const expected = Math.ceil((61_000 - 6056) / 64);
    expect(record.delivered).toBe(expected);
    expect(record.processed).toBe(expected);
    expect(record.warmUpFrames).toBe(Math.ceil((6000 - 1000) / 64));
    // Counts and samples come from the same frames.
    expect(record.samples.inferenceMs).toHaveLength(expected);
    expect(record.samples.responsibilitiesMs["preview"]).toHaveLength(expected);
    expect(record.samples.sourceIntervalMs).toHaveLength(expected);
    expect(record.samples.arrivalIntervalMs).toHaveLength(expected);
  });

  it("keeps missed frames apart from delivered ones and uses only gap-free intervals for cadence", () => {
    let clock = 0;
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 100 }, 1000), () => clock);
    session.addFrame({ frame: frame(0, 0), processing: processing() });
    session.addFrame({ frame: frame(1, 200), processing: processing() });
    session.addFrame({ frame: frame(2, 264), processing: processing() });
    session.addFrame({ frame: frame(3, 392, 1), processing: processing() }); // one frame missed before it
    clock = 500;
    session.end("source-ended");

    const record = session.record;
    expect(record).toMatchObject({ delivered: 3, processed: 3, missed: 1, endedBy: "source-ended" });
    expect(record.samples.sourceIntervalMs).toEqual([200, 64, 128]);
    expect(record.samples.cadenceIntervalMs).toEqual([200, 64]);
    expect(measuredDurationMs(record)).toBe(400); // 100 to 500: the source ended early

    const report = perceptionBenchmarkReport(record, context("A"));
    expect(report.frames).toMatchObject({
      delivered: 3,
      processed: 3,
      missed: 1,
      accountedSource: 4,
      deliveredPerSecond: 7.5,
      processedPerSecond: 7.5,
      accountedSourcePerSecond: 10,
      processedShareOfAccounted: 0.75,
      sizes: { "640x360": 3 },
    });
  });

  it("never measures past the planned end, even if the source stops late", () => {
    let clock = 0;
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 100 }, 1000), () => clock);
    session.addFrame({ frame: frame(0, 0) });
    session.addFrame({ frame: frame(1, 500) });
    clock = 4000;
    session.end("source-ended");
    expect(session.record.endedBy).toBe("duration");
    expect(measuredDurationMs(session.record)).toBe(900);
  });

  it("counts delivered frames without processing for the camera-delivery case", () => {
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 0 }, null), () => 100);
    session.addFrame({ frame: frame(0, 0) });
    session.addFrame({ frame: frame(1, 64) });
    session.end("cancelled");
    const report = perceptionBenchmarkReport(session.record, context("A0"));
    expect(report.frames).toMatchObject({ delivered: 2, processed: 0, processedShareOfAccounted: 0 });
    expect(report.timings.inferenceMs).toBeNull();
    expect(report.window).toMatchObject({ endedBy: "cancelled", outcome: "cancelled" });
  });

  it("records whether the page was hidden during the window", () => {
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 100 }, null), () => 0);
    session.noteVisibility(false);
    session.addFrame({ frame: frame(0, 0) });
    session.noteVisibility(true); // hidden during warm-up only
    session.noteVisibility(false);
    session.addFrame({ frame: frame(1, 200) });
    expect(session.record).toMatchObject({ pageHiddenDuringWindow: false, visibilityChanges: 2 });
    session.noteVisibility(true);
    expect(session.record.pageHiddenDuringWindow).toBe(true);
  });
});

describe("BenchmarkSession, replay plan", () => {
  it("excludes the same first frames whatever the timing, so replay cases measure identical frames", () => {
    const run = (intervalMs: number) => {
      let clock = 0;
      const session = new BenchmarkSession(REPLAY_SESSION_PLAN, () => clock);
      for (let i = 0; i < 100; i++) {
        clock = i * intervalMs;
        session.addFrame({ frame: frame(i, clock), processing: processing() });
      }
      clock += intervalMs;
      session.end("source-ended");
      return session.record;
    };
    const fast = run(20);
    const slow = run(90);
    for (const record of [fast, slow]) {
      expect(record.firstFrameIndex).toBe(0);
      expect(record.warmUpFrames).toBe(30);
      expect(record.delivered).toBe(70);
      expect(record.endedBy).toBe("source-ended");
    }
    expect(measuredDurationMs(fast)).toBe(70 * 20);
    expect(measuredDurationMs(slow)).toBe(70 * 90);
  });
});

describe("recorder accounting", () => {
  /** A session with one warm-up frame, then window frames given as recorder counts (null: not recording). */
  function recorded(warmUp: RecorderCounts | null, window: (RecorderCounts | null)[], submitted = true) {
    const session = new BenchmarkSession(plan({ kind: "frames", count: 1 }, null), () => 0);
    session.addFrame({ frame: frame(0, 0), processing: processing(), recorder: warmUp, submittedToRecorder: warmUp !== null });
    window.forEach((counts, i) =>
      session.addFrame({ frame: frame(i + 1, (i + 1) * 64), processing: processing(), recorder: counts, submittedToRecorder: counts !== null && submitted }),
    );
    session.end("source-ended");
    return session;
  }

  it("counts submissions, admissions and skips over the window, and labels pending work as recorder-wide", () => {
    const session = recorded(counts(10, 2, 3), [counts(11, 2, 4), counts(11, 3, 4), counts(12, 3, 5)]);
    expect(recorderWindow(session.record)).toEqual({
      coverage: "whole-window",
      clipName: "clip",
      submitted: 3,
      accepted: 2,
      skipped: 1,
      reconciled: true,
      recorderPendingAfterWindow: 5,
    });
  });

  it("flags counts that don't reconcile with the measured submissions", () => {
    // Three frames were submitted, but the recorder's counters moved by two.
    const session = recorded(counts(10), [counts(11), counts(11), counts(12)]);
    expect(recorderWindow(session.record)).toMatchObject({ submitted: 3, accepted: 2, skipped: 0, reconciled: false });
  });

  it("does not describe the window when recording started, stopped, changed clips or missed a submission inside it", () => {
    expect(recorderWindow(recorded(null, [counts(1), counts(2)]).record)).toEqual({ coverage: "partial" });
    expect(recorderWindow(recorded(counts(5), [counts(6), null]).record)).toEqual({ coverage: "partial" });
    expect(recorderWindow(recorded(counts(5, 0, 0, "a"), [counts(6, 0, 0, "a"), counts(1, 0, 0, "b")]).record)).toEqual({ coverage: "partial" });
    expect(recorderWindow(recorded(counts(5), [counts(6), counts(7)], false).record)).toEqual({ coverage: "partial" });
    expect(recorderWindow(recorded(null, [null, null]).record)).toEqual({ coverage: "not-recording" });
  });

  const finished = (clipName = "clip") =>
    ({
      state: "finished",
      clipName,
      status: "complete",
      framesCommitted: 800,
      framesSkipped: 0,
      framesAbandoned: 0,
      durationMs: 1200,
    }) as const;

  it("keeps the clip's finalization apart from the window, and only for clips recorded in the session", () => {
    const session = recorded(counts(10), [counts(11), counts(12)]);
    session.settleFinalizations(() => true);
    expect(perceptionBenchmarkReport(session.record, context("B"))).toMatchObject({
      status: "preliminary",
      recordingFinalizations: [{ state: "pending", clipName: "clip" }],
    });

    // Another clip never stands in for the window's clip.
    session.noteRecordingFinalization({ state: "failed", clipName: "later-clip", error: "x", durationMs: 1 });
    expect(session.record.finalizations).toEqual([{ state: "pending", clipName: "clip" }]);

    session.noteRecordingFinalization(finished());
    const report = perceptionBenchmarkReport(session.record, context("B"));
    expect(report.status).toBe("final");
    expect(report.recordingFinalizations).toEqual([finished()]);
  });

  it("keeps a failed finalization distinct from a pending one", () => {
    const session = recorded(counts(10), [counts(11)]);
    session.noteRecordingFinalization({ state: "failed", clipName: "clip", error: "disk full", durationMs: 30 });
    const report = perceptionBenchmarkReport(session.record, context("B"));
    expect(report.status).toBe("final");
    expect(report.recordingFinalizations).toEqual([expect.objectContaining({ state: "failed", error: "disk full" })]);
  });

  it("keeps a result that arrives before the session completes", () => {
    const session = new BenchmarkSession(plan({ kind: "frames", count: 1 }, null), () => 0);
    session.addFrame({ frame: frame(0, 0), processing: processing(), recorder: counts(10), submittedToRecorder: true });
    session.addFrame({ frame: frame(1, 64), processing: processing(), recorder: counts(11), submittedToRecorder: true });
    // The recording is stopped and finished mid-window; the window goes on without it.
    session.noteRecordingFinalization(finished());
    session.addFrame({ frame: frame(2, 128), processing: processing(), recorder: null });
    expect(perceptionBenchmarkReport(session.record, context("B")).status).toBe("preliminary");
    session.end("source-ended");
    session.settleFinalizations(() => false);
    const report = perceptionBenchmarkReport(session.record, context("B"));
    expect(report.status).toBe("final");
    expect(report.recordingFinalizations).toEqual([finished()]);
    // A late "pending" never replaces a result.
    session.noteRecordingFinalization({ state: "pending", clipName: "clip" });
    expect(session.record.finalizations).toEqual([finished()]);
  });

  it("reports a window clip with no attributable result as unavailable, never as finished", () => {
    const session = recorded(counts(10), [counts(11)]);
    session.settleFinalizations(() => false);
    const report = perceptionBenchmarkReport(session.record, context("B"));
    expect(report.status).toBe("final");
    expect(report.recordingFinalizations).toEqual([{ state: "unavailable", clipName: "clip" }]);
  });

  it("lists every clip recorded during the window", () => {
    const session = recorded(counts(5, 0, 0, "a"), [counts(6, 0, 0, "a"), counts(1, 0, 0, "b")]);
    session.noteRecordingFinalization(finished("a"));
    session.settleFinalizations((clip) => clip === "b");
    expect(session.record.finalizations).toEqual([finished("a"), { state: "pending", clipName: "b" }]);
  });
});

describe("timing semantics", () => {
  it("keeps the source timeline apart from actual arrival, so a faster replay shows in arrival intervals", () => {
    const session = new BenchmarkSession(plan({ kind: "frames", count: 0 }, null, "replay"), () => 0);
    // Recorded 64 ms apart, delivered 20 ms apart (replay as fast as possible).
    for (let i = 0; i < 4; i++) session.addFrame({ frame: frame(i, i * 20, 0, i * 64), processing: processing() });
    session.noteExpectedSourceFrames(4);
    session.end("source-ended");
    const report = perceptionBenchmarkReport(session.record, context("D"));
    expect(report.timings.sourceIntervalMs).toMatchObject({ p50: 64, count: 3 });
    expect(report.timings.arrivalIntervalMs).toMatchObject({ p50: 20, count: 3 });
    expect(report.window.outcome).toBe("completed");
  });
});

describe("session outcome and configuration", () => {
  it("distinguishes a completed live session from one whose source stopped early, failed or didn't match", () => {
    const outcome = (end: (session: BenchmarkSession) => void, durationMs: number | null = 1000) => {
      let clock = 0;
      const session = new BenchmarkSession(plan({ kind: "duration", ms: 0 }, durationMs), () => clock);
      session.addFrame({ frame: frame(0, 0) });
      clock = 500;
      end(session);
      return perceptionBenchmarkReport(session.record, context("A")).window.outcome;
    };
    expect(outcome((s) => s.end("source-ended"))).toBe("ended-early");
    expect(outcome((s) => s.end("source-failed"))).toBe("source-failed");
    expect(outcome((s) => s.end("source-mismatch"))).toBe("source-mismatch");
    expect(outcome((s) => s.end("cancelled"))).toBe("cancelled");
    expect(outcome(() => {})).toBe("in-progress");
  });

  describe("replay exhaustion", () => {
    /** A replay session over `delivered` frames of a clip of `frameCount`, with a 2-frame warm-up. */
    const replay = (delivered: number, frameCount: number | null, firstIndex = 0, end: "source-ended" | "source-failed" = "source-ended") => {
      const session = new BenchmarkSession(plan({ kind: "frames", count: 2 }, null, "replay"), () => 0);
      for (let i = 0; i < delivered; i++) {
        session.addFrame({ frame: frame(firstIndex + i, i * 64), processing: processing() });
        if (i === 0 && frameCount !== null) session.noteExpectedSourceFrames(frameCount);
      }
      session.end(end);
      return perceptionBenchmarkReport(session.record, context("D")).window;
    };

    it("completes only when every frame of the clip was seen, from its first", () => {
      expect(replay(10, 10)).toMatchObject({ outcome: "completed", sourceFramesSeen: 10, expectedSourceFrames: 10 });
    });

    it("reports a replay stopped before its last frame as ended early", () => {
      expect(replay(6, 10).outcome).toBe("ended-early");
    });

    it("does not call a replay complete when its length is unknown or it didn't start at the first frame", () => {
      expect(replay(10, null).outcome).toBe("ended-early");
      expect(replay(10, 10, 3).outcome).toBe("ended-early");
    });

    it("reports no frame after warm-up as an insufficient measurement, even for a whole clip", () => {
      expect(replay(2, 2).outcome).toBe("insufficient-measurement");
      expect(replay(0, null).outcome).toBe("insufficient-measurement");
    });

    it("keeps a failed replay as source-failed", () => {
      expect(replay(6, 10, 0, "source-failed").outcome).toBe("source-failed");
    });
  });

  it("reports a live session that reached its duration with no frame after warm-up as an insufficient measurement", () => {
    let clock = 0;
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 5_000 }, 10_000), () => clock);
    session.addFrame({ frame: frame(0, 0) });
    clock = 10_000;
    expect(session.expire()).toBe(true);
    expect(perceptionBenchmarkReport(session.record, context("A")).window.outcome).toBe("insufficient-measurement");
  });

  it("records configuration changes after the first frame, with the phase they happened in", () => {
    let clock = 0;
    const session = new BenchmarkSession(plan({ kind: "duration", ms: 100 }, 1000), () => clock);
    session.noteConfigurationChange("recording"); // before the first frame: the configuration is read at it
    session.addFrame({ frame: frame(0, 0) });
    session.noteConfigurationChange("viewerPrivacyMode");
    session.addFrame({ frame: frame(1, 200) });
    session.noteConfigurationChange("delegate");
    clock = 300;
    session.end("cancelled");
    session.noteConfigurationChange("vmcOutput");
    const report = perceptionBenchmarkReport(session.record, context("A"));
    expect(report.configurationChanges).toEqual([
      { setting: "viewerPrivacyMode", phase: "warm-up" },
      { setting: "delegate", phase: "measuring" },
    ]);
    expect(report.annotation).toEqual({ label: "A", note: "" });
  });
});

describe("SessionDeadline", () => {
  function manualTimer() {
    const timer = new ManualSessionTimer();
    return { timer, advance: (to: number) => timer.advance(to), pending: () => timer.pending };
  }

  it("completes a live session at its planned end when the source stalls", () => {
    const { timer, advance } = manualTimer();
    const session = new BenchmarkSession(LIVE_SESSION_PLAN, timer.now);
    let expired = 0;
    const deadline = new SessionDeadline(session, timer, () => expired++);
    // Frames from t = 1000 to 10 s, then nothing.
    for (let t = 1000; t <= 10_000; t += 64) {
      advance(t);
      session.addFrame({ frame: frame(t, t), processing: processing() });
      deadline.update();
    }
    advance(60_999);
    expect(session.phase).toBe("measuring");
    advance(61_000);
    expect(session.phase).toBe("complete");
    expect(expired).toBe(1);
    expect(session.record).toMatchObject({ endedBy: "duration", windowStartMs: 6000, windowEndMs: 61_000 });
    // Samples cover only the frames that arrived.
    expect(session.record.delivered).toBe(Math.floor((10_000 - 6056) / 64) + 1);
  });

  it("does nothing once cancelled, and nothing for a plan without a duration", () => {
    const { timer, advance, pending } = manualTimer();
    const live = new BenchmarkSession(LIVE_SESSION_PLAN, timer.now);
    const deadline = new SessionDeadline(live, timer, () => {
      throw new Error("must not fire");
    });
    live.addFrame({ frame: frame(0, 0) });
    deadline.update();
    expect(pending()).toBe(1);
    deadline.cancel();
    advance(100_000);
    expect(live.phase).toBe("warm-up");

    const replay = new BenchmarkSession(REPLAY_SESSION_PLAN, timer.now);
    const none = new SessionDeadline(replay, timer, () => {});
    replay.addFrame({ frame: frame(0, 0) });
    none.update();
    expect(pending()).toBe(0);
  });
});

describe("distribution", () => {
  it("summarizes with nearest-rank percentiles", () => {
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(distribution(samples)).toEqual({ count: 100, min: 1, p50: 50, p95: 95, max: 100, mean: 50.5 });
    expect(distribution([])).toBeNull();
    expect(distribution([7])).toEqual({ count: 1, min: 7, p50: 7, p95: 7, max: 7, mean: 7 });
  });
});
