import { describe, expect, it } from "vitest";
import { ManualSessionTimer } from "../testSupport/fakes";
import type { PageMessage, TimerCondition } from "./background-timer-protocol.contracts";
import {
  BackgroundTimerRun,
  X5_TRIAL_PLAN,
  type BackgroundTimerMedia,
  type MonitorConnection,
  type MonitorConnectionHandlers,
  type TimerTrialPlan,
} from "./background-timer-run.logic";
import type { PageVisibility } from "./background-timer-trial.logic";

const PLAN: TimerTrialPlan = { ...X5_TRIAL_PLAN, warmUpMs: 1_000, beforeMs: 2_000, afterMs: 2_000, connectTimeoutMs: 500 };

class FakeConnection implements MonitorConnection {
  isOpen = false;
  bufferedAmount = 0;
  readonly sent: PageMessage[] = [];
  readonly closes: { code: number; reason: string }[] = [];
  constructor(readonly handlers: MonitorConnectionHandlers) {}

  send(text: string): void {
    this.sent.push(JSON.parse(text) as PageMessage);
  }
  close(code: number, reason: string): void {
    this.closes.push({ code, reason });
    if (!this.isOpen) return;
    this.isOpen = false;
    this.handlers.onClose(code, true);
  }
  open(): void {
    this.isOpen = true;
    this.handlers.onOpen();
  }
  /** The server side closes, or the connection drops. */
  drop(code = 1006): void {
    this.isOpen = false;
    this.handlers.onClose(code, false);
  }
  reply(message: object): void {
    this.handlers.onMessage(JSON.stringify(message));
  }
}

function setup(condition: TimerCondition) {
  const timer = new ManualSessionTimer();
  let visibility: PageVisibility = "visible";
  const connections: FakeConnection[] = [];
  const media: BackgroundTimerMedia = {
    timer,
    visibility: () => visibility,
    connect: (_url, handlers) => {
      const connection = new FakeConnection(handlers);
      connections.push(connection);
      return connection;
    },
  };
  const run = new BackgroundTimerRun("x5-test-1", condition, media, PLAN);
  return {
    timer,
    run,
    connections,
    setVisibility: (state: PageVisibility) => {
      visibility = state;
      run.noteVisibility(state);
    },
    /** Advances the clock in 250 ms steps, so each tick runs at its due time, as when visible. */
    steadily: (to: number) => {
      for (let t = timer.now() + 250; t <= to; t += 250) timer.advance(t);
      timer.advance(to);
    },
  };
}

describe("BackgroundTimerRun, no socket", () => {
  it("runs the phases, ticks every 250 ms and completes without a connection", async () => {
    const { run, steadily, timer } = setup("no-socket");
    const done = run.run();
    expect(run.trial.phase).toBe("warm-up");
    steadily(1_000);
    expect(run.trial.phase).toBe("before");
    steadily(3_000);
    expect(run.trial.phase).toBe("condition");
    expect(run.awaitingReturn).toBe(true);
    steadily(4_000);
    run.operatorReturned();
    expect(run.trial.phase).toBe("after");
    steadily(6_000);
    const record = await done;
    expect(record.endedBy).toBe("completed");
    expect(record.connection).toBeNull();
    expect(record.trialId).toBe("x5-test-1");
    expect(record.ticks.map((t) => t.atMs).slice(0, 4)).toEqual([250, 500, 750, 1000]);
    // Only the messages condition has anything to send.
    expect(record.ticks.every((t) => t.sent === undefined)).toBe(true);
    expect(record.phases.map((p) => p.name)).toEqual(["warm-up", "before", "condition", "after"]);
    // Nothing is left scheduled once the trial ends.
    expect(timer.pending).toBe(0);
  });

  it("is a chained timer: a late tick is followed by the next one a full interval later, with no catch-up burst", async () => {
    const { run, timer, steadily } = setup("no-socket");
    const done = run.run();
    steadily(1_000);
    timer.advance(61_000); // the page was throttled for a minute: one tick runs, late
    timer.advance(61_250);
    run.stop();
    const record = await done;
    const late = record.ticks.filter((t) => t.atMs > 1_000).map((t) => t.atMs);
    expect(late).toEqual([61_000, 61_250]);
  });

  it("ignores I'm back outside the condition phase", async () => {
    const { run, steadily } = setup("no-socket");
    const done = run.run();
    steadily(500);
    run.operatorReturned();
    expect(run.trial.phase).toBe("warm-up");
    run.stop();
    expect((await done).operatorReturnMs).toBeNull();
  });

  it("stops at once, records nothing after its end and leaves nothing scheduled", async () => {
    const { run, steadily, timer } = setup("no-socket");
    const done = run.run();
    steadily(1_500);
    run.stop();
    timer.advance(10_000);
    const record = await done;
    expect(record.endedBy).toBe("stopped");
    expect(record.endedAtMs).toBe(1_500);
    expect(Math.max(...record.ticks.map((t) => t.atMs))).toBeLessThanOrEqual(1_500);
    expect(timer.pending).toBe(0);
  });

  it("can be stopped before it runs", async () => {
    const { run } = setup("no-socket");
    run.stop();
    const record = await run.run();
    expect(record.endedBy).toBe("stopped");
    expect(record.ticks).toEqual([]);
  });

  it("records visibility and lifecycle events apart from the operator's condition", async () => {
    const { run, steadily, setVisibility } = setup("no-socket");
    const done = run.run();
    steadily(3_000);
    setVisibility("hidden");
    run.noteLifecycle("freeze");
    run.noteLifecycle("resume");
    setVisibility("visible");
    run.stop();
    const record = await done;
    expect(record.visibilityChanges.map((c) => c.state)).toEqual(["hidden", "visible"]);
    expect(record.lifecycleEvents.map((e) => e.type)).toEqual(["freeze", "resume"]);
    expect(record.operatorReturnMs).toBeNull();
  });
});

