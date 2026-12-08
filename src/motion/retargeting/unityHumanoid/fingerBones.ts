/**
 * Unity HumanBodyBones names for finger bones: the bone vocabulary VMC uses.
 * Pure data with no dependencies, shared by retargeting and by the VMC bridge's
 * allowlist (the bridge accepts finger bones and nothing else).
 */

import type { BodySide } from "../../../perception/observations/landmarkObservations";
import type { FingerName } from "../../hand/anatomy/handAnatomy";

const FINGER_PART: Readonly<Record<FingerName, string>> = {
  thumb: "Thumb",
  index: "Index",
  middle: "Middle",
  ring: "Ring",
  little: "Little",
};

const SEGMENT_PART = ["Proximal", "Intermediate", "Distal"] as const;

/** e.g. ("left", "index", 0) -> "LeftIndexProximal". Unity's thumb Proximal is the CMC-driven metacarpal. */
export function unityFingerBoneName(side: BodySide, finger: FingerName, joint: 0 | 1 | 2): string {
  return `${side === "left" ? "Left" : "Right"}${FINGER_PART[finger]}${SEGMENT_PART[joint]}`;
}

/** All 30 finger bones. */
export const UNITY_FINGER_BONES: ReadonlySet<string> = new Set(
  (["left", "right"] as const).flatMap((side) =>
    (Object.keys(FINGER_PART) as FingerName[]).flatMap((finger) =>
      ([0, 1, 2] as const).map((joint) => unityFingerBoneName(side, finger, joint)),
    ),
  ),
);
