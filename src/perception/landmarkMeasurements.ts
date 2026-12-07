/**
 * Measurements this app *calculates* from observations, kept separate from
 * what models report (ModelReportedSignals). Displayed with a "calc" label.
 *
 * These are diagnostic measurements, not reliability verdicts. A large
 * displacement may be a tracking jump or simply a fast intentional movement
 * (a snap, a wave); telling those apart needs more context (velocity history,
 * cross-source agreement) and belongs to a later reliability layer that
 * consumes these measurements.
 *
 * - inFrame: is the point inside the image?
 * - displacement: image-normalized distance moved since the previous frame
 *   of the same observed thing.
 */

import {
  observationKey,
  type LandmarkObservation,
  type PerceptionFrame,
} from "./observations/landmarkObservations";

export interface PointMeasurement {
  readonly inFrame: boolean;
  /** null when there is no previous observation to compare against. */
  readonly displacement: number | null;
}

export interface ObservationMeasurements {
  readonly key: string;
  readonly points: readonly PointMeasurement[];
  readonly inFrameRatio: number;
  readonly meanDisplacement: number | null;
}

export type FrameMeasurements = ReadonlyMap<string, ObservationMeasurements>;

function measureObservation(current: LandmarkObservation, previous: LandmarkObservation | undefined): ObservationMeasurements {
  const prevPoints = previous?.image.points;
  let inFrameCount = 0;
  let displacementSum = 0;
  let displacementCount = 0;

  const points = current.image.points.map((p, i): PointMeasurement => {
    const inFrame = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
    if (inFrame) inFrameCount++;
    const prev = prevPoints?.[i];
    const displacement = prev ? Math.hypot(p.x - prev.x, p.y - prev.y) : null;
    if (displacement !== null) {
      displacementSum += displacement;
      displacementCount++;
    }
    return { inFrame, displacement };
  });

  return {
    key: observationKey(current),
    points,
    inFrameRatio: points.length ? inFrameCount / points.length : 0,
    meanDisplacement: displacementCount ? displacementSum / displacementCount : null,
  };
}

/** Stateful only in remembering the previous frame; reset it when the source changes. */
export class LandmarkMeasurer {
  private previous = new Map<string, LandmarkObservation>();

  measure(frame: PerceptionFrame): FrameMeasurements {
    const result = new Map<string, ObservationMeasurements>();
    const next = new Map<string, LandmarkObservation>();
    for (const observation of frame.observations) {
      const key = observationKey(observation);
      result.set(key, measureObservation(observation, this.previous.get(key)));
      next.set(key, observation);
    }
    this.previous = next;
    return result;
  }

  reset(): void {
    this.previous.clear();
  }
}
