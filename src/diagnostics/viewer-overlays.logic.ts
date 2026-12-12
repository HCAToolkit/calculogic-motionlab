import type { LandmarkObservation } from "../perception/observations/landmarkObservations";

/**
 * Diagnostic overlays the landmark viewer can show or hide, each on its own and
 * independently of camera-image privacy (docs/ARCHITECTURE.md, "Viewer privacy
 * screen"). Visibility decides which observations are drawn, never which camera
 * pixels are, and never what the privacy cover is placed from.
 */

/** The overlays that are controlled independently. A new overlay is a new entry here. */
export interface OverlayVisibility {
  /** The face mesh: the facial landmarks. */
  readonly faceMesh: boolean;
}

export type DiagnosticOverlay = keyof OverlayVisibility;

/** Every overlay hidden: with the camera image hidden, the safest default. */
export const DEFAULT_OVERLAY_VISIBILITY: OverlayVisibility = { faceMesh: false };

/** The overlay an observation is drawn under; null when it is always drawn. */
export function overlayOf(observation: LandmarkObservation): DiagnosticOverlay | null {
  return observation.kind === "face" ? "faceMesh" : null;
}

/** Whether the viewer draws an observation under `visibility`. */
export function isObservationShown(observation: LandmarkObservation, visibility: OverlayVisibility): boolean {
  const overlay = overlayOf(observation);
  return overlay === null || visibility[overlay];
}
