import type { PipelineResult } from "../application/perceptionPipeline";
import { observationKey, type LandmarkObservation } from "../perception/observations/landmarkObservations";
import { LANDMARK_SCHEMAS } from "../perception/observations/landmarkSchemas";

export interface OverlayOptions {
  readonly showFace: boolean;
  readonly selectedKey: string | null;
}

const COLORS: Record<string, string> = {
  body: "#4fc3f7",
  "hand:left": "#ffb74d",
  "hand:right": "#ba68c8",
  face: "#81c784",
};

/**
 * Draws the frame and its observations. Point opacity follows the model's
 * visibility where the model reports one; points the app calculates as
 * off-image are drawn hollow.
 */
export function drawResult(ctx: CanvasRenderingContext2D, result: PipelineResult, options: OverlayOptions): void {
  const { width, height } = ctx.canvas;
  try {
    ctx.drawImage(result.frame.image, 0, 0, width, height);
  } catch {
    // The frame image may already be released (end of replay); keep the overlay.
    ctx.clearRect(0, 0, width, height);
  }

  for (const observation of result.perception.observations) {
    if (observation.kind === "face" && !options.showFace) continue;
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
