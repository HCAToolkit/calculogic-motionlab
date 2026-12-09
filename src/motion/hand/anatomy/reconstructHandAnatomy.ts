import type { HandLandmarkObservation } from "../../../perception/observations/landmarkObservations";
import { cross, dot, isFiniteVec3, length, normalize, rejectFrom, scale, sub, vec3, type Vec3 } from "../../math/vector3.logic";
import {
  FINGER_NAMES,
  type FingerChain,
  type FingerName,
  type HandAnatomicalVec3,
  type HandAnatomyResult,
  type PalmFrame,
} from "./handAnatomy";
import { HAND_21 } from "./handLandmarkTopology";

/**
 * Degeneracy thresholds. Relative ones are fractions of the palm length, so
 * reconstruction is scale-invariant; the absolute one only rejects zero.
 */
export const ANATOMY_THRESHOLDS = {
  /** Smallest palm length (wrist to middle base) accepted, in observation units. */
  minPalmLength: 1e-6,
  /** Smallest palm width (index-to-little base, perpendicular to the distal axis), as a fraction of palm length. */
  minPalmWidthRatio: 0.2,
  /** Smallest finger segment, as a fraction of palm length. */
  minSegmentRatio: 0.05,
} as const;

/**
 * Builds HandAnatomy from the observation's world landmarks.
 *
 * Image landmarks are not used: their z is a model-relative depth on a
 * different scale from x and y, so angles measured from them are distorted.
 * An observation without world landmarks is degenerate here.
 *
 * Palm frame (in the observation's world space):
 *   distal  = normalize(middleBase - wrist)
 *   radial  = normalize((indexBase - littleBase) with its distal component removed)
 *   palmar  = distal x radial for a left hand, -(distal x radial) for a right hand.
 * The sign follows from MediaPipe's world axes (x right, y down, z away from
 * the camera, right-handed) with sides as the person's anatomical sides.
 */
export function reconstructHandAnatomy(observation: HandLandmarkObservation): HandAnatomyResult {
  const world = observation.world;
  if (!world) return degenerate({ code: "no-world-landmarks" });
  if (world.schema !== HAND_21.schema || world.points.length !== HAND_21.pointCount) {
    return degenerate({ code: "unexpected-schema", schema: world.schema, pointCount: world.points.length });
  }
  const points: Vec3[] = world.points.map((p) => vec3(p.x, p.y, p.z));
  const bad = points.findIndex((p) => !isFiniteVec3(p));
  if (bad >= 0) return degenerate({ code: "non-finite-landmark", landmark: bad });
  const at = (i: number): Vec3 => points[i]!;

  const wrist = at(HAND_21.wrist);
  const palmVector = sub(at(HAND_21.middleBase), wrist);
  const palmLength = length(palmVector);
  const distal = normalize(palmVector, ANATOMY_THRESHOLDS.minPalmLength);
  if (!distal) return degenerate({ code: "palm-collapsed" });

  const across = rejectFrom(sub(at(HAND_21.indexBase), at(HAND_21.littleBase)), distal);
  const radial = normalize(across, ANATOMY_THRESHOLDS.minPalmWidthRatio * palmLength);
  if (!radial) return degenerate({ code: "palm-collinear" });

  const distalCrossRadial = cross(distal, radial);
  const palmar = observation.side === "left" ? distalCrossRadial : scale(distalCrossRadial, -1);
  const palm: PalmFrame = { origin: wrist, distal, radial, palmar, palmLength };

  const toAnatomical = (v: Vec3): HandAnatomicalVec3 => vec3(dot(v, distal), dot(v, radial), dot(v, palmar));
  const minSegment = ANATOMY_THRESHOLDS.minSegmentRatio * palmLength;

  const fingers = {} as Record<FingerName, FingerChain>;
  for (const finger of FINGER_NAMES) {
    const landmarks = HAND_21.chains[finger];
    const segments: HandAnatomicalVec3[] = [];
    for (let s = 0; s < 3; s++) {
      const direction = normalize(sub(at(landmarks[s + 1]!), at(landmarks[s]!)), minSegment);
      if (!direction) return degenerate({ code: "segment-collapsed", finger, segment: s });
      segments.push(toAnatomical(direction));
    }
    fingers[finger] = { finger, landmarks, segments: [segments[0]!, segments[1]!, segments[2]!] };
  }

  return {
    status: "reconstructed",
    anatomy: {
      side: observation.side,
      frameIndex: observation.frameIndex,
      timestampMs: observation.timestampMs,
      basis: { landmarks: "world", reference: world.reference },
      palm,
      fingers,
    },
  };
}

const degenerate = (degeneracy: Extract<HandAnatomyResult, { status: "degenerate" }>["degeneracy"]): HandAnatomyResult => ({
  status: "degenerate",
  degeneracy,
});
