import { describe, expect, it } from "vitest";
import { HandMotionStage } from "../application/handMotionStage";
import type { LandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";
import { POSES, handObservation, withWorldPoints } from "../testSupport/syntheticHand";
import { HAND_CHANNELS, HandMotionQualityCollector, MAX_COLLECTION_FRAMES, channelSamples, measureHand, type CollectedFrame, type HandFrame } from "./hand-motion-quality.logic";
import { motionQualityReport, MOTION_QUALITY_REPORT_FORMAT } from "./hand-motion-quality.results";

type LeftHand = "fist" | "flat" | "collapsed" | null;

/** Runs a left-hand script through the real hand motion stage, 50 ms apart; the right hand is never seen. */
function collect(script: readonly LeftHand[]) {
  const stage = new HandMotionStage();
  const collector = new HandMotionQualityCollector();
  script.forEach((hand, index) => {
    const timestampMs = index * 50;
    const observations: LandmarkObservation[] = [];
    if (hand) {
      const pose = hand === "flat" ? POSES.flat : POSES.fist;
      let observation = handObservation("left", pose, {}, { frameIndex: index, timestampMs });
      if (hand === "collapsed") observation = withWorldPoints(observation, (points) => points.map(() => points[0]!));
      observations.push(observation);
    }
    const perception: PerceptionFrame = {
      frameIndex: index,
      timestampMs,
      provider: { id: "synthetic", model: "synthetic" },
      inferenceMs: 1,
      observations,
      source: { format: "synthetic", output: null },
    };
    collector.add(stage.process(perception), { basis: "recorded", missedSincePrevious: index === 5 ? 2 : 0, recorderSkippedSincePrevious: 0 });
  });
  return collector.frames;
}

const repeat = (hand: LeftHand, count: number): LeftHand[] => Array.from({ length: count }, () => hand);

// 0-9 fist; 10-11 lost (held); 12-19 flat; 20-29 lost (held, then released past 400 ms); 30 degenerate; 31-35 fist.
const SCRIPT: LeftHand[] = [
  ...repeat("fist", 10),
  ...repeat(null, 2),
  ...repeat("flat", 8),
  ...repeat(null, 10),
  "collapsed",
  ...repeat("fist", 5),
];

const IN_APP = { mode: "in-app" as const, revision: null, handHold: { holdMs: 400 } };

describe("hand channels", () => {
  it("are the finger flexions and MCP abduction, and the thumb bends", () => {
    expect(HAND_CHANNELS).toHaveLength(19);
    expect(HAND_CHANNELS.map((c) => c.key)).toEqual(
      expect.arrayContaining(["index.MCP.flexion", "index.MCP.abduction", "little.DIP.flexion", "thumb.CMC.bend", "thumb.IP.bend"]),
    );
  });

  it("record a held pose as held, never as a fresh observation", () => {
    const frames = collect(SCRIPT);
    const samples = channelSamples(frames, "left", "index.PIP.flexion");
    expect(samples[9]).toMatchObject({ state: "fresh" });
    expect(samples[10]).toEqual({ timestampMs: 500, missedBefore: 0, state: "held" });
    expect(samples[11]).toEqual({ timestampMs: 550, missedBefore: 0, state: "held" });
    expect(samples[29]).toEqual({ timestampMs: 1450, missedBefore: 0, state: "absent" }); // released
    expect(samples[30]).toEqual({ timestampMs: 1500, missedBefore: 0, state: "absent" }); // degenerate, released
    expect(samples[5]).toMatchObject({ state: "fresh", missedBefore: 2 });
    expect(samples[0]!.value).toBeCloseTo(100, 6);
    expect(samples[12]!.value).toBeCloseTo(0, 6);
  });
});

describe("hand measurements", () => {
  const frames = collect(SCRIPT);
  const left = measureHand(frames, "left");

  it("measure each channel within its segments only", () => {
    const pip = left.channels["index.PIP.flexion"]!;
    expect(pip.segments).toBe(3);
    expect(pip.samples).toEqual({ fresh: 23, held: 10, absent: 3, invalidValue: 0, invalidTimestamp: 0 });
    expect(pip.intervalsSpanningMissedFrames).toBe(1); // frame 5: skipped source frames don't end a segment
    expect(pip.intervalsMs.every((dt) => dt === 50)).toBe(true);
    expect(Math.max(...pip.stepDeg)).toBeCloseTo(0, 6); // the 100° changes happen across gaps, not within segments
  });

  it("report tracking: holds, the release, and each reacquisition with its jump", () => {
    const { tracking } = left;
    expect(tracking.evaluations).toEqual({ solved: 23, degenerate: 1, missing: 12 });
    expect(tracking.outputs).toEqual({ solved: 23, held: 10, released: 3 });
    expect(tracking.degenerateReasons).toEqual({ "palm-collapsed": 1 });
    expect(tracking.heldRunMs).toEqual([100, 400]);
    expect(tracking.releases).toBe(1);
    expect(tracking.reacquisitions).toHaveLength(2);
    expect(tracking.reacquisitions[0]).toMatchObject({ lastSolvedMs: 450, reacquiredMs: 600, gapMs: 150, released: false, channelsMeasured: 19 });
    expect(tracking.reacquisitions[0]!.maxJumpDeg).toBeCloseTo(100, 6);
    expect(tracking.reacquisitions[1]).toMatchObject({ lastSolvedMs: 950, reacquiredMs: 1550, gapMs: 600, released: true });
  });

  it("report fit and anatomy apart from temporal noise", () => {
    expect(left.fit.extension["index.PIP"]).toEqual({ frames: 23, beyondThreshold: 0 });
    expect(left.fit.hingeResidualDeg.index).toHaveLength(46); // PIP and DIP of 23 fresh frames
    left.fit.hingeResidualDeg.index!.forEach((r) => expect(r).toBeCloseTo(0, 6));
    expect(left.fit.hingeResidualDeg.thumb).toBeUndefined(); // thumb joints are swings, not hinges
  });

  it("report a never-seen hand as missing and released, with nothing measured", () => {
    const right = measureHand(frames, "right");
    expect(right.tracking.evaluations).toEqual({ solved: 0, degenerate: 0, missing: 36 });
    expect(right.tracking.releases).toBe(0);
    expect(right.channels["index.PIP.flexion"]!.samples.fresh).toBe(0);
  });
});

describe("channel-level invalid values versus hand-level tracking", () => {
  /** Frames built directly, so one channel can be invalid while the hand stays solved. */
  const solved = (angle: number, overrides: Record<string, number> = {}): HandFrame => ({
    evaluation: "solved",
    output: "solved",
    anglesDeg: { ...Object.fromEntries(HAND_CHANNELS.map((c) => [c.key, angle])), ...overrides },
  });
  const lost: HandFrame = { evaluation: "missing", output: "held" };
  const frame = (index: number, left: HandFrame): CollectedFrame => ({
    frameIndex: index,
    timestampMs: index * 50,
    basis: "recorded",
    missedSincePrevious: 0,
    recorderSkippedSincePrevious: 0,
    hands: { left, right: { evaluation: "missing", output: "released" } },
  });
  // 0-3 solved; 4 solved but index PIP is NaN; 5-6 solved; 7-8 lost; 9 solved with index PIP missing; 10-11 solved.
  const frames: CollectedFrame[] = [
    ...[0, 1, 2, 3].map((i) => frame(i, solved(10))),
    frame(4, solved(10, { "index.PIP.flexion": Number.NaN })),
    frame(5, solved(10)),
    frame(6, solved(10)),
    frame(7, lost),
    frame(8, lost),
    frame(9, (() => {
      const h = solved(40);
      const { ["index.PIP.flexion"]: _dropped, ...angles } = h.anglesDeg!;
      return { ...h, anglesDeg: angles };
    })()),
    frame(10, solved(40)),
    frame(11, solved(40)),
  ];
  const left = measureHand(frames, "left");

  it("finds reacquisitions from hand tracking only: an invalid channel value is not tracking loss", () => {
    expect(left.tracking.reacquisitions).toHaveLength(1);
    expect(left.tracking.reacquisitions[0]).toMatchObject({ lastSolvedMs: 300, reacquiredMs: 450, gapMs: 100 + 50, released: false });
  });

  it("takes each channel's jump at the gap's boundary frames, and leaves out channels without a value there", () => {
    const r = left.tracking.reacquisitions[0]!;
    expect(r.channelsMeasured).toBe(18);
    expect(r.channelsWithoutValue).toBe(1);
    expect(r.maxJumpDeg).toBeCloseTo(30, 6);
  });

  it("keeps the invalid channel's own discontinuities apart: only that channel's segments end there", () => {
    const pip = left.channels["index.PIP.flexion"]!;
    const mcp = left.channels["index.MCP.flexion"]!;
    expect(pip.samples).toMatchObject({ fresh: 8, held: 2, invalidValue: 2 });
    expect(pip.segments).toBe(3); // 0-3, 5-6, 10-11
    expect(mcp.samples).toMatchObject({ fresh: 10, held: 2, invalidValue: 0 });
    expect(mcp.segments).toBe(2); // 0-6, 9-11
    expect(left.fit.extension["index.PIP"]).toEqual({ frames: 8, beyondThreshold: 0 });
  });
});

describe("invalid timestamps across the report", () => {
  const solvedAt = (angle: number, overrides: Record<string, number> = {}): HandFrame => ({
    evaluation: "solved",
    output: "solved",
    anglesDeg: { ...Object.fromEntries(HAND_CHANNELS.map((c) => [c.key, angle])), ...overrides },
  });
  const held: HandFrame = { evaluation: "missing", output: "held" };
  const frameAt = (index: number, timestampMs: number, left: HandFrame): CollectedFrame => ({
    frameIndex: index,
    timestampMs,
    basis: "recorded",
    missedSincePrevious: 0,
    recorderSkippedSincePrevious: 0,
    hands: { left, right: { evaluation: "missing", output: "released" } },
  });
  const context = {
    createdAt: "t",
    annotation: { label: "", note: "" },
    provenance: null,
    analysis: IN_APP,
    endedBy: "stopped" as const,
    limit: { maxFrames: 100 },
  };

  it("measures durations from valid timestamps only, counts what it can't time, and keeps state counts", () => {
    const frames = [
      frameAt(0, 0, solvedAt(10)),
      frameAt(1, 50, solvedAt(10)),
      frameAt(2, Number.NaN, held), // run 1: no valid held timestamp
      frameAt(3, 150, solvedAt(20)), // reacquisition 1: valid gap 50 -> 150
      frameAt(4, 140, held), // goes back: invalid; run 2: no valid held timestamp
      frameAt(5, 250, solvedAt(30)), // reacquisition 2: 150 -> 250
      frameAt(6, 300, held), // run 3: 50 ms
      frameAt(7, Number.POSITIVE_INFINITY, solvedAt(40)), // reacquisition 3: no valid end, so no gap duration
      frameAt(8, 400, held), // run 4: the last solved frame had no valid time, so no duration
      frameAt(9, 450, solvedAt(50)), // reacquisition 4: no valid start
    ];
    const report = motionQualityReport(frames, context);
    expect(report.frames.invalidTimestamps).toBe(3);
    expect(report.frames.intervalMs).toMatchObject({ count: 3, min: 50, max: 50 }); // 0-50, 250-300, 400-450
    const t = report.hands.left.tracking;
    expect(t.evaluations).toEqual({ solved: 6, degenerate: 0, missing: 4 });
    expect(t.outputs).toEqual({ solved: 6, held: 4, released: 0 });
    expect(t.heldRuns).toBe(4);
    expect(t.heldRunMs).toMatchObject({ count: 1, min: 50, max: 50 });
    expect(t.heldRunsWithoutDuration).toBe(3);
    expect(t.reacquisitions).toBe(4);
    expect(t.reacquisitionGapMs).toMatchObject({ count: 2, min: 100, max: 100 });
    expect(t.reacquisitionsWithoutGapDuration).toBe(2);
    expect(t.reacquisitionJumpDeg).toMatchObject({ count: 4, min: 10, max: 10 }); // jumps don't depend on time
    expect(JSON.stringify(report)).not.toMatch(/-\d|NaN|Infinity|null,"max":-/);
    expect(Object.values(report.hands.left.channels).every((c) => c.samples.invalidTimestamp === 3)).toBe(true);
  });

  it("exports how many channels each reacquisition jump was taken over", () => {
    const frames = [
      frameAt(0, 0, solvedAt(10)),
      frameAt(1, 50, held),
      frameAt(2, 100, solvedAt(40, { "index.PIP.flexion": Number.NaN })), // 18 of 19
      frameAt(3, 150, held),
      frameAt(4, 200, solvedAt(10)), // 18 of 19: the frame before the gap lacked index PIP
      frameAt(5, 250, held),
      frameAt(6, 300, solvedAt(70)), // 19 of 19
      frameAt(7, 350, held),
      frameAt(8, 400, { evaluation: "solved", output: "solved", anglesDeg: {} }), // none
    ];
    const t = motionQualityReport(frames, context).hands.left.tracking;
    expect(t.reacquisitions).toBe(4);
    expect(t.reacquisitionJumpChannels).toMatchObject({ count: 3, min: 18, max: 19 });
    expect(t.reacquisitionsWithPartialJump).toBe(2);
    expect(t.reacquisitionsWithoutJump).toBe(1);
  });
});

describe("collection limit", () => {
  it("rejects limits that would defeat the bound", () => {
    for (const maxFrames of [Number.POSITIVE_INFINITY, Number.NaN, 0, -1, 2.5, MAX_COLLECTION_FRAMES + 1]) {
      expect(() => new HandMotionQualityCollector({ maxFrames })).toThrow(RangeError);
    }
    expect(new HandMotionQualityCollector({ maxFrames: MAX_COLLECTION_FRAMES }).limit).toEqual({ maxFrames: MAX_COLLECTION_FRAMES });
  });

  it("keeps no frames past its limit", () => {
    const stage = new HandMotionStage();
    const collector = new HandMotionQualityCollector({ maxFrames: 2 });
    const perception = (index: number): PerceptionFrame => ({
      frameIndex: index,
      timestampMs: index * 50,
      provider: { id: "synthetic", model: "synthetic" },
      inferenceMs: 1,
      observations: [],
      source: { format: "synthetic", output: null },
    });
    expect([0, 1, 2].map((i) => collector.add(stage.process(perception(i)), { basis: "recorded", missedSincePrevious: 0, recorderSkippedSincePrevious: 0 }))).toEqual([true, true, false]);
    expect(collector.full).toBe(true);
    expect(collector.frames.map((f) => f.frameIndex)).toEqual([0, 1]);
  });
});

describe("motion-quality report", () => {
  const frames = collect(SCRIPT);
  const context = {
    createdAt: "2026-12-12T00:00:00.000Z",
    annotation: { label: "synthetic", note: "" },
    provenance: {
      source: { kind: "replay" as const, conditions: null },
      inference: {
        provider: { model: "synthetic", runtimeVersion: null, modelSha256: null, modelVerification: null },
        delegate: "CPU",
        faceBlendshapes: false,
      },
    },
    analysis: IN_APP,
    limit: { maxFrames: 100 },
  };

  it("is self-describing, marks its reference as derived, and holds only derived statistics", () => {
    const report = motionQualityReport(frames, { ...context, endedBy: "source-ended" });
    expect(report.format).toBe(MOTION_QUALITY_REPORT_FORMAT);
    expect(report.status).toBe("complete");
    expect(report.derivedReference.note).toMatch(/^Derived evidence, not ground truth/);
    expect(report.settings.channel.referenceHalfWindowMs).toBe(150);
    expect(report.limit).toEqual({ maxFrames: 100, reached: false });
    expect(report.interpretation.hingeResidualDeg).toMatch(/Not independently verified solver error/);
    expect(report.interpretation.estimatedLowMotion).toMatch(/not elapsed hand time/);
    expect(report.frames).toMatchObject({ processed: 36, sourceMissed: 2, timestampBases: { recorded: 36 } });
    expect(report.hands.left.tracking.reacquisitionsAfterRelease).toBe(1);
    expect(report.hands.left.fit.extensionBeyondThresholdShare["index.PIP"]).toBe(0);
    expect(report.hands.left.tracking.reacquisitionsWithoutJump).toBe(0);
    expect(Object.keys(report.hands.left.channels)).toHaveLength(19);
    const json = JSON.stringify(report);
    expect(json).not.toMatch(/anglesDeg|"points"|"world"/);
  });

  it("is in progress until the session ends, and the same frames always give the same report", () => {
    expect(motionQualityReport(frames, { ...context, endedBy: null }).status).toBe("in-progress");
    expect(motionQualityReport(frames, { ...context, endedBy: "stopped" })).toEqual(
      motionQualityReport(collect(SCRIPT), { ...context, endedBy: "stopped" }),
    );
  });
});
