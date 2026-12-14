import { describe, expect, it } from "vitest";
import { angularDistance, fromAxisAngle, fromTwoVectors, normalizeQuat, quatLength, rotate, type Quat } from "../../math/quaternion.logic";
import { cross, normalize, vec3 } from "../../math/vector3.logic";
import { SOLVER_ASSUMPTIONS } from "../solvers/solveHandPose";
import { DISTAL } from "../anatomy/handAnatomy";
import {
  EXPLORATORY_ONE_EURO_GRID,
  oneEuroParameterSetId,
  validateOneEuroParameters,
  type OneEuroRotationParameters,
} from "./filtered-hand-pose.contracts";
import { HINGE_AXIS, angleAbout } from "./joint-model.logic";
import { smoothingFactor, stepJointFilter, type JointFilterState } from "./one-euro-rotation.logic";

const DEG = Math.PI / 180;
const DT_MS = 1000 / 30;
const P: OneEuroRotationParameters = { minCutoffHz: 1, beta: 0, derivativeCutoffHz: 1 };

/** Runs one hinge joint through a sequence of flexions (degrees), 30 fps. Returns the output flexions in degrees. */
function runHinge(flexionsDeg: readonly number[], params: OneEuroRotationParameters = P): number[] {
  let state: JointFilterState | null = null;
  return flexionsDeg.map((f, i) => {
    const step = stepJointFilter(state, fromAxisAngle(HINGE_AXIS, f * DEG), i * DT_MS, params, "hinge", DISTAL);
    state = step.state;
    return angleAbout(step.output.rotation, HINGE_AXIS) / DEG;
  });
}

describe("smoothingFactor", () => {
  it("is r/(1+r) with r = 2π·fc·Δt, below 1 for every finite cutoff (no Nyquist ceiling)", () => {
    expect(smoothingFactor(1, 1 / (2 * Math.PI))).toBeCloseTo(0.5, 12);
    expect(smoothingFactor(7.5, 0.064)).toBeCloseTo(0.751, 3);
    expect(smoothingFactor(100, 1)).toBeLessThan(1);
  });
});

