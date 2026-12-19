import { describe, expect, it } from "vitest";
import type { MonitorConnectionRecord, MonitorRecords, TimerCondition } from "./background-timer-protocol.contracts";
import { X5_TRIAL_PLAN } from "./background-timer-run.logic";
import { BackgroundTimerTrial, type Tick } from "./background-timer-trial.logic";
import {
  connectionOf,
  hiddenSpansOf,
  INTENSIVE_THROTTLING_AFTER_MS,
  measuredSpanOf,
  monitorOf,
  recoveryOf,
  summarizeTicks,
  trialReport,
  x5Report,
} from "./background-timer-trial.results";

const MIN = 60_000;
const ticks = (...times: number[]): Tick[] => times.map((atMs, i) => ({ seq: i + 1, atMs }));

/**
 * A completed trial: before [5 s, 35 s), condition [35 s, conditionEnd), after for 30 s.
 * Ticks every 250 ms while visible; while hidden, at the given times.
 */
function trial(
  condition: TimerCondition,
  hidden: { from: number; to: number; ticksAt: number[] },
  conditionEnd = hidden.to + 2_000,
  beforeEnd: (t: BackgroundTimerTrial) => void = () => undefined,
  /** Messages condition: ticks from this offset on weren't sent (the connection had closed). */
  notSentFrom = Infinity,
) {
  const t = new BackgroundTimerTrial(`x5-test-${condition}`, condition, 0, "visible");
  if (condition !== "no-socket") {
    t.beginPhase("connecting", 0);
    t.noteOpened(100);
  }
  t.beginPhase("warm-up", 100);
  t.beginPhase("before", 5_000);
  t.beginPhase("condition", 35_000);
  const end = conditionEnd + 30_000;
  const times: number[] = [];
  for (let at = 5_000; at < hidden.from; at += 250) times.push(at);
  times.push(...hidden.ticksAt);
  for (let at = hidden.to + 250; at < end; at += 250) times.push(at);
  times.forEach((atMs, i) => t.addTick(condition === "socket-messages" ? { seq: i + 1, atMs, sent: atMs < notSentFrom } : { seq: i + 1, atMs }));
  t.noteVisibility("hidden", hidden.from);
  t.noteVisibility("visible", hidden.to);
  t.noteOperatorReturn(conditionEnd);
  t.beginPhase("after", conditionEnd);
  beforeEnd(t);
  t.end(end, "completed");
  return t;
}

/** The monitor's records holding one connection for the given trial. */
function monitorRecords(trialId: string, connection: Partial<MonitorConnectionRecord> = {}): MonitorRecords {
  return {
    format: "motionlab.x5-monitor-records",
    version: 1,
    clock: "monitor-process",
    connections: [
      { connection: 2, trialId, condition: "socket-messages", openedAtMs: 1_000_000, closedAfterMs: null, closeCode: null, readAfterMs: 900_000, ticks: [], unreadableMessages: 0, ...connection },
    ],
  };
}

describe("summarizeTicks", () => {
  it("tells an absence from sparse ticking", () => {
    expect(summarizeTicks([], 0, 10_000, 0)).toMatchObject({ ticks: 0, absent: true, intervalMs: null, longestSilenceMs: 10_000 });
    expect(summarizeTicks(ticks(4_000, 9_000), 0, 10_000, 0)).toMatchObject({ ticks: 2, absent: false, ratePerS: 0.2, ratePerMinute: 12, longestSilenceMs: 5_000 });
  });

  it("keeps the rate precise enough for one tick a minute", () => {
    // Three ticks in three minutes: intensive throttling's regime.
    const slow = summarizeTicks(ticks(30_000, 90_000, 150_000), 0, 180_000, 0);
    expect(slow.ratePerS).toBe(0.017);
    expect(slow.ratePerMinute).toBe(1);
    expect(summarizeTicks([], 0, 0, 0).ratePerS).toBeNull();
  });
});

