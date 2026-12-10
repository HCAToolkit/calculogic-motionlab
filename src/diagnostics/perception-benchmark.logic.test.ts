import { describe, expect, it } from "vitest";
import type { FrameInfo } from "../capture/capturedFrame";
import {
  BenchmarkSession,
  LIVE_SESSION_PLAN,
  REPLAY_SESSION_PLAN,
  type FrameProcessingTimes,
  type RecorderCounts,
} from "./perception-benchmark.logic";
import { distribution, measuredDurationMs, perceptionBenchmarkReport, recorderWindow, type RunConfiguration } from "./perception-benchmark.results";

/** A frame arriving at `arrivalMs`, with a session timestamp equal to it. */
function frame(index: number, arrivalMs: number, missedSincePrevious = 0): FrameInfo {
  return {
    index,
    timestampMs: arrivalMs,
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
  responsibilities: ["motion-output", "preview"],
  provider: null,
};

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
    expect(record.samples.deliveryIntervalMs).toHaveLength(expected);
  });

  it("keeps missed frames apart from delivered ones and uses only gap-free intervals for cadence", () => {
    let clock = 0;
    const session = new BenchmarkSession({ warmUp: { kind: "duration", ms: 100 }, durationMs: 1000 }, () => clock);
    session.addFrame({ frame: frame(0, 0), processing: processing() });
    session.addFrame({ frame: frame(1, 200), processing: processing() });
    session.addFrame({ frame: frame(2, 264), processing: processing() });
    session.addFrame({ frame: frame(3, 392, 1), processing: processing() }); // one frame missed before it
    clock = 500;
    session.end("source-ended");

    const record = session.record;
    expect(record).toMatchObject({ delivered: 3, processed: 3, missed: 1, endedBy: "source-ended" });
    expect(record.samples.deliveryIntervalMs).toEqual([200, 64, 128]);
    expect(record.samples.cadenceIntervalMs).toEqual([200, 64]);
    expect(measuredDurationMs(record)).toBe(400); // 100 to 500: the source ended early

    const report = perceptionBenchmarkReport(record, { createdAt: "t", userAgent: "ua", label: "A", note: "", run: RUN });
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
    const session = new BenchmarkSession({ warmUp: { kind: "duration", ms: 100 }, durationMs: 1000 }, () => clock);
    session.addFrame({ frame: frame(0, 0) });
    session.addFrame({ frame: frame(1, 500) });
    clock = 4000;
    session.end("source-ended");
    expect(session.record.endedBy).toBe("duration");
    expect(measuredDurationMs(session.record)).toBe(900);
  });

  it("counts delivered frames without processing for the camera-delivery case", () => {
    const session = new BenchmarkSession({ warmUp: { kind: "duration", ms: 0 }, durationMs: null }, () => 100);
    session.addFrame({ frame: frame(0, 0) });
    session.addFrame({ frame: frame(1, 64) });
    session.end("cancelled");
    const report = perceptionBenchmarkReport(session.record, { createdAt: "t", userAgent: "ua", label: "A0", note: "", run: RUN });
    expect(report.frames).toMatchObject({ delivered: 2, processed: 0, processedShareOfAccounted: 0 });
    expect(report.timings.inferenceMs).toBeNull();
    expect(report.window.endedBy).toBe("cancelled");
  });

  it("records whether the page was hidden during the window", () => {
    const session = new BenchmarkSession({ warmUp: { kind: "duration", ms: 100 }, durationMs: null }, () => 0);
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
  it("counts accepted, skipped and pending frames between the window's edges", () => {
    const session = new BenchmarkSession({ warmUp: { kind: "frames", count: 1 }, durationMs: null }, () => 0);
    session.addFrame({ frame: frame(0, 0), processing: processing(), recorder: counts(10, 2, 3) });
    session.addFrame({ frame: frame(1, 64), processing: processing(), recorder: counts(11, 2, 4) });
    session.addFrame({ frame: frame(2, 128), processing: processing(), recorder: counts(11, 3, 4) }); // skipped
    session.addFrame({ frame: frame(3, 192), processing: processing(), recorder: counts(12, 3, 5) });
    session.end("source-ended");
    // Accepted in the window and not yet committed: pending, not skipped.
    expect(recorderWindow(session.record.recorderBefore, session.record.recorderAfter)).toEqual({
      coverage: "whole-window",
      clipName: "clip",
      submitted: 3,
      accepted: 2,
      skipped: 1,
      pendingAtWindowEnd: 5,
    });
  });

  it("does not describe the window when recording started, stopped or changed clips inside it", () => {
    expect(recorderWindow(null, counts(5))).toEqual({ coverage: "partial" });
    expect(recorderWindow(counts(5), null)).toEqual({ coverage: "partial" });
    expect(recorderWindow(counts(5, 0, 0, "a"), counts(9, 0, 0, "b"))).toEqual({ coverage: "partial" });
    expect(recorderWindow(undefined, counts(5))).toEqual({ coverage: "partial" });
    expect(recorderWindow(null, null)).toEqual({ coverage: "not-recording" });
    expect(recorderWindow(undefined, null)).toEqual({ coverage: "not-recording" });
  });

  it("keeps the clip's finalization apart from the window", () => {
    const session = new BenchmarkSession(LIVE_SESSION_PLAN, () => 0);
    session.noteRecordingFinished({ status: "complete", framesCommitted: 800, framesSkipped: 0, durationMs: 1200 });
    const report = perceptionBenchmarkReport(session.record, { createdAt: "t", userAgent: "ua", label: "B", note: "", run: RUN });
    expect(report.recordingFinalization).toEqual({ status: "complete", framesCommitted: 800, framesSkipped: 0, durationMs: 1200 });
    expect(report.window.measuredDurationMs).toBe(0);
    expect(report.frames.deliveredPerSecond).toBeNull();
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
