import { describe, expect, it } from "vitest";
import type { PipelineDelivery } from "../application/perceptionPipeline";
import { drawSnapshot } from "../diagnostics/drawObservations";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import { LandmarkMeasurer } from "../perception/landmarkMeasurements";
import type { LandmarkObservation, PerceptionFrame } from "../perception/observations/landmarkObservations";
import { makeFrame } from "../testSupport/fakes";
import { paintViewer, ViewerDisplay } from "./viewer-display.logic";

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
      // The face mesh on throughout: privacy must hold whatever overlays are drawn.
      overlays: { faceMesh: true },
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

/**
 * A visible drawing surface that models what its pixels show: the camera
 * image, the privacy screen colour, or nothing (transparent). Only whole-canvas
 * operations change it here; a region cover keeps "camera" (the face cover is
 * tested above), and resizing a canvas discards its pixels, as in browsers.
 */
function visibleSurface() {
  let width = 1280;
  let height = 720;
  const surface = { shows: "nothing" as "camera" | "screen" | "nothing" };
  const covers = (w: number, h: number) => w >= width && h >= height;
  const canvas = {
    get width() {
      return width;
    },
    set width(v: number) {
      width = v;
      surface.shows = "nothing";
    },
    get height() {
      return height;
    },
    set height(v: number) {
      height = v;
      surface.shows = "nothing";
    },
  };
  const ctx = {
    canvas,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    drawImage: (_s: unknown, _x: number, _y: number, w: number, h: number) => {
      if (covers(w, h)) surface.shows = "camera";
    },
    fillRect: (_x: number, _y: number, w: number, h: number) => {
      if (covers(w, h)) surface.shows = "screen";
    },
    clearRect: (_x: number, _y: number, w: number, h: number) => {
      if (covers(w, h)) surface.shows = "nothing";
    },
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    arc: () => {},
    fill: () => {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, surface };
}

describe("paintViewer on the visible surface", () => {
  const overlay = { overlays: { faceMesh: true }, selectedKey: null };
  const previewImage = {} as CanvasImageSource;

  function shownCamera() {
    const display = new ViewerDisplay({ copy: () => {}, clear: () => {} });
    const { ctx, surface } = visibleSurface();
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    paintViewer(ctx, display, previewImage, "off", overlay);
    expect(surface.shows).toBe("camera");
    return { display, ctx, surface };
  }

  it("removes a displayed camera image when a new source starts, before its first frame", () => {
    const { display, ctx, surface } = shownCamera();
    display.runStarted();
    paintViewer(ctx, display, previewImage, "off", overlay);
    expect(surface.shows).toBe("nothing");
  });

  it("covers the whole surface when landmarks-only is chosen with no snapshot to draw", () => {
    const { display, ctx, surface } = shownCamera();
    display.runStarted();
    paintViewer(ctx, display, previewImage, "landmarks-only", overlay);
    expect(surface.shows).toBe("screen");
  });

  it("covers a displayed image as soon as landmarks-only is chosen, without a new frame", () => {
    const { display, ctx, surface } = shownCamera();
    paintViewer(ctx, display, previewImage, "landmarks-only", overlay);
    expect(surface.shows).toBe("screen");
  });

  it("removes the image when the source stops and no frame ever follows", () => {
    const { display, ctx, surface } = shownCamera();
    display.runEnded();
    paintViewer(ctx, display, previewImage, "off", overlay);
    expect(surface.shows).not.toBe("camera");
  });
});

/**
 * Camera-image privacy and the face mesh overlay are independent choices: every
 * combination is painted, and only the mode decides camera pixels and the cover.
 */
describe("face mesh overlay with each camera image mode", () => {
  const previewImage = {} as CanvasImageSource;
  const FACE_POINT_RADIUS = 1; // drawObservations draws face points at radius 1, other points at 3

  /** Paints one frame with a face and records the sequence: image, covers (with their rectangles) and face points. */
  function paintCombination(mode: ViewerPrivacyMode, faceMesh: boolean) {
    const display = new ViewerDisplay({ copy: () => {}, clear: () => {} });
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    const sequence: string[] = [];
    const covers: number[][] = [];
    let facePoints = 0;
    const ctx = {
      canvas: { width: 1280, height: 720 },
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      drawImage: () => sequence.push("image"),
      fillRect: (x: number, y: number, w: number, h: number) => {
        covers.push([x, y, w, h]);
        sequence.push(w === 1280 && h === 720 ? "cover:full" : "cover:region");
      },
      clearRect: () => sequence.push("clear"),
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      arc: (_x: number, _y: number, radius: number) => {
        if (radius !== FACE_POINT_RADIUS) return;
        if (facePoints++ === 0) sequence.push("face mesh");
      },
      fill: () => {},
    } as unknown as CanvasRenderingContext2D;
    paintViewer(ctx, display, previewImage, mode, { overlays: { faceMesh }, selectedKey: null });
    return { sequence, covers, facePoints };
  }

  const COMBINATIONS = [
    ["landmarks-only", false, ["cover:full"]],
    ["landmarks-only", true, ["cover:full", "face mesh"]],
    ["face-cover", false, ["image", "cover:region"]],
    ["face-cover", true, ["image", "cover:region", "face mesh"]],
    ["off", false, ["image"]],
    ["off", true, ["image", "face mesh"]],
  ] as const;

  it.each(COMBINATIONS)("%s with the face mesh %s paints %j", (mode, faceMesh, expected) => {
    const { sequence, facePoints } = paintCombination(mode, faceMesh);
    expect(sequence).toEqual(expected);
    expect(facePoints).toBe(faceMesh ? MESH.length : 0);
  });

  it("never paints camera pixels in landmarks-only mode, with or without the face mesh", () => {
    for (const faceMesh of [false, true]) {
      expect(paintCombination("landmarks-only", faceMesh).sequence).not.toContain("image");
    }
  });

  it("places the face cover from the face observation whether or not the face mesh is drawn", () => {
    const hidden = paintCombination("face-cover", false);
    const shown = paintCombination("face-cover", true);
    expect(hidden.covers).toHaveLength(1);
    expect(hidden.covers).toEqual(shown.covers);
    // The display's cover is the face-basis region privacy-screen computes, independent of overlays.
    const display = new ViewerDisplay({ copy: () => {}, clear: () => {} });
    display.runStarted();
    display.delivered(delivery(0, [FACE]));
    expect(display.next("face-cover")!.cover).toMatchObject({ kind: "region", basis: "face" });
  });
});
