import { describe, expect, it } from "vitest";
import { POSES, syntheticClip } from "../testSupport/syntheticHand";
import { readRecordedObservations } from "./recorded-observations.logic";

const frames = [0, 66, 132].map((timestampMs) => ({ timestampMs, left: POSES.fist }));
const lines = (text: string) => text.split("\n").filter(Boolean);
const withLine = (text: string, index: number, edit: (record: Record<string, unknown>) => unknown) => {
  const all = lines(text);
  all[index] = JSON.stringify(edit(JSON.parse(all[index]!)));
  return all.map((line) => `${line}\n`).join("");
};

describe("readRecordedObservations", () => {
  it("pairs each committed frame with its line and fingerprints exactly the committed lines", () => {
    const { manifest, observationsText } = syntheticClip(frames);
    const read = readRecordedObservations(manifest, observationsText);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.frames.map((f) => [f.entry.index, f.record.frameIndex, f.record.timestampMs])).toEqual([
      [0, 0, 0],
      [1, 1, 66],
      [2, 2, 132],
    ]);
    expect(read.committedText).toBe(observationsText);
    expect(read.excludedLines).toBe(0);
  });

  it("reads a partial clip over its committed frames and counts, without reading, the lines after them", () => {
    const { manifest, observationsText } = syntheticClip(frames, { partialAt: 3, framesAbandoned: 1, trailingLines: ['{"frameIndex":3', "not json at all"] });
    const read = readRecordedObservations(manifest, observationsText + "unterminated fragment");
    expect(read).toMatchObject({ ok: true, excludedLines: 3 });
    if (read.ok) expect(read.committedText).toBe(syntheticClip(frames).observationsText);
  });

  it("refuses a clip whose committed frames lack complete lines", () => {
    const { manifest, observationsText } = syntheticClip(frames);
    const truncated = observationsText.slice(0, observationsText.lastIndexOf("\n", observationsText.length - 2) + 1);
    expect(readRecordedObservations(manifest, truncated)).toEqual({ ok: false, error: "the clip has 3 committed frames but only 2 complete observation lines." });
    // The last committed line must end in a line feed, as the recorder writes it.
    expect(readRecordedObservations(manifest, observationsText.slice(0, -1)).ok).toBe(false);
    expect(readRecordedObservations({ ...manifest, rawObservations: null }, observationsText)).toMatchObject({ ok: false, error: expect.stringMatching(/no recorded observations/) });
  });

  it("refuses malformed or mismatched envelopes, naming the line and field but never the recorded values", () => {
    const { manifest, observationsText } = syntheticClip(frames);
    const cases: [string, string, RegExp][] = [
      ["not json", observationsText.replace(lines(observationsText)[1]!, "{SECRET"), /line 2 \(committed frame 1\) is not valid JSON/],
      ["array", withLine(observationsText, 1, () => ["SECRET"]), /line 2 .* is not a JSON object/],
      ["index", withLine(observationsText, 1, (r) => ({ ...r, frameIndex: 7 })), /line 2 .*frameIndex does not match/],
      ["time", withLine(observationsText, 2, (r) => ({ ...r, timestampMs: 133 })), /line 3 .*timestampMs does not match/],
      ["inference", withLine(observationsText, 0, (r) => ({ ...r, inferenceMs: -1 })), /inferenceMs must be a non-negative number/],
      ["format", withLine(observationsText, 0, (r) => ({ ...r, sourceFormat: "SECRET-format" })), /sourceFormat differs/],
      ["model", withLine(observationsText, 0, (r) => ({ ...r, provider: { ...(r.provider as object), model: "SECRET model" } })), /provider .* differs/],
      [
        "asset",
        withLine(observationsText, 0, (r) => {
          const provider = r.provider as { provenance: { modelAsset: object } };
          return { ...r, provider: { ...provider, provenance: { ...provider.provenance, modelAsset: { ...provider.provenance.modelAsset, sha256: "SECRET" } } } };
        }),
        /provider .* differs/,
      ],
      ["output", withLine(observationsText, 0, ({ output: _output, ...rest }) => rest), /has no output/],
    ];
    for (const [, text, message] of cases) {
      const read = readRecordedObservations(manifest, text);
      expect(read).toMatchObject({ ok: false, error: expect.stringMatching(message) });
      if (!read.ok) expect(read.error).not.toMatch(/SECRET/);
    }
  });

  it("compares providers independently of key order", () => {
    const { manifest, observationsText } = syntheticClip(frames);
    const reordered = withLine(observationsText, 0, (r) => {
      const { provenance, model, id } = r.provider as Record<string, unknown>;
      return { ...r, provider: { provenance, model, id } };
    });
    expect(readRecordedObservations(manifest, reordered).ok).toBe(true);
  });
});
