import { cross, dot, normalize, vec3, type Vec3 } from "./vector3.logic";

/**
 * Unit quaternions (x, y, z, w) and the 3x3 rotation matrix conversions that
 * their consumers need (change of basis in retargeting).
 *
 * Like vec3, these are component-wise: a quaternion describes a rotation of
 * component vectors, whatever the handedness of the space.
 */

export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

/** Row-major 3x3 matrix: m[row][column]. */
export type Mat3 = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];

export const IDENTITY_QUAT: Quat = { x: 0, y: 0, z: 0, w: 1 };

export const quatLength = (q: Quat): number => Math.hypot(q.x, q.y, q.z, q.w);

export function normalizeQuat(q: Quat): Quat {
  const len = quatLength(q);
  if (!(len > 0) || !Number.isFinite(len)) throw new Error("Cannot normalize a zero or non-finite quaternion.");
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export const conjugate = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

/** Hamilton product: applying `b` first, then `a`. */
export const multiply = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

export function fromAxisAngle(axis: Vec3, angle: number): Quat {
  const unit = normalize(axis);
  if (!unit) return IDENTITY_QUAT;
  const s = Math.sin(angle / 2);
  return { x: unit.x * s, y: unit.y * s, z: unit.z * s, w: Math.cos(angle / 2) };
}

export function rotate(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2w(u x v) + 2(u x (u x v)), u = (x, y, z)
  const u = vec3(q.x, q.y, q.z);
  const t = cross(u, v);
  const t2 = cross(u, t);
  return vec3(v.x + 2 * (q.w * t.x + t2.x), v.y + 2 * (q.w * t.y + t2.y), v.z + 2 * (q.w * t.z + t2.z));
}

/**
 * The shortest-arc rotation taking unit vector `from` to unit vector `to`
 * (zero twist about either). For opposite vectors the axis is arbitrary but
 * deterministic.
 */
export function fromTwoVectors(from: Vec3, to: Vec3): Quat {
  const d = dot(from, to);
  if (d < -1 + 1e-9) {
    const axis = normalize(cross(from, vec3(1, 0, 0)), 1e-6) ?? normalize(cross(from, vec3(0, 1, 0)))!;
    return { x: axis.x, y: axis.y, z: axis.z, w: 0 };
  }
  const c = cross(from, to);
  return normalizeQuat({ x: c.x, y: c.y, z: c.z, w: 1 + d });
}

export const dotQuat = (a: Quat, b: Quat): number => a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;

const negateQuat = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: -q.w });

/**
 * Shortest-arc angle in radians, in [0, pi], between the rotations a and b.
 * q and -q are the same rotation, so the sign of either doesn't matter.
 */
export const angularDistance = (a: Quat, b: Quat): number =>
  2 * Math.acos(Math.min(1, Math.abs(dotQuat(normalizeQuat(a), normalizeQuat(b)))));

/** Below this angle between the quaternions, slerp's sin(θ) is too small to divide by; nlerp is used. */
const SLERP_NLERP_THRESHOLD = 1e-6;

/** The sign that makes a quaternion's first non-zero component, in the order w, x, y, z, positive. */
const canonicalSign = (q: Quat): 1 | -1 => {
  for (const c of [q.w, q.x, q.y, q.z]) if (c !== 0) return c > 0 ? 1 : -1;
  return 1;
};

/**
 * Spherical linear interpolation from rotation a (t = 0) to rotation b (t = 1),
 * along the shorter path: b's sign is flipped when the dot product is negative.
 * Nearly equal rotations use normalized linear interpolation. The result is
 * normalized.
 *
 * The result is the same rotation whichever sign either input has. At exactly
 * 180° apart (dot product 0) both paths are equally short: both inputs are
 * then put in canonical sign (first non-zero of w, x, y, z positive) before
 * interpolating, so the path chosen depends on the rotations, not on how they
 * are written.
 */
export function slerp(a: Quat, b: Quat, t: number): Quat {
  let qa = normalizeQuat(a);
  let qb = normalizeQuat(b);
  let d = dotQuat(qa, qb);
  if (d === 0) {
    if (canonicalSign(qa) < 0) qa = negateQuat(qa);
    if (canonicalSign(qb) < 0) qb = negateQuat(qb);
  } else if (d < 0) {
    qb = negateQuat(qb);
    d = -d;
  }
  const theta = Math.acos(Math.min(1, d));
  if (theta < SLERP_NLERP_THRESHOLD) {
    return normalizeQuat({ x: qa.x + (qb.x - qa.x) * t, y: qa.y + (qb.y - qa.y) * t, z: qa.z + (qb.z - qa.z) * t, w: qa.w + (qb.w - qa.w) * t });
  }
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return normalizeQuat({ x: wa * qa.x + wb * qb.x, y: wa * qa.y + wb * qb.y, z: wa * qa.z + wb * qb.z, w: wa * qa.w + wb * qb.w });
}

/** Rotation angle in radians, in [0, pi]. */
export const rotationAngle = (q: Quat): number => 2 * Math.acos(Math.min(1, Math.abs(normalizeQuat(q).w)));

export function toMat3(q: Quat): Mat3 {
  const { x, y, z, w } = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

/** Quaternion of a proper rotation matrix (determinant +1). */
export function fromMat3(m: Mat3): Quat {
  const [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = m;
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = { w: s / 4, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m21 - m12) / s, x: s / 4, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: s / 4, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: s / 4 };
  }
  return normalizeQuat(q);
}

export function multiplyMat3(a: Mat3, b: Mat3): Mat3 {
  const cell = (r: number, c: number) => a[r]![0] * b[0]![c]! + a[r]![1] * b[1]![c]! + a[r]![2] * b[2]![c]!;
  return [
    [cell(0, 0), cell(0, 1), cell(0, 2)],
    [cell(1, 0), cell(1, 1), cell(1, 2)],
    [cell(2, 0), cell(2, 1), cell(2, 2)],
  ];
}

export const transposeMat3 = (m: Mat3): Mat3 => [
  [m[0][0], m[1][0], m[2][0]],
  [m[0][1], m[1][1], m[2][1]],
  [m[0][2], m[1][2], m[2][2]],
];

export const determinantMat3 = (m: Mat3): number =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
