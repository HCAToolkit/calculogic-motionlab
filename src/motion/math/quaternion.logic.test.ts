import { describe, expect, it } from "vitest";
import { angularDistance, dotQuat, fromAxisAngle, normalizeQuat, quatLength, slerp, type Quat } from "./quaternion.logic";
import { normalize, vec3 } from "./vector3.logic";

const DEG = Math.PI / 180;
const neg = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: -q.w });
const AXIS = normalize(vec3(0.3, -0.5, 0.8))!;

describe("angularDistance", () => {
  it("is the rotation angle between the two rotations", () => {
    expect(angularDistance(fromAxisAngle(AXIS, 10 * DEG), fromAxisAngle(AXIS, 50 * DEG))).toBeCloseTo(40 * DEG, 10);
    expect(angularDistance(fromAxisAngle(AXIS, 0), fromAxisAngle(AXIS, 180 * DEG))).toBeCloseTo(Math.PI, 10);
  });

  it("ignores the sign of either quaternion (q and -q are one rotation)", () => {
    const a = fromAxisAngle(AXIS, 20 * DEG);
    const b = fromAxisAngle(vec3(1, 0, 0), 70 * DEG);
    expect(angularDistance(a, neg(b))).toBeCloseTo(angularDistance(a, b), 12);
    expect(angularDistance(a, neg(a))).toBe(0);
  });

  it("measures the short way round: 350° about an axis is 10° from identity", () => {
    expect(angularDistance(fromAxisAngle(AXIS, 0), fromAxisAngle(AXIS, 350 * DEG))).toBeCloseTo(10 * DEG, 10);
  });

  it("is finite for nearly equal rotations (acos argument clamped)", () => {
    const a = fromAxisAngle(AXIS, 1e-9);
    const d = angularDistance(a, { ...a });
    expect(Number.isFinite(d)).toBe(true);
    expect(d).toBeLessThan(1e-6);
  });
});

describe("slerp", () => {
  const a = fromAxisAngle(AXIS, 10 * DEG);
  const b = fromAxisAngle(AXIS, 90 * DEG);

  it("interpolates the angle uniformly along the arc and returns unit quaternions", () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const q = slerp(a, b, t);
      expect(quatLength(q)).toBeCloseTo(1, 12);
      expect(angularDistance(q, fromAxisAngle(AXIS, (10 + 80 * t) * DEG))).toBeLessThan(1e-6);
    }
  });

  it("takes the shorter path whatever the sign of the target", () => {
    const viaNegated = slerp(a, neg(b), 0.5);
    expect(angularDistance(viaNegated, fromAxisAngle(AXIS, 50 * DEG))).toBeLessThan(1e-6);
  });

  it("goes the short way between 350° and 10° about the same axis", () => {
    const q = slerp(fromAxisAngle(AXIS, 350 * DEG), fromAxisAngle(AXIS, 10 * DEG), 0.5);
    expect(angularDistance(q, fromAxisAngle(AXIS, 0))).toBeLessThan(1e-6);
  });

  it("uses normalized linear interpolation for nearly equal rotations", () => {
    const c = fromAxisAngle(AXIS, 10 * DEG + 1e-8);
    const q = slerp(a, c, 0.5);
    expect(quatLength(q)).toBeCloseTo(1, 12);
    expect(angularDistance(q, a)).toBeLessThan(1e-7);
  });

  it("is deterministic and stays unit length near the antipode (180° apart)", () => {
    const start = fromAxisAngle(AXIS, 0);
    const opposite = fromAxisAngle(AXIS, 180 * DEG - 1e-7);
    const q1 = slerp(start, opposite, 0.3);
    const q2 = slerp(start, opposite, 0.3);
    expect(q1).toEqual(q2);
    expect(quatLength(q1)).toBeCloseTo(1, 12);
    expect(angularDistance(q1, start)).toBeCloseTo(0.3 * Math.PI, 5);

    const exact = slerp(start, fromAxisAngle(vec3(0, 0, 1), Math.PI), 0.5);
    expect(quatLength(exact)).toBeCloseTo(1, 12);
    expect(dotQuat(exact, exact)).toBeCloseTo(1, 12);
  });

  it("gives the same rotation for every sign of both inputs, at exactly 180° apart and next to it", () => {
    const signs = (q: Quat) => [q, neg(q)];
    const tied: [Quat, Quat][] = [
      [{ x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 0, z: 0, w: 0 }],
      [{ x: 0.6, y: 0, z: 0, w: 0.8 }, { x: 0.8, y: 0, z: 0, w: -0.6 }],
      [{ x: 0, y: 0.6, z: 0, w: 0.8 }, { x: 0, y: 0, z: -1, w: 0 }],
    ];
    for (const [a, b] of tied) expect(dotQuat(a, b)).toBe(0);
    const nearTie = (eps: number): [Quat, Quat] => [{ x: 0, y: 0, z: 0, w: 1 }, normalizeQuat({ x: 1, y: 0, z: 0, w: eps })];
    for (const [a, b] of [...tied, nearTie(1e-12), nearTie(-1e-12), nearTie(1e-7)]) {
      for (const t of [0.25, 0.5, 0.75]) {
        const results = signs(a).flatMap((sa) => signs(b).map((sb) => slerp(sa, sb, t)));
        for (const r of results) {
          expect(quatLength(r)).toBeCloseTo(1, 12);
          expect(angularDistance(r, results[0]!)).toBeLessThan(1e-6);
        }
      }
    }
    // Exactly tied inputs are interpolated a deterministic quarter turn: halfway is 90° from each end.
    const [a, b] = tied[0]!;
    expect(angularDistance(slerp(a, b, 0.5), a)).toBeCloseTo(Math.PI / 2, 9);
  });
});
