import { describe, expect, it } from "vitest";
import { POSES, handObservation, withWorldPoints } from "../../../testSupport/syntheticHand";
import { vec3 } from "../../math/vector3.logic";
import { reconstructHandAnatomy } from "./reconstructHandAnatomy";

describe("reconstructHandAnatomy", () => {
  it("builds an orthonormal palm frame whose palmar axis faces the camera for a palm shown to it", () => {
    for (const side of ["left", "right"] as const) {
      const result = reconstructHandAnatomy(handObservation(side, POSES.flat));
      if (result.status !== "reconstructed") throw new Error("degenerate");
      const { distal, radial, palmar } = result.anatomy.palm;
      expect(distal.y).toBeCloseTo(-1, 9);
      expect(radial.x).toBeCloseTo(side === "right" ? 1 : -1, 9);
      expect(palmar.z).toBeCloseTo(-1, 9); // MediaPipe z grows away from the camera
    }
  });

  it("expresses segments in anatomical space: a flat hand's fingers point distally", () => {
    const result = reconstructHandAnatomy(handObservation("left", POSES.flat));
    if (result.status !== "reconstructed") throw new Error("degenerate");
    expect(result.anatomy.fingers.middle.segments[0]).toEqual({ x: expect.closeTo(1, 9), y: expect.closeTo(0, 9), z: expect.closeTo(0, 9) });
    expect(result.anatomy.basis.landmarks).toBe("world");
  });

  it("reports missing world landmarks as degenerate rather than using image landmarks", () => {
    const observation = { ...handObservation("left", POSES.flat), world: undefined };
    expect(reconstructHandAnatomy(observation)).toEqual({ status: "degenerate", degeneracy: { code: "no-world-landmarks" } });
  });

  it("detects coincident landmarks in a finger segment", () => {
    const observation = withWorldPoints(handObservation("right", POSES.fist), (p) => p.map((v, i) => (i === 11 ? p[10]! : v)));
    expect(reconstructHandAnatomy(observation)).toEqual({
      status: "degenerate",
      degeneracy: { code: "segment-collapsed", finger: "middle", segment: 1 },
    });
  });

  it("detects a collapsed palm (every landmark coincident)", () => {
    const observation = withWorldPoints(handObservation("right", POSES.flat), (p) => p.map(() => vec3(0.1, 0.2, 0.3)));
    expect(reconstructHandAnatomy(observation)).toEqual({ status: "degenerate", degeneracy: { code: "palm-collapsed" } });
  });

  it("detects a palm with no width", () => {
    const observation = withWorldPoints(handObservation("right", POSES.flat), (p) => p.map((v, i) => (i === 5 || i === 17 ? p[9]! : v)));
    expect(reconstructHandAnatomy(observation)).toEqual({ status: "degenerate", degeneracy: { code: "palm-collinear" } });
  });

  it("rejects non-finite coordinates and unexpected schemas", () => {
    const nan = withWorldPoints(handObservation("right", POSES.flat), (p) => p.map((v, i) => (i === 3 ? vec3(NaN, 0, 0) : v)));
    expect(reconstructHandAnatomy(nan)).toEqual({ status: "degenerate", degeneracy: { code: "non-finite-landmark", landmark: 3 } });
    const base = handObservation("right", POSES.flat);
    const short = { ...base, world: { ...base.world!, points: base.world!.points.slice(0, 20) } };
    expect(reconstructHandAnatomy(short)).toMatchObject({ status: "degenerate", degeneracy: { code: "unexpected-schema" } });
  });
});
