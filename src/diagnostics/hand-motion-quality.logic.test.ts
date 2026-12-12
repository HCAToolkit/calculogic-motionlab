import { describe, expect, it } from "vitest";
import { HandMotionStage } from "../application/handMotionStage";
import type { LandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";
import { POSES, handObservation, withWorldPoints } from "../testSupport/syntheticHand";
import { HAND_CHANNELS, HandMotionQualityCollector, channelSamples, measureHand } from "./hand-motion-quality.logic";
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
    collector.add(stage.process(perception), { basis: "recorded", missedSincePrevious: index === 5 ? 2 : 0 });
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
    expect(samples[10]).toEqual({ timestampMs: 500, state: "held" });
    expect(samples[11]).toEqual({ timestampMs: 550, state: "held" });
    expect(samples[29]).toEqual({ timestampMs: 1450, state: "absent" }); // released
    expect(samples[30]).toEqual({ timestampMs: 1500, state: "absent" }); // degenerate, released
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
    expect(pip.freshSamples).toBe(23);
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
    expect(tracking.reacquisitions[0]).toMatchObject({ gapMs: 150, released: false });
    expect(tracking.reacquisitions[0]!.maxJumpDeg).toBeCloseTo(100, 6);
    expect(tracking.reacquisitions[1]).toMatchObject({ gapMs: 600, released: true });
  });

  it("report fit and anatomy apart from temporal noise", () => {
    expect(left.fit.hyperextension["index.PIP"]).toEqual({ frames: 23, hyperextended: 0 });
    expect(left.fit.hingeResidualDeg.index).toHaveLength(46); // PIP and DIP of 23 fresh frames
    left.fit.hingeResidualDeg.index!.forEach((r) => expect(r).toBeCloseTo(0, 6));
    expect(left.fit.hingeResidualDeg.thumb).toBeUndefined(); // thumb joints are swings, not hinges
  });

  it("report a never-seen hand as missing and released, with nothing measured", () => {
    const right = measureHand(frames, "right");
    expect(right.tracking.evaluations).toEqual({ solved: 0, degenerate: 0, missing: 36 });
    expect(right.tracking.releases).toBe(0);
    expect(right.channels["index.PIP.flexion"]!.freshSamples).toBe(0);
  });
});

describe("motion-quality report", () => {
  const frames = collect(SCRIPT);
  const context = {
    createdAt: "2026-12-12T00:00:00.000Z",
    annotation: { label: "synthetic", note: "" },
    source: "replay" as const,
    provider: { model: "synthetic", delegate: "CPU" },
  };

  it("is self-describing, marks its reference as derived, and holds only derived statistics", () => {
    const report = motionQualityReport(frames, { ...context, endedBy: "source-ended" });
    expect(report.format).toBe(MOTION_QUALITY_REPORT_FORMAT);
    expect(report.status).toBe("complete");
    expect(report.derivedReference.note).toMatch(/^Derived evidence, not ground truth/);
    expect(report.settings.channel.referenceHalfWindowMs).toBe(150);
    expect(report.frames).toMatchObject({ processed: 36, sourceMissed: 2, timestampBases: { recorded: 36 } });
    expect(report.hands.left.tracking.reacquisitionsAfterRelease).toBe(1);
    expect(report.hands.left.fit.hyperextendedShare["index.PIP"]).toBe(0);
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
