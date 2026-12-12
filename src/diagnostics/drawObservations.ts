import type { PipelineSnapshot } from "../application/perceptionPipeline";
import { observationKey, type LandmarkObservation } from "../perception/observations/landmarkObservations";
import { LANDMARK_SCHEMAS } from "../perception/observations/landmarkSchemas";
import type { PrivacyCover, ViewerPrivacyMode } from "./privacy-screen.logic";
import { isObservationShown, type OverlayVisibility } from "./viewer-overlays.logic";

export interface OverlayOptions {
  /** Which diagnostic overlays are drawn (see viewer-overlays.logic.ts). Independent of `privacy`. */
  readonly overlays: OverlayVisibility;
  readonly selectedKey: string | null;
  /** What to cover (see privacy-screen.logic.ts); null when nothing is covered. */
  readonly privacy: PrivacyCover | null;
}

const SCREEN_COLOR = "#202020";

const COLORS: Record<string, string> = {
  body: "#4fc3f7",
  "hand:left": "#ffb74d",
  "hand:right": "#ba68c8",
  face: "#81c784",
};

/**
 * Blanks the whole canvas when there is nothing to draw: before a run's
 * first frame, or after a source boundary dropped the snapshot. Every pixel
 * is replaced, so no earlier camera image stays visible. In the covering
 * modes the canvas shows the privacy screen colour; with the image shown it is
 * cleared.
 */
export function drawBlank(ctx: CanvasRenderingContext2D, mode: ViewerPrivacyMode): void {
  const { width, height } = ctx.canvas;
  if (mode === "off") {
    ctx.clearRect(0, 0, width, height);
    return;
  }
  ctx.fillStyle = SCREEN_COLOR;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Draws a frame preview and the observations made on that same frame. The
 * preview is drawn only when `preview` is given and the cover isn't full; a
 * region cover is filled after the image, in the same call. Point
 * opacity follows the model's visibility where the model reports one; points
 * the app measured as off-image are drawn hollow.
 */
export function drawSnapshot(
  ctx: CanvasRenderingContext2D,
  preview: CanvasImageSource | null,
  result: PipelineSnapshot,
  options: OverlayOptions,
): void {
  const { width, height } = ctx.canvas;
  const privacy = options.privacy;
  if (privacy?.kind === "full") {
    // The image is not drawn at all.
    ctx.fillStyle = SCREEN_COLOR;
    ctx.fillRect(0, 0, width, height);
  } else {
    if (preview) ctx.drawImage(preview, 0, 0, width, height);
    else ctx.clearRect(0, 0, width, height);
    if (privacy) {
      const { rect } = privacy;
      ctx.fillStyle = SCREEN_COLOR;
      ctx.fillRect(rect.x * width, rect.y * height, rect.width * width, rect.height * height);
    }
  }

  for (const observation of result.perception.observations) {
    // Overlays draw landmarks only: the camera image and its cover are already decided above.
    if (!isObservationShown(observation, options.overlays)) continue;
    const key = observationKey(observation);
    const dimmed = options.selectedKey !== null && options.selectedKey !== key;
    drawObservation(ctx, observation, COLORS[key] ?? "#fff", dimmed, result.measurements.get(key)?.points);
  }
}

function drawObservation(
  ctx: CanvasRenderingContext2D,
  observation: LandmarkObservation,
  color: string,
  dimmed: boolean,
  measured: readonly { inFrame: boolean }[] | undefined,
): void {
  const { width, height } = ctx.canvas;
  const points = observation.image.points;
  const schema = LANDMARK_SCHEMAS[observation.image.schema];
  const baseAlpha = dimmed ? 0.25 : 1;
  const radius = observation.kind === "face" ? 1 : 3;

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (const [a, b] of schema.connections) {
    const p = points[a];
    const q = points[b];
    if (!p || !q) continue;
    ctx.globalAlpha = baseAlpha * Math.min(p.model.visibility ?? 1, q.model.visibility ?? 1);
    ctx.beginPath();
    ctx.moveTo(p.x * width, p.y * height);
    ctx.lineTo(q.x * width, q.y * height);
    ctx.stroke();
  }

  ctx.fillStyle = color;
  points.forEach((p, i) => {
    ctx.globalAlpha = baseAlpha * (p.model.visibility ?? 1);
    ctx.beginPath();
    ctx.arc(p.x * width, p.y * height, radius, 0, Math.PI * 2);
    if (measured?.[i]?.inFrame === false) ctx.stroke();
    else ctx.fill();
  });
  ctx.globalAlpha = 1;
}
