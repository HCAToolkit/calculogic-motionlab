import type { PipelineDelivery, PipelineSnapshot, RunObserver } from "../application/perceptionPipeline";
import { frameInfoOf, type CapturedFrame } from "../capture/capturedFrame";
import { drawBlank, drawSnapshot } from "../diagnostics/drawObservations";
import { privacyCoverFor, type PrivacyCover, type ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import type { OverlayVisibility } from "../diagnostics/viewer-overlays.logic";

/** Where the viewer keeps its copy of the latest frame's pixels. */
export interface PreviewStore {
  /** Copies the frame's pixels; called only during delivery, while the image is valid. */
  copy(frame: CapturedFrame): void;
  /** Discards the copied pixels. */
  clear(): void;
}

/** What the viewer draws for one animation frame. */
export interface ViewerDraw {
  readonly snapshot: PipelineSnapshot;
  /** Whether the copied pixels belong to `snapshot` and may be drawn (subject to `cover`). */
  readonly image: boolean;
  /** What to cover; null when nothing is covered. Computed for `snapshot` in the mode asked for, from all its observations, whatever overlays are drawn. */
  readonly cover: PrivacyCover | null;
}

/**
 * The landmark viewer's retained display state, kept apart from canvas and
 * React so its lifecycle rules can be tested (docs/ARCHITECTURE.md, "Viewer
 * privacy screen"):
 * - the copied pixels and the snapshot they belong to change together, during delivery;
 * - the cover is computed at draw time, for the snapshot drawn and the mode then
 *   selected, so changing the mode takes effect on the next draw, including
 *   for a frame already shown;
 * - at a source boundary (run started or ended) the copied pixels are
 *   discarded, so a stopped or previous source's image is never drawn again,
 *   whatever the mode.
 */
export class ViewerDisplay implements RunObserver {
  private pending: PipelineSnapshot | null = null;
  private shown: PipelineSnapshot | null = null;
  private imageCurrent = false;

  constructor(private readonly preview: PreviewStore) {}

  delivered({ frame, perception, measurements }: PipelineDelivery): void {
    this.preview.copy(frame);
    this.pending = { frame: frameInfoOf(frame), perception, measurements };
    this.imageCurrent = true;
  }

  runStarted(): void {
    this.pending = null;
    this.shown = null;
    this.dropImage();
  }

  /** Keeps the last landmarks on screen, without their image. */
  runEnded(): void {
    if (this.pending) this.shown = this.pending;
    this.pending = null;
    this.dropImage();
  }

  /** What to draw now, in `mode`; null before the first frame of a run. */
  next(mode: ViewerPrivacyMode): ViewerDraw | null {
    if (this.pending) {
      this.shown = this.pending;
      this.pending = null;
    }
    if (!this.shown) return null;
    const { frame, perception } = this.shown;
    return {
      snapshot: this.shown,
      image: this.imageCurrent,
      cover: privacyCoverFor(mode, perception.observations, frame.width, frame.height),
    };
  }

  private dropImage(): void {
    this.imageCurrent = false;
    this.preview.clear();
  }
}

/** Overlay choices that are not about privacy: they decide what is drawn over the image, never the image or its cover. */
export interface ViewerOverlay {
  readonly overlays: OverlayVisibility;
  readonly selectedKey: string | null;
}

/**
 * Paints the visible canvas from `display` in `mode`. Every call replaces the
 * whole canvas: with the current snapshot when there is one, otherwise with a
 * blank (drawBlank), so pixels from a stopped or previous source, or from a
 * less protective mode, never stay visible because nothing new arrived.
 * LandmarkViewer calls it on every animation frame and, without waiting for
 * one, at each run boundary and each mode change.
 */
export function paintViewer(
  ctx: CanvasRenderingContext2D,
  display: ViewerDisplay,
  preview: CanvasImageSource,
  mode: ViewerPrivacyMode,
  overlay: ViewerOverlay,
): void {
  const next = display.next(mode);
  if (!next) {
    drawBlank(ctx, mode);
    return;
  }
  const { snapshot } = next;
  const canvas = ctx.canvas;
  if (canvas.width !== snapshot.frame.width || canvas.height !== snapshot.frame.height) {
    canvas.width = snapshot.frame.width;
    canvas.height = snapshot.frame.height;
  }
  drawSnapshot(ctx, next.image ? preview : null, snapshot, { ...overlay, privacy: next.cover });
}
