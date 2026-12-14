import { describe, expect, it } from "vitest";
import { POSES, handObservation } from "../../testSupport/syntheticHand";
import { evaluateHand } from "../../motion/hand/tracking/handTracking";
import { MAX_MESSAGE_BYTES, parseBridgeMessage, validateBridgeMessage } from "./bridgeProtocol";
import { handPoseMessage } from "./handPoseMessage";

const pose = (bones: unknown) => ({ type: "pose", version: 1, bones });

describe("bridge protocol validation", () => {
  it("accepts finger bones and renormalizes nearly-unit quaternions", () => {
    const result = validateBridgeMessage(pose([{ name: "RightThumbDistal", rotation: [0, 0, 0, 1.05] }]));
    expect(result).toEqual({ ok: true, message: pose([{ name: "RightThumbDistal", rotation: [0, 0, 0, 1] }]) });
  });

  it.each([
    ["a non-finger bone", pose([{ name: "Hips", rotation: [0, 0, 0, 1] }])],
    ["the hand bone itself", pose([{ name: "LeftHand", rotation: [0, 0, 0, 1] }])],
    ["an unknown name", pose([{ name: "LeftIndexProximal ", rotation: [0, 0, 0, 1] }])],
    ["a duplicate bone", pose([{ name: "LeftIndexProximal", rotation: [0, 0, 0, 1] }, { name: "LeftIndexProximal", rotation: [0, 0, 0, 1] }])],
    ["a non-unit quaternion", pose([{ name: "LeftIndexProximal", rotation: [0, 0, 0, 2] }])],
    ["a zero quaternion", pose([{ name: "LeftIndexProximal", rotation: [0, 0, 0, 0] }])],
    ["a NaN component", pose([{ name: "LeftIndexProximal", rotation: [NaN, 0, 0, 1] }])],
    ["a short rotation", pose([{ name: "LeftIndexProximal", rotation: [0, 0, 1] }])],
    ["string components", pose([{ name: "LeftIndexProximal", rotation: ["0", 0, 0, 1] }])],
    ["too many bones", pose(Array.from({ length: 31 }, () => ({ name: "LeftIndexProximal", rotation: [0, 0, 0, 1] })))],
    ["a wrong version", { type: "pose", version: 2, bones: [] }],
    ["a wrong type", { type: "root", version: 1, bones: [] }],
    ["an array", []],
    ["null", null],
  ])("rejects %s", (_label, input) => {
    expect(validateBridgeMessage(input).ok).toBe(false);
  });

  it("rejects oversized text before parsing it, and invalid JSON", () => {
    expect(parseBridgeMessage(" ".repeat(MAX_MESSAGE_BYTES + 1))).toEqual({ ok: false, error: "message too large" });
    expect(parseBridgeMessage("{nope")).toEqual({ ok: false, error: "message is not valid JSON" });
  });
});

describe("handPoseMessage", () => {
  it("sends the selected poses, omits hands with none, and validates end to end", () => {
    const message = handPoseMessage([solvedPose("left"), null])!;
    expect(message.bones).toHaveLength(15);
    expect(message.bones.every((b) => b.name.startsWith("Left"))).toBe(true);
    expect(parseBridgeMessage(JSON.stringify(message)).ok).toBe(true);
    expect(handPoseMessage([null, null])).toBeNull();
    expect(handPoseMessage([])).toBeNull();
  });

  it("fits two hands well under the size limit", () => {
    const both = handPoseMessage([solvedPose("left"), solvedPose("right")])!;
    expect(both.bones).toHaveLength(30);
    expect(JSON.stringify(both).length).toBeLessThan(MAX_MESSAGE_BYTES / 2);
  });
});

function solvedPose(side: "left" | "right") {
  const evaluation = evaluateHand(side, handObservation(side, POSES.thumbOpposition));
  if (evaluation.status !== "solved") throw new Error("not solved");
  return evaluation.pose;
}
