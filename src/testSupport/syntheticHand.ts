import { DISTAL, FINGER_NAMES, RADIAL, type FingerName } from "../motion/hand/anatomy/handAnatomy";
import { HAND_21 } from "../motion/hand/anatomy/handLandmarkTopology";
import { SOLVER_ASSUMPTIONS } from "../motion/hand/solvers/solveHandPose";
import { fromAxisAngle, fromTwoVectors, multiply, rotate, IDENTITY_QUAT, type Quat } from "../motion/math/quaternion.logic";
import { add, cross, normalize, scale, vec3, type Vec3 } from "../motion/math/vector3.logic";
import type { BodySide, HandLandmarkObservation, LandmarkPoint, ProviderRef } from "../perception/observations/landmarkObservations";
import type { HolisticSourceOutput } from "../perception/providers/mediapipe/holistic/holisticSourceOutput";
import type { ClipManifest } from "../recording/clipFormat";

/**
 * Deterministic synthetic hands for solver tests. A pose is described in
 * anatomical terms (degrees), built by forward kinematics in hand anatomical
 * space, then placed in MediaPipe world space for either side, with any
 * whole-hand rotation, translation and scale.
 */

export interface FingerPose {
  readonly mcpFlexion: number;
  readonly mcpAbduction: number;
  readonly pipFlexion: number;
  readonly dipFlexion: number;
}

/** Thumb: target direction of each segment in its parent's frame (anatomical components). */
export type ThumbPose = readonly [Vec3, Vec3, Vec3];

export interface HandPose {
  readonly thumb: ThumbPose;
  readonly fingers: Readonly<Record<Exclude<FingerName, "thumb">, FingerPose>>;
}

const deg = (d: number) => (d * Math.PI) / 180;
const REST = SOLVER_ASSUMPTIONS.thumbRestDirection;

export const straightFinger: FingerPose = { mcpFlexion: 0, mcpAbduction: 0, pipFlexion: 0, dipFlexion: 0 };
export const curledFinger: FingerPose = { mcpFlexion: 80, mcpAbduction: 0, pipFlexion: 100, dipFlexion: 60 };

const everyFinger = (pose: FingerPose) => ({ index: pose, middle: pose, ring: pose, little: pose });

export const POSES = {
  flat: { thumb: [REST, REST, REST], fingers: everyFinger(straightFinger) },
  fist: {
    thumb: [normalize(vec3(0.8, 0.3, 0.5))!, normalize(vec3(0.5, -0.4, 0.6))!, normalize(vec3(0.7, -0.3, 0.4))!],
    fingers: everyFinger(curledFinger),
  },
  pointing: {
    thumb: [normalize(vec3(0.8, 0.3, 0.5))!, normalize(vec3(0.5, -0.4, 0.6))!, REST],
    fingers: { ...everyFinger(curledFinger), index: straightFinger },
  },
  spread: {
    thumb: [normalize(vec3(0.5, 1, 0))!, REST, REST],
    fingers: {
      index: { ...straightFinger, mcpAbduction: 15 },
      middle: straightFinger,
      ring: { ...straightFinger, mcpAbduction: -10 },
      little: { ...straightFinger, mcpAbduction: -20 },
    },
  },
  thumbOpposition: {
    // Thumb swung across the palm toward the little finger.
    thumb: [normalize(vec3(0.6, -0.2, 0.9))!, normalize(vec3(0.8, -0.5, 0.3))!, normalize(vec3(0.9, -0.2, 0.3))!],
    fingers: everyFinger(straightFinger),
  },
} satisfies Record<string, HandPose>;

/** Base joint positions in anatomical space (metres). The middle base lies exactly on the distal axis. */
const BASES: Readonly<Record<FingerName, Vec3>> = {
  thumb: vec3(0.025, 0.03, 0.01),
  index: vec3(0.09, 0.025, 0),
  middle: vec3(0.095, 0, 0),
  ring: vec3(0.088, -0.02, 0),
  little: vec3(0.08, -0.04, 0),
};

const LENGTHS: Readonly<Record<FingerName, readonly [number, number, number]>> = {
  thumb: [0.04, 0.032, 0.025],
  index: [0.045, 0.025, 0.02],
  middle: [0.05, 0.03, 0.022],
  ring: [0.047, 0.028, 0.021],
  little: [0.035, 0.02, 0.018],
};

/** Joint rotations (parent-relative, anatomical space) that the pose describes. */
export function poseRotations(pose: HandPose): Record<FingerName, readonly [Quat, Quat, Quat]> {
  const out = {} as Record<FingerName, readonly [Quat, Quat, Quat]>;
  const hinge = (degrees: number) => fromAxisAngle(scale(RADIAL, -1), deg(degrees));
  for (const finger of FINGER_NAMES) {
    if (finger === "thumb") {
      const [a, b, c] = pose.thumb;
      out.thumb = [fromTwoVectors(REST, a), fromTwoVectors(REST, b), fromTwoVectors(REST, c)];
      continue;
    }
    const f = pose.fingers[finger];
    const flex = deg(f.mcpFlexion);
    const abd = deg(f.mcpAbduction);
    const direction = vec3(Math.cos(abd) * Math.cos(flex), Math.sin(abd), Math.cos(abd) * Math.sin(flex));
    out[finger] = [fromTwoVectors(DISTAL, direction), hinge(f.pipFlexion), hinge(f.dipFlexion)];
  }
  return out;
}