describe("hidden spans", () => {
  it("are split where MDN places intensive throttling, so the two regimes are reported apart", () => {
    // Hidden for 8 minutes: one tick a second for 5 minutes, then one a minute.
    const from = 40_000;
    const to = from + 8 * MIN;
    const perSecond = Array.from({ length: 300 }, (_, i) => from + 1_000 * (i + 1) - 1);
    const perMinute = [from + 6 * MIN, from + 7 * MIN, from + 8 * MIN - 1];
    const record = trial("no-socket", { from, to, ticksAt: [...perSecond, ...perMinute] }).record;
    const [span] = hiddenSpansOf(record);
    expect(span).toMatchObject({ startOffsetMs: from, durationMs: 8 * MIN, openAtEnd: false });
    expect(span!.firstFiveMinutes.durationMs).toBe(INTENSIVE_THROTTLING_AFTER_MS);
    expect(span!.firstFiveMinutes.ticks.intervalMs).toMatchObject({ p50: 1_000, max: 1_000 });
    expect(span!.afterFiveMinutes?.durationMs).toBe(3 * MIN);
    expect(span!.afterFiveMinutes?.ticks.ticks).toBe(3);
    // The first gap of the later window is from its start (a leading silence) to the tick at 6 minutes.
    expect(span!.afterFiveMinutes?.ticks.longestSilenceMs).toBe(MIN);
    expect(span!.firstFiveMinutes.monitor).toBeNull();
  });

  it("have no later window when the page was hidden for 5 minutes or less", () => {
    const record = trial("no-socket", { from: 40_000, to: 40_000 + 4 * MIN, ticksAt: [] }).record;
    const [span] = hiddenSpansOf(record);
    expect(span!.afterFiveMinutes).toBeNull();
    expect(span!.firstFiveMinutes.ticks.absent).toBe(true);
  });
});

describe("continuous measured span and recovery", () => {
  it("keeps a gap that crosses the condition's end as one silence, with both phases", () => {
    // Hidden from 40 s to 100 s, no tick while hidden; the operator returns at 102 s.
    const record = trial("no-socket", { from: 40_000, to: 100_000, ticksAt: [] }).record;
    const measured = measuredSpanOf(record)!;
    expect(measured.startOffsetMs).toBe(5_000);
    expect(measured.ticks.longestSilences[0]).toMatchObject({ kind: "between", durationMs: 60_500, phases: ["condition"] });

    const crossing = trial("no-socket", { from: 40_000, to: 100_000, ticksAt: [] }, 99_000).record;
    expect(measuredSpanOf(crossing)!.ticks.longestSilences[0]).toMatchObject({ durationMs: 60_500, phases: ["condition", "after"] });
  });

  it("measures recovery from visibility returning to the next tick", () => {
    const record = trial("no-socket", { from: 40_000, to: 100_000, ticksAt: [] }).record;
    expect(recoveryOf(record)).toEqual({ basis: "visibility", returnOffsetMs: 100_000, tickMs: 250 });
  });
});

