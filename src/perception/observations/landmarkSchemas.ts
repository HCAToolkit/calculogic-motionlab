/**
 * Landmark schemas describe the topology of a landmark set: how many points,
 * what each index means, and which points connect. Observations reference a
 * schema by id so consumers (viewer, future solvers) never hard-code indices.
 *
 * These schemas are MediaPipe's landmark layouts. A future provider with a
 * different layout adds its own schema rather than remapping into these.
 */

export type LandmarkSchemaId =
  | "mediapipe.pose-33"
  | "mediapipe.hand-21"
  | "mediapipe.face-478";

export type LandmarkConnection = readonly [from: number, to: number];

export interface LandmarkSchema {
  readonly id: LandmarkSchemaId;
  readonly pointCount: number;
  /** Per-index names. Empty when the schema has too many points to name usefully. */
  readonly pointNames: readonly string[];
  readonly connections: readonly LandmarkConnection[];
}

const POSE_POINT_NAMES = [
  "nose",
  "left_eye_inner", "left_eye", "left_eye_outer",
  "right_eye_inner", "right_eye", "right_eye_outer",
  "left_ear", "right_ear",
  "mouth_left", "mouth_right",
  "left_shoulder", "right_shoulder",
  "left_elbow", "right_elbow",
  "left_wrist", "right_wrist",
  "left_pinky", "right_pinky",
  "left_index", "right_index",
  "left_thumb", "right_thumb",
  "left_hip", "right_hip",
  "left_knee", "right_knee",
  "left_ankle", "right_ankle",
  "left_heel", "right_heel",
  "left_foot_index", "right_foot_index",
] as const;

const POSE_CONNECTIONS: readonly LandmarkConnection[] = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [24, 26], [25, 27], [26, 28],
  [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32],
];

const HAND_POINT_NAMES = [
  "wrist",
  "thumb_cmc", "thumb_mcp", "thumb_ip", "thumb_tip",
  "index_mcp", "index_pip", "index_dip", "index_tip",
  "middle_mcp", "middle_pip", "middle_dip", "middle_tip",
  "ring_mcp", "ring_pip", "ring_dip", "ring_tip",
  "pinky_mcp", "pinky_pip", "pinky_dip", "pinky_tip",
] as const;

const HAND_CONNECTIONS: readonly LandmarkConnection[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

export const LANDMARK_SCHEMAS: Readonly<Record<LandmarkSchemaId, LandmarkSchema>> = {
  "mediapipe.pose-33": {
    id: "mediapipe.pose-33",
    pointCount: 33,
    pointNames: POSE_POINT_NAMES,
    connections: POSE_CONNECTIONS,
  },
  "mediapipe.hand-21": {
    id: "mediapipe.hand-21",
    pointCount: 21,
    pointNames: HAND_POINT_NAMES,
    connections: HAND_CONNECTIONS,
  },
  "mediapipe.face-478": {
    id: "mediapipe.face-478",
    pointCount: 478,
    pointNames: [],
    connections: [],
  },
};

export function pointName(schemaId: LandmarkSchemaId, index: number): string {
  return LANDMARK_SCHEMAS[schemaId].pointNames[index] ?? `#${index}`;
}