/** The 21 points in anatomical space. */
export function anatomicalPoints(pose: HandPose): Vec3[] {
  const points: Vec3[] = new Array(HAND_21.pointCount);
  points[HAND_21.wrist] = vec3(0, 0, 0);
  const rotations = poseRotations(pose);
  for (const finger of FINGER_NAMES) {
    const rest = finger === "thumb" ? REST : DISTAL;
    const chain = HAND_21.chains[finger];
    let position = BASES[finger];
    let orientation: Quat = IDENTITY_QUAT;
    points[chain[0]] = position;
    for (let s = 0; s < 3; s++) {
      orientation = multiply(orientation, rotations[finger][s]!);
      position = add(position, scale(rotate(orientation, rest), LENGTHS[finger][s]!));
      points[chain[s + 1]!] = position;
    }
  }
  return points;
}

export interface Placement {
  /** Whole-hand rotation applied in world space. */
  readonly rotation?: Quat;
  readonly translation?: Vec3;
  readonly scale?: number;
}

/**
 * World axes of the anatomical basis for a hand held up, palm toward the
 * camera, in MediaPipe world space (x right, y down, z away from the camera).
 * The person's right thumb appears on the image's right (+x).
 */
export function worldBasis(side: BodySide): { distal: Vec3; radial: Vec3; palmar: Vec3 } {
  const distal = vec3(0, -1, 0);
  const radial = side === "right" ? vec3(1, 0, 0) : vec3(-1, 0, 0);
  const dxr = cross(distal, radial);
  return { distal, radial, palmar: side === "left" ? dxr : scale(dxr, -1) };
}

export function placeInWorld(points: readonly Vec3[], side: BodySide, placement: Placement = {}): Vec3[] {
  const basis = worldBasis(side);
  const rotation = placement.rotation ?? IDENTITY_QUAT;
  const s = placement.scale ?? 1;
  const t = placement.translation ?? vec3(0, 0, 0);
  return points.map((p) => {
    const world = add(add(scale(basis.distal, p.x), scale(basis.radial, p.y)), scale(basis.palmar, p.z));
    return add(scale(rotate(rotation, world), s), t);
  });
}

const toPoint = (v: Vec3): LandmarkPoint => ({ x: v.x, y: v.y, z: v.z, model: {} });

export function handObservation(
  side: BodySide,
  pose: HandPose,
  placement: Placement = {},
  overrides: Partial<HandLandmarkObservation> = {},
): HandLandmarkObservation {
  const world = placeInWorld(anatomicalPoints(pose), side, placement);
  return {
    kind: "hand",
    provider: { id: "synthetic", model: "synthetic hand" },
    frameIndex: 0,
    timestampMs: 0,
    side,
    sideAssignment: "provider-structural",
    image: { schema: "mediapipe.hand-21", reference: { space: "image-normalized" }, points: world.map(toPoint) },
    world: { schema: "mediapipe.hand-21", reference: { space: "world-metric", origin: "synthetic" }, points: world.map(toPoint) },
    ...overrides,
  };
}

/** Replace world landmarks, e.g. to make some coincide. */
export function withWorldPoints(observation: HandLandmarkObservation, edit: (points: Vec3[]) => Vec3[]): HandLandmarkObservation {
  const points = edit(observation.world!.points.map((p) => vec3(p.x, p.y, p.z)));
  return { ...observation, world: { ...observation.world!, points: points.map(toPoint) } };
}

// ---- Synthetic recorded clips (offline analysis tests, issue #33) ----------

/** A hand curled part way from flat (0) to a fist's fingers (1), for synthetic motion. */
export function curledBy(amount: number): HandPose {
  const finger: FingerPose = {
    mcpFlexion: curledFinger.mcpFlexion * amount,
    mcpAbduction: 0,
    pipFlexion: curledFinger.pipFlexion * amount,
    dipFlexion: curledFinger.dipFlexion * amount,
  };
  return { thumb: POSES.flat.thumb, fingers: everyFinger(finger) };
}

