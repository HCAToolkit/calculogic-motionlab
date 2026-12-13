import { describe, expect, it } from "vitest";
import { POSES, syntheticHolisticOutput } from "../../../../testSupport/syntheticHand";
import { checkHolisticRecordedOutput } from "./holistic-recorded-output.logic";

const hands = () => JSON.parse(JSON.stringify(syntheticHolisticOutput({ left: POSES.fist }))) as Record<string, unknown>;

describe("checkHolisticRecordedOutput", () => {
  it("accepts structurally missing observations: empty detection lists", () => {
    expect(checkHolisticRecordedOutput(syntheticHolisticOutput({}))).toMatchObject({ ok: true });
    expect(checkHolisticRecordedOutput(hands())).toMatchObject({ ok: true });
  });

  it("accepts a face with blendshapes and a body with model signals, as Holistic records them", () => {
    const output = hands();
    output.poseLandmarks = [Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9, presence: 0.8 }))];
    output.faceLandmarks = [Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }))];
    output.faceBlendshapes = [{ headIndex: -1, headName: "", categories: [{ index: 0, score: 0.1, categoryName: "_neutral", displayName: "" }] }];
    expect(checkHolisticRecordedOutput(output)).toMatchObject({ ok: true });
  });

  it("refuses malformed payloads, distinct from missing ones, naming the field only", () => {
    const edits: [(o: Record<string, unknown>) => void, RegExp][] = [
      [(o) => (o.leftHandLandmarks = "SECRET"), /output\.leftHandLandmarks is not a list/],
      [(o) => delete o.rightHandWorldLandmarks, /output\.rightHandWorldLandmarks is not a list/],
      [(o) => (o.leftHandLandmarks as unknown[][])[0]!.pop(), /output\.leftHandLandmarks\[0\] is not a set of 21 landmarks/],
      [(o) => ((o.leftHandWorldLandmarks as Record<string, unknown>[][])[0]![3]!.x = null), /output\.leftHandWorldLandmarks\[0\]\[3\] has no finite x, y and z/],
      [(o) => ((o.leftHandLandmarks as Record<string, unknown>[][])[0]![0]!.presence = null), /presence that isn't a finite number/],
      [(o) => (o.faceBlendshapes = [{ categories: [{ score: "SECRET" }] }]), /faceBlendshapes\[0\] has a category without a name and a finite score/],
    ];
    for (const [edit, message] of edits) {
      const output = hands();
      edit(output);
      const check = checkHolisticRecordedOutput(output);
      expect(check).toMatchObject({ ok: false, error: expect.stringMatching(message) });
      if (!check.ok) expect(check.error).not.toMatch(/SECRET/);
    }
    expect(checkHolisticRecordedOutput(null)).toEqual({ ok: false, error: "output is not a JSON object." });
  });

  it("allows a visibility that JSON recorded as null (a non-finite model signal)", () => {
    const output = hands();
    (output.leftHandLandmarks as Record<string, unknown>[][])[0]![0]!.visibility = null;
    expect(checkHolisticRecordedOutput(output).ok).toBe(true);
  });
});