describe("connection, acknowledgements and the monitor", () => {
  it("reports whether the connection stayed open through the measured span", () => {
    const steady = trial("socket-idle", { from: 40_000, to: 100_000, ticksAt: [] });
    steady.noteClosed({ atMs: 200_000, code: 1000, wasClean: true, byTrial: true });
    expect(connectionOf(steady.record)).toMatchObject({ openedOffsetMs: 100, openThroughMeasuredSpan: true });

    const dropped = trial("socket-idle", { from: 40_000, to: 100_000, ticksAt: [] });
    dropped.noteClosed({ atMs: 70_000, code: 1006, wasClean: false, byTrial: false });
    expect(connectionOf(dropped.record)).toMatchObject({ openThroughMeasuredSpan: false, closes: [{ offsetMs: 70_000, code: 1006, byTrial: false }] });

    expect(connectionOf(trial("no-socket", { from: 40_000, to: 100_000, ticksAt: [] }).record)).toBeNull();
  });

  it("finds the trial's record by id, and aligns ticks by sequence number only, comparing intervals, never clocks", () => {
    const t = trial("socket-messages", { from: 40_000, to: 100_000, ticksAt: [70_000] });
    const record = t.record;
    // The monitor's clock starts elsewhere; it received every measured tick 3 ms after the page sent it, except the hidden one, 400 ms late.
    const measured = record.ticks.filter((tick) => tick.atMs >= 5_000);
    const received = measured.filter((tick) => tick.seq % 50 !== 0).map((tick) => ({ seq: tick.seq, atMs: tick.atMs + 1_000_000 + (tick.atMs === 70_000 ? 400 : 3) }));
    const records: MonitorRecords = {
      ...monitorRecords(record.trialId, { ticks: received, closedAfterMs: 200_000, closeCode: 1000 }),
    };
    const other = monitorRecords("x5-other-1").connections[0]!;
    const withOther: MonitorRecords = { ...records, connections: [other, ...records.connections] };
    const report = monitorOf(record, withOther)!;
    expect(report).toMatchObject({ status: "matched", connection: 2, closedAfterMs: 200_000, closeCode: 1000 });
    expect(report.measured!.ticksNotReceived).toBe(measured.filter((tick) => tick.seq % 50 === 0).length);
    expect(report.measured!.monitorMinusPageIntervalMs).toMatchObject({ p50: 0, max: 397, min: -397 });

    const [span] = hiddenSpansOf(record, records.connections[0]!);
    expect(span!.firstFiveMinutes.monitor?.ticksReceived).toBe(1);
  });

  it("counts only sent ticks as receivable or acknowledgeable: ticks after a close aren't lost messages", () => {
    // The connection closed at 20 s; the monitor received everything sent before it.
    const t = trial("socket-messages", { from: 40_000, to: 100_000, ticksAt: [] }, undefined, (open) => {
      open.record.ticks.filter((tick) => tick.sent).forEach((tick) => open.addAck({ seq: tick.seq, atMs: tick.atMs + 1 }));
    }, 20_000);
    const record = t.record;
    const sent = record.ticks.filter((tick) => tick.sent);
    const records = monitorRecords(record.trialId, { ticks: sent.map((tick) => ({ seq: tick.seq, atMs: tick.atMs })), closedAfterMs: 19_900, closeCode: 1006 });
    const report = trialReport(record, X5_TRIAL_PLAN, records);
    const before = report.phases.find((p) => p.name === "before")!;
    expect(before.acks).toMatchObject({ sent: 60, notSent: 60, missing: 0 });
    expect(report.monitor!.measured).toMatchObject({ ticksReceived: 60, ticksNotReceived: 0 });
  });

  it("reports acknowledgement round trips and the ones that never came", () => {
    const t = trial("socket-messages", { from: 40_000, to: 100_000, ticksAt: [] }, undefined, (open) => {
      const first = open.record.ticks.filter((tick) => tick.atMs >= 5_000 && tick.atMs < 35_000);
      first.slice(1).forEach((tick) => open.addAck({ seq: tick.seq, atMs: tick.atMs + 2 }));
    });
    const before = trialReport(t.record, X5_TRIAL_PLAN).phases.find((p) => p.name === "before")!;
    expect(before.acks).toMatchObject({ sent: 120, notSent: 0, missing: 1, roundTripMs: { p50: 2, max: 2 } });
  });

  it("tells records that couldn't be read from records without this trial", () => {
    const record = trial("socket-idle", { from: 40_000, to: 100_000, ticksAt: [] }).record;
    const empty = { status: "records-unavailable", connection: null, condition: null, closedAfterMs: null, closeCode: null, unreadableMessages: null, measured: null };
    expect(monitorOf(record, null)).toEqual(empty);
    expect(monitorOf(record, monitorRecords("x5-other-1"))).toEqual({ ...empty, status: "no-record" });
    // An idle connection has no ticks to compare, but its record still says how the connection ended.
    expect(monitorOf(record, monitorRecords(record.trialId, { condition: "socket-idle", closedAfterMs: 50_000, closeCode: 1006 }))).toMatchObject({
      status: "matched",
      condition: "socket-idle",
      closedAfterMs: 50_000,
      closeCode: 1006,
      measured: null,
    });
    expect(monitorOf(trial("no-socket", { from: 40_000, to: 100_000, ticksAt: [] }).record, null)).toBeNull();
  });
});

describe("x5Report", () => {
  it("compares the trials' hidden spans and contains no wall-clock time but its creation", () => {
    const records = [
      trial("no-socket", { from: 40_000, to: 40_000 + 8 * MIN, ticksAt: [] }).record,
      trial("socket-idle", { from: 40_000, to: 40_000 + 8 * MIN + 12_000, ticksAt: [] }).record,
    ];
    const report = x5Report(records, X5_TRIAL_PLAN, monitorRecords(records[1]!.trialId, { condition: "socket-idle" }), {
      createdAt: "2026-12-19T00:00:00.000Z",
      userAgent: "UA",
      note: "",
      serving: "static-build",
      monitorRecordsUrl: "http://127.0.0.1:39610/records",
    });
    expect(report.format).toBe("motionlab.x5-background-timers");
    expect(report.serving).toBe("static-build");
    expect(report.monitorRecords).toEqual({ url: "http://127.0.0.1:39610/records", read: true, connections: 1 });
    expect(report.trials[1]!.monitor?.status).toBe("matched");
    expect(report.hiddenDurations).toEqual({
      plannedMs: 8 * MIN,
      trials: [
        { condition: "no-socket", hiddenMs: 8 * MIN },
        { condition: "socket-idle", hiddenMs: 8 * MIN + 12_000 },
      ],
      spreadMs: 12_000,
    });
    expect(report.trials[1]!.connection?.openThroughMeasuredSpan).toBe(true);
    expect(report.trials[0]!.monitor).toBeNull();
    expect(JSON.stringify(report).match(/\d{4}-\d{2}-\d{2}T/g)).toHaveLength(1);
  });
});