/** Holistic's recorded payload for synthetic hands: empty lists where nothing was detected. */
export function syntheticHolisticOutput(hands: { readonly left?: HandPose; readonly right?: HandPose }): HolisticSourceOutput {
  const landmarks = (side: BodySide, pose: HandPose | undefined) =>
    pose ? [placeInWorld(anatomicalPoints(pose), side).map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: 0 }))] : [];
  return {
    faceLandmarks: [],
    faceBlendshapes: [],
    poseLandmarks: [],
    poseWorldLandmarks: [],
    leftHandLandmarks: landmarks("left", hands.left),
    leftHandWorldLandmarks: landmarks("left", hands.left),
    rightHandLandmarks: landmarks("right", hands.right),
    rightHandWorldLandmarks: landmarks("right", hands.right),
  };
}

/** The provider a synthetic recording names: shaped like a real recording's, with placeholder asset values. */
export const SYNTHETIC_RECORDING_PROVIDER: ProviderRef = {
  id: "mediapipe.holistic",
  model: "holistic_landmarker float16 v1 (GPU)",
  provenance: {
    runtime: { name: "@mediapipe/tasks-vision", version: "1.3.0" },
    modelAsset: { url: "https://example.invalid/holistic.task", sha256: "a".repeat(64), byteLength: 1, verification: "verified", expectedSha256: "a".repeat(64) },
    configuration: { delegate: "GPU", runningMode: "VIDEO", outputFaceBlendshapes: false, outputPoseSegmentationMasks: false },
  },
};

export interface SyntheticClipFrame {
  readonly timestampMs: number;
  readonly left?: HandPose;
  readonly right?: HandPose;
  readonly sourceMissedBefore?: number;
  readonly recorderSkippedBefore?: number;
}

/**
 * 40 frames of left-hand motion with a short dropout (held), a long one
 * (released), a right hand for part of it, and one source miss.
 */
export const SYNTHETIC_MOTION_SCRIPT: readonly SyntheticClipFrame[] = Array.from({ length: 40 }, (_, i) => ({
  timestampMs: 100 + i * 66 + (i >= 5 ? 66 : 0),
  ...((i >= 15 && i <= 16) || (i >= 30 && i <= 38) ? {} : { left: curledBy(0.5 + 0.4 * Math.sin(i / 3)) }),
  ...(i >= 10 && i <= 20 ? { right: POSES.fist } : {}),
  ...(i === 5 ? { sourceMissedBefore: 1 } : {}),
}));

/**
 * A recorded clip's manifest and observation lines, as the recorder writes
 * them, for synthetic frames. Lines end in a line feed; `trailingLines` are
 * appended after the committed ones (for example from abandoned frames).
 */
export function syntheticClip(
  frames: readonly SyntheticClipFrame[],
  options: { readonly partialAt?: number; readonly trailingLines?: readonly string[]; readonly framesAbandoned?: number } = {},
): { manifest: ClipManifest; manifestText: string; observationsText: string } {
  const entries = frames.map((frame, index) => ({
    index,
    timestampMs: frame.timestampMs,
    file: `frames/${String(index).padStart(6, "0")}.jpg`,
    timing: { basis: "source-capture" as const, sourceCaptureOffsetMs: frame.timestampMs, arrivalOffsetMs: frame.timestampMs + 2 },
    sourceMissedBefore: frame.sourceMissedBefore ?? 0,
    recorderSkippedBefore: frame.recorderSkippedBefore ?? 0,
  }));
  const sum = (key: "sourceMissedBefore" | "recorderSkippedBefore") => entries.reduce((total, entry) => total + entry[key], 0);
  const manifest: ClipManifest = {
    format: "calculogic-motionlab.clip",
    version: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    source: { kind: "camera", width: 640, height: 360 },
    frameEncoding: { mimeType: "image/jpeg", quality: 0.92 },
    rawObservations: { file: "raw-observations.jsonl", provider: SYNTHETIC_RECORDING_PROVIDER, sourceFormat: "mediapipe.holistic-landmarker-result/v1" },
    ...(options.partialAt !== undefined
      ? { status: "partial" as const, failure: { operation: "close-image" as const, frameIndex: options.partialAt, name: "InvalidStateError", message: "synthetic" } }
      : { status: "complete" as const }),
    capture: {
      framesSkipped: sum("recorderSkippedBefore"),
      sourceFramesMissed: sum("sourceMissedBefore"),
      maxPendingFrames: 20,
      trailingSourceFramesMissed: 0,
      trailingFramesSkipped: 0,
      framesAbandoned: options.framesAbandoned ?? 0,
    },
    frames: entries,
  };
  const lines = frames.map((frame, index) =>
    JSON.stringify({
      frameIndex: index,
      timestampMs: frame.timestampMs,
      inferenceMs: 30,
      provider: SYNTHETIC_RECORDING_PROVIDER,
      sourceFormat: "mediapipe.holistic-landmarker-result/v1",
      output: syntheticHolisticOutput({ left: frame.left, right: frame.right }),
    }),
  );
  const observationsText = [...lines, ...(options.trailingLines ?? [])].map((line) => `${line}\n`).join("");
  return { manifest, manifestText: JSON.stringify(manifest, null, 2), observationsText };
}
