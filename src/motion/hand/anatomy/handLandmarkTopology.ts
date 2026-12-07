import type { FingerName } from "./handAnatomy";

/**
 * Where the anatomical points sit in the 21-point hand schema
 * ("mediapipe.hand-21"). This is the only place that knows the index layout.
 */
export const HAND_21 = {
  schema: "mediapipe.hand-21",
  pointCount: 21,
  wrist: 0,
  indexBase: 5,
  middleBase: 9,
  littleBase: 17,
  /** Four points per finger, base joint to tip. The thumb starts at its carpometacarpal joint. */
  chains: {
    thumb: [1, 2, 3, 4],
    index: [5, 6, 7, 8],
    middle: [9, 10, 11, 12],
    ring: [13, 14, 15, 16],
    little: [17, 18, 19, 20],
  } satisfies Record<FingerName, readonly [number, number, number, number]>,
} as const;