describe("stepJointFilter", () => {
  it("passes the first rotation through, constrained, with zero speed", () => {
    const raw = fromAxisAngle(HINGE_AXIS, 40 * DEG);
    const step = stepJointFilter(null, raw, 0, P, "hinge", DISTAL);
    expect(step.passedThrough).toBe(true);
    expect(angularDistance(step.output.rotation, raw)).toBeLessThan(1e-7);
    expect(step.state.speedDegPerS).toBe(0);
  });

  it("holds a constant rotation exactly", () => {
    const out = runHinge(Array(30).fill(35));
    for (const v of out) expect(v).toBeCloseTo(35, 6);
  });

  it("follows a step gradually and monotonically, converging on the target", () => {
    const out = runHinge([...Array(5).fill(0), ...Array(60).fill(60)]);
    expect(out[5]).toBeGreaterThan(0);
    expect(out[5]).toBeLessThan(60);
    for (let i = 6; i < out.length; i++) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]! - 1e-9);
    expect(out.at(-1)!).toBeGreaterThan(59);
  });

  it("lags a ramp less as beta raises the cutoff with speed", () => {
    const ramp = Array.from({ length: 40 }, (_, i) => i * 2);
    const slow = runHinge(ramp, { ...P, beta: 0 });
    const fast = runHinge(ramp, { ...P, beta: 0.05 });
    const lagSlow = ramp.at(-1)! - slow.at(-1)!;
    const lagFast = ramp.at(-1)! - fast.at(-1)!;
    expect(lagSlow).toBeGreaterThan(0);
    expect(lagFast).toBeLessThan(lagSlow);
  });

  it("ignores the sign of the raw quaternion", () => {
    let a: JointFilterState | null = null;
    let b: JointFilterState | null = null;
    for (let i = 0; i < 20; i++) {
      const q = fromAxisAngle(HINGE_AXIS, (i * 3) * DEG);
      const negated: Quat = { x: -q.x, y: -q.y, z: -q.z, w: -q.w };
      const sa = stepJointFilter(a, q, i * DT_MS, P, "hinge", DISTAL);
      const sb = stepJointFilter(b, i % 2 ? negated : q, i * DT_MS, P, "hinge", DISTAL);
      a = sa.state;
      b = sb.state;
      expect(angularDistance(sa.output.rotation, sb.output.rotation)).toBeLessThan(1e-6);
      expect(sa.state.speedDegPerS).toBeCloseTo(sb.state.speedDegPerS, 9);
    }
  });

  it("stays unit length and keeps the zero-twist swing model while the swing direction changes", () => {
    let state: JointFilterState | null = null;
    for (let i = 0; i < 60; i++) {
      const angle = (i * 6) * DEG;
      const direction = normalize(vec3(Math.cos(0.6), Math.sin(0.6) * Math.cos(angle), Math.sin(0.6) * Math.sin(angle)))!;
      const step = stepJointFilter(state, fromTwoVectors(DISTAL, direction), i * DT_MS, { ...P, beta: 0.02 }, "swing", DISTAL);
      state = step.state;
      expect(quatLength(step.output.rotation)).toBeCloseTo(1, 12);
      const swing = fromTwoVectors(DISTAL, rotate(step.output.rotation, DISTAL));
      expect(angularDistance(step.output.rotation, swing)).toBeLessThan(1e-6);
    }
  });

  it("stays deterministic and unit length across a near-antipodal hinge jump", () => {
    const run = () => runHinge([0, 0, 179.9999, 179.9999]);
    const first = run();
    expect(run()).toEqual(first);
    for (const v of first) expect(Number.isFinite(v)).toBe(true);
  });

  for (const [label, t] of [["equal", 0], ["earlier", -10], ["non-finite", Number.NaN]] as const) {
    it(`restarts with a passthrough on an ${label} timestamp`, () => {
      const first = stepJointFilter(null, fromAxisAngle(HINGE_AXIS, 0), 0, P, "hinge", DISTAL);
      const raw = fromAxisAngle(HINGE_AXIS, 50 * DEG);
      const step = stepJointFilter(first.state, raw, t, P, "hinge", DISTAL);
      expect(step.passedThrough).toBe(true);
      expect(angularDistance(step.output.rotation, raw)).toBeLessThan(1e-7);
    });
  }

  it("treats a longer interval (missed frames) as elapsed time, not a reset", () => {
    const first = stepJointFilter(null, fromAxisAngle(HINGE_AXIS, 0), 0, P, "hinge", DISTAL);
    const short = stepJointFilter(first.state, fromAxisAngle(HINGE_AXIS, 60 * DEG), DT_MS, P, "hinge", DISTAL);
    const long = stepJointFilter(first.state, fromAxisAngle(HINGE_AXIS, 60 * DEG), 4 * DT_MS, P, "hinge", DISTAL);
    expect(long.passedThrough).toBe(false);
    expect(angleAbout(long.output.rotation, HINGE_AXIS)).toBeGreaterThan(angleAbout(short.output.rotation, HINGE_AXIS));
    expect(angleAbout(long.output.rotation, HINGE_AXIS)).toBeLessThan(60 * DEG);
  });

  it("passes the solver's own rotation through unchanged, without projecting it again, even next to a 180° swing", () => {
    for (const rest of [DISTAL, SOLVER_ASSUMPTIONS.thumbRestDirection]) {
      const perpendicular = normalize(cross(rest, vec3(0, 0, 1)))!;
      for (const eps of [1e-2, 1e-4, 1e-5, 2e-5, 4.5e-5, 5e-5, 1e-6, 1e-8, 0]) {
        const direction = rotate(fromAxisAngle(perpendicular, Math.PI - eps), rest);
        // The solver's construction of a swing toward that direction.
        const raw = fromTwoVectors(rest, direction);
        const step = stepJointFilter(null, raw, 0, P, "swing", rest);
        expect(step.passedThrough).toBe(true);
        expect(step.output.rotation).toEqual(normalizeQuat(raw));
        expect(step.state.output).toEqual(normalizeQuat(raw));
        expect(step.output.discarded).toBe(0);
      }
    }
  });

  it("starts over, finite, when an interval is too small for the arithmetic", () => {
    const first = stepJointFilter(null, fromAxisAngle(HINGE_AXIS, 0), 0, { ...P, beta: 0.02 }, "hinge", DISTAL);
    const raw = fromAxisAngle(HINGE_AXIS, 30 * DEG);
    // 1e-320 ms is finite and positive (a subnormal number of seconds), but the speed over it is not finite.
    const step = stepJointFilter(first.state, raw, 1e-320, { ...P, beta: 0.02 }, "hinge", DISTAL);
    expect(step.passedThrough).toBe(true);
    expect(step.output.rotation).toEqual(normalizeQuat(raw));
    expect(Number.isFinite(step.state.speedDegPerS)).toBe(true);
    const next = stepJointFilter(step.state, raw, 1e-320 + DT_MS, { ...P, beta: 0.02 }, "hinge", DISTAL);
    expect(quatLength(next.output.rotation)).toBeCloseTo(1, 12);
  });

  it("records the rotation discarded by the joint projection", () => {
    const first = stepJointFilter(null, fromAxisAngle(HINGE_AXIS, 0), 0, P, "hinge", DISTAL);
    const offAxis = fromAxisAngle(normalize(vec3(0.3, -1, 0))!, 30 * DEG);
    const step = stepJointFilter(first.state, offAxis, DT_MS, P, "hinge", DISTAL);
    expect(step.output.discarded).toBeGreaterThan(0);
  });
});