describe("BackgroundTimerRun, socket conditions", () => {
  it("starts timing only once the monitor accepts, greets it with the trial's id, sends no ticks when idle, and closes at the end", async () => {
    const { run, connections, steadily } = setup("socket-idle");
    const done = run.run();
    expect(run.trial.phase).toBe("connecting");
    steadily(100);
    expect(run.trial.tickCount).toBe(0);
    connections[0]!.open();
    expect(run.trial.phase).toBe("warm-up");
    steadily(5_000);
    run.operatorReturned();
    steadily(7_100);
    const record = await done;
    expect(record.endedBy).toBe("completed");
    // Nothing but the greeting goes over the measured connection: the monitor's records are read separately.
    expect(connections[0]!.sent).toEqual([{ type: "hello", protocol: "motionlab.x5-monitor", version: 2, condition: "socket-idle", trialId: "x5-test-1" }]);
    expect(record.connection?.openedAtMs).toBe(100);
    expect(connections[0]!.closes).toEqual([{ code: 1000, reason: "trial ended" }]);
    expect(record.connection?.closes).toEqual([{ atMs: 7_000, code: 1000, wasClean: true, byTrial: true }]);
  });

  it("sends one message per tick and records the acknowledgements and the largest buffered amount", async () => {
    const { run, connections, steadily, timer } = setup("socket-messages");
    const done = run.run();
    connections[0]!.open();
    connections[0]!.bufferedAmount = 40;
    steadily(750);
    connections[0]!.reply({ type: "ack", seq: 1 });
    connections[0]!.reply({ type: "ack", seq: 2 });
    connections[0]!.reply({ type: "ack", seq: "x" }); // unreadable: ignored
    run.stop();
    const record = await done;
    expect(connections[0]!.sent.filter((m) => m.type === "tick")).toEqual([
      { type: "tick", seq: 1 },
      { type: "tick", seq: 2 },
      { type: "tick", seq: 3 },
    ]);
    expect(record.ticks.map((t) => t.sent)).toEqual([true, true, true]);
    expect(record.acks).toEqual([
      { seq: 1, atMs: 750 },
      { seq: 2, atMs: 750 },
    ]);
    expect(record.connection?.bufferedAmountMax).toBe(40);
    expect(connections[0]!.closes).toHaveLength(1);
    expect(timer.pending).toBe(0);
  });

  it("marks the ticks after a drop as not sent, so they can't be counted as lost messages", async () => {
    const { run, connections, steadily } = setup("socket-messages");
    const done = run.run();
    connections[0]!.open();
    steadily(500);
    connections[0]!.drop(1006);
    steadily(1_000);
    run.stop();
    const record = await done;
    expect(record.ticks.map((t) => [t.seq, t.sent])).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);
    expect(connections[0]!.sent.filter((m) => m.type === "tick")).toHaveLength(2);
  });

  it("fails before measuring when the monitor refuses or doesn't answer, and closes the attempt", async () => {
    const refused = setup("socket-idle");
    const a = refused.run.run();
    refused.connections[0]!.drop(1006);
    const refusedRecord = await a;
    expect(refusedRecord.endedBy).toBe("failed");
    expect(refusedRecord.error).toMatch(/npm run x5:monitor/);
    expect(refusedRecord.error).toMatch(/npm run x5:serve/);
    expect(refusedRecord.ticks).toEqual([]);

    const silent = setup("socket-messages");
    const b = silent.run.run();
    silent.timer.advance(500);
    const silentRecord = await b;
    expect(silentRecord.endedBy).toBe("failed");
    expect(silent.connections[0]!.closes).toHaveLength(1);
    expect(silent.timer.pending).toBe(0);
  });

  it("keeps measuring when the connection drops during the trial, and records the drop", async () => {
    const { run, connections, steadily } = setup("socket-idle");
    const done = run.run();
    connections[0]!.open();
    steadily(2_000);
    connections[0]!.drop(1006);
    steadily(3_000);
    run.operatorReturned();
    steadily(5_100);
    const record = await done;
    expect(record.endedBy).toBe("completed");
    expect(record.ticks.length).toBeGreaterThan(15);
    expect(record.connection?.closes).toEqual([{ atMs: 2_000, code: 1006, wasClean: false, byTrial: false }]);
  });

  it("ends at once when the trial completes: nothing waits on the monitor", async () => {
    const { run, connections, steadily, timer } = setup("socket-messages");
    const done = run.run();
    connections[0]!.open();
    steadily(3_000);
    run.operatorReturned();
    steadily(5_000);
    const record = await done;
    expect(record.endedAtMs).toBe(5_000);
    expect(connections[0]!.isOpen).toBe(false);
    expect(timer.pending).toBe(0);
  });
});
