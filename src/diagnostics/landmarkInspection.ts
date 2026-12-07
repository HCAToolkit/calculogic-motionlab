/**
 * Turns one pipeline result into inspectable rows, keeping model-reported
 * signals and app-calculated measurements visibly separate.
 */

import type { PipelineSnapshot } from "../application/perceptionPipeline";
import { observationKey, type LandmarkObservation } from "../perception/observations/landmarkObservations";
import { pointName } from "../perception/observations/landmarkSchemas";
import type { PointMeasurement } from "../perception/landmarkMeasurements";

export interface LandmarkRow {
  readonly index: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly model: { readonly visibility?: number; readonly presence?: number };
  readonly calculated: PointMeasurement | null;
}

export interface ObservationSection {
  readonly key: string;
  readonly title: string;
  readonly observation: LandmarkObservation;
  /** Which model signals this observation carries at all. */
  readonly modelSignals: readonly ("visibility" | "presence")[];
  readonly calculated: { readonly inFrameRatio: number; readonly meanDisplacement: number | null } | null;
  readonly rows: readonly LandmarkRow[];
}

function titleOf(observation: LandmarkObservation): string {
  if (observation.kind === "hand") return `${observation.side === "left" ? "Left" : "Right"} hand`;
  return observation.kind === "body" ? "Body" : "Face";
}

export function inspectSnapshot(result: PipelineSnapshot): ObservationSection[] {
  return result.perception.observations.map((observation) => {
    const key = observationKey(observation);
    const measured = result.measurements.get(key) ?? null;
    const points = observation.image.points;
    const modelSignals = (["visibility", "presence"] as const).filter((signal) =>
      points.some((p) => p.model[signal] !== undefined),
    );
    return {
      key,
      title: titleOf(observation),
      observation,
      modelSignals,
      calculated: measured
        ? { inFrameRatio: measured.inFrameRatio, meanDisplacement: measured.meanDisplacement }
        : null,
      rows: points.map((p, index) => ({
        index,
        name: pointName(observation.image.schema, index),
        x: p.x,
        y: p.y,
        z: p.z,
        model: p.model,
        calculated: measured?.points[index] ?? null,
      })),
    };
  });
}

/** The provider's original output with long landmark arrays shortened, for on-screen reading. */
export function summarizeSourceOutput(output: unknown, keepPoints = 3): string {
  return JSON.stringify(
    output,
    (_key, value: unknown) => {
      if (Array.isArray(value) && value.length > keepPoints && typeof value[0] === "object" && value[0] && "x" in value[0]) {
        return [...value.slice(0, keepPoints), `… ${value.length - keepPoints} more landmarks`];
      }
      if (typeof value === "number") return Math.round(value * 10000) / 10000;
      return value;
    },
    2,
  );
}