describe("parameters", () => {
  it("accepts the documented ranges and refuses values outside them", () => {
    expect(() => validateOneEuroParameters({ minCutoffHz: 100, beta: 10, derivativeCutoffHz: 100 })).not.toThrow();
    expect(() => validateOneEuroParameters({ minCutoffHz: 0.001, beta: 0, derivativeCutoffHz: 0.001 })).not.toThrow();
    for (const bad of [
      { minCutoffHz: 0 },
      { minCutoffHz: 100.5 },
      { minCutoffHz: Number.NaN },
      { beta: -0.1 },
      { beta: 11 },
      { beta: Number.POSITIVE_INFINITY },
      { derivativeCutoffHz: 0 },
      { derivativeCutoffHz: 101 },
    ]) {
      expect(() => validateOneEuroParameters({ ...P, ...bad })).toThrow(RangeError);
    }
  });

  it("gives deterministic, distinct identities that are safe in a file name", () => {
    expect(oneEuroParameterSetId({ minCutoffHz: 1, beta: 0.02, derivativeCutoffHz: 1 })).toBe("one-euro-mc1-b0.02-dc1");
    expect(oneEuroParameterSetId({ minCutoffHz: 1, beta: 0.02, derivativeCutoffHz: 1 })).toBe(oneEuroParameterSetId({ derivativeCutoffHz: 1, beta: 0.02, minCutoffHz: 1 }));
    const ids = EXPLORATORY_ONE_EURO_GRID.map(oneEuroParameterSetId);
    expect(new Set(ids).size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9.-]+$/);
    expect(() => oneEuroParameterSetId({ ...P, beta: -1 })).toThrow(RangeError);
  });

  it("has the adopted 4 × 5 exploratory grid", () => {
    expect(EXPLORATORY_ONE_EURO_GRID).toHaveLength(20);
    expect([...new Set(EXPLORATORY_ONE_EURO_GRID.map((p) => p.minCutoffHz))]).toEqual([0.5, 1, 2, 4]);
    expect([...new Set(EXPLORATORY_ONE_EURO_GRID.map((p) => p.beta))]).toEqual([0, 0.005, 0.02, 0.05, 0.1]);
    expect(EXPLORATORY_ONE_EURO_GRID.every((p) => p.derivativeCutoffHz === 1)).toBe(true);
  });
});
