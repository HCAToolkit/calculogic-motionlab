/**
 * Minimal 3-vector math for motion reconstruction.
 *
 * Operations are component-wise algebra. They make no assumption about the
 * handedness of the space the components describe: callers state the space.
 */

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);

export const isFiniteVec3 = (a: Vec3): boolean =>
  Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);

/** Unit vector, or null when the input is shorter than `minLength` (no direction to speak of). */
export function normalize(a: Vec3, minLength = 1e-12): Vec3 | null {
  const len = length(a);
  return len < minLength || !Number.isFinite(len) ? null : scale(a, 1 / len);
}

/** `a` with its component along unit vector `axis` removed. */
export const rejectFrom = (a: Vec3, axis: Vec3): Vec3 => sub(a, scale(axis, dot(a, axis)));
