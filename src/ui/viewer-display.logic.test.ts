import { describe, expect, it } from "vitest";
import type { PipelineDelivery } from "../application/perceptionPipeline";
import { drawSnapshot } from "../diagnostics/drawObservations";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import { LandmarkMeasurer } from "../perception/landmarkMeasurements";
import type { LandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";
import { makeFrame } from "../testSupport/fakes";
import { ViewerDisplay } from "./viewer-display.logic";

const provider = { id: "test", model: "test" };
const MESH = Array.from({ length: 478 }, (_, i) => {
  const a = (i / 478) * Math.PI * 2;
  return { x: 0.5 + 0.05 * Math.cos(a), y: 0.36 + 0.07 * Math.sin(a), z: 0, model: {} };
});
const FACE: LandmarkObservation = {
  kind: "face",
  provider,
  frameIndex: 0,
  timestampMs: 0,
  image: { schema: "mediapipe.face-478", reference: { space: "image-normalized" }, points: MESH },
};

function delivery(index: number, observations: LandmarkObservation[]): PipelineDelivery {
  const frame = makeFrame(index, { width: 1280, height: 720 });
  const perception = { frameIndex: index, timestampMs: frame.timestampMs, inferenceMs: 1, observations } as unknown as PerceptionFrame;
  return { frame, perception, measurements: new LandmarkMeasurer().measure(perception) };
}

/** Records what the viewer paints; only the calls drawSnapshot makes. */
function recordingContext() {
  const calls: string[] = [];
  const ctx = {
    canvas: { width: 1280, height: 720 },
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    drawImage: () => calls.push("image"),
    fillRect: (_x: number, _y: number, w: number, h: number) => calls.push(w === 1280 && h === 720 ? "cover:full" : "cover:region"),
    clearRect: () => calls.push("clear"),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    arc: () => {},
    fill: () => {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function setup() {
  const preview = { copies: 0, clears: 0 };
  const display = new ViewerDisplay({ copy: () => void preview.copies++, clear: () => void preview.clears++ });
  /** Draws what the viewer would draw now, as LandmarkViewer does, and returns the painted calls. */
  const paint = (mode: ViewerPrivacyMode) => {
    const next = display.next(mode);
    if (!next) return null;
    const { ctx, calls } = recordingContext();
    drawSnapshot(ctx, next.image ? ({} as CanvasImageSource) : null, next.snapshot, {
      showFace: true,
      selectedKey: null,
      privacy: next.cover,
    });
    return calls;
  };
  return { display, preview, paint };
}

describe("ViewerDisplay with drawSnapshot", () => {
  it("never paints camera pixels in landmarks-only mode", () => {
    const { display, paint } = setup();
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    expect(paint("landmarks-only")).toEqual(["cover:full"]);
  });

  it("in face-cover mode paints the image and then its cover, or no image without a reliable face", () => {
    const { display, paint } = setup();
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    expect(paint("face-cover")).toEqual(["image", "cover:region"]);
    display.delivered(delivery(1, []));
    expect(paint("face-cover")).toEqual(["cover:full"]);
  });

  it("applies a mode change to a frame already shown", () => {
    const { display, paint } = setup();
    display.runStarted();
    display.delivered(delivery(0, []));
    expect(paint("off")).toEqual(["image"]);
    expect(paint("face-cover")).toEqual(["cover:full"]);
    expect(paint("landmarks-only")).toEqual(["cover:full"]);
  });

  it("discards the image when the source stops, so no mode draws it again", () => {
    const { display, preview, paint } = setup();
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    expect(paint("off")).toEqual(["image"]);
    display.runEnded();
    expect(preview.clears).toBe(2);
    for (const mode of ["off", "face-cover", "landmarks-only"] as const) {
      expect(paint(mode)).not.toContain("image");
    }
  });

  it("keeps the last landmarks of a stopped source even if they were never drawn, without the image", () => {
    const { display, paint } = setup();
    display.runStarted();
    display.delivered(delivery(0, []));
    display.runEnded();
    expect(paint("off")).toEqual(["clear"]);
  });

  it("drops the previous source's snapshot when a new source starts", () => {
    const { display, paint } = setup();
    display.runStarted();
    display.delivered(delivery(5, [FACE]));
    display.runEnded();
    display.runStarted();
    expect(paint("off")).toBeNull();
    display.delivered(delivery(0, []));
    expect(paint("off")).toEqual(["image"]);
  });
});
