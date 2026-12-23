import { describe, expect, test } from "vitest";
import {
  STEER_STALE_MS,
  formatSteerDeg,
  isSteering,
  parseSteerCommanded,
  steerFromMessage,
  steerHeadingRad,
  type SteerAngles,
} from "../src/services/steerCommanded";

// Commanded servo angles FL, FR, RL, RR (90 = straight), as the fake Mega got them.
const W_A: SteerAngles = [155, 123, 31, 63];
const W_D: SteerAngles = [57, 25, 117, 149];
const D_ALONE: SteerAngles = [47, 0, 126, 180];
const A_ALONE: SteerAngles = [180, 133, 0, 54]; // step 1, 18:09:40

// Where a wheel's front points in the 3D views (Rover3D / RockerBogie3D draw a
// wheel with steerRad = -heading; its forward axis becomes (sin, cos) in x, z,
// +x = the rover's right) and in the top view (SVG rotate(-heading deg), + = clockwise).
const pointsRight3D = (a: SteerAngles, i: number) => Math.sin(-steerHeadingRad(a, i)) > 0.01;
const pointsLeft3D = (a: SteerAngles, i: number) => Math.sin(-steerHeadingRad(a, i)) < -0.01;
const svgClockwise = (a: SteerAngles, i: number) => (-steerHeadingRad(a, i) * 180) / Math.PI > 0;

describe("commanded steering angles", () => {
  test("labels show each corner's commanded angle", () => {
    expect([0, 1, 2, 3].map((i) => formatSteerDeg(W_A, i))).toEqual(["155°", "123°", "31°", "63°"]);
    expect([0, 1, 2, 3].map((i) => formatSteerDeg(W_D, i))).toEqual(["57°", "25°", "117°", "149°"]);
    expect([0, 1, 2, 3].map((i) => formatSteerDeg(D_ALONE, i))).toEqual(["47°", "0°", "126°", "180°"]);
    expect([0, 1, 2, 3].map((i) => formatSteerDeg([90, 90, 90, 90], i))).toEqual(["90°", "90°", "90°", "90°"]);
  });

  test("missing, malformed or old angles show --, never made-up values", () => {
    for (const bad of [null, undefined, [], [90, 90, 90], [90, "x", 90, 90], [NaN, 90, 90, 90], "90"]) {
      expect(parseSteerCommanded(bad)).toBeNull();
    }
    expect(formatSteerDeg(null, 0)).toBe("--");
    expect(steerFromMessage({ commanded_deg: null })).toBeNull();
    expect(steerFromMessage({ commanded_deg: W_A, age_seconds: (STEER_STALE_MS + 1) / 1000 })).toBeNull();
    expect(steerFromMessage({ commanded_deg: W_A, age_seconds: 0.2 })).toEqual(W_A);
    expect(steerHeadingRad(null, 0)).toBe(0);
  });

  test("left turns (A, W+A): fronts point left, rears right, on screen", () => {
    for (const a of [W_A, A_ALONE]) {
      expect(pointsLeft3D(a, 0) && pointsLeft3D(a, 1)).toBe(true); // FL, FR
      expect(pointsRight3D(a, 2) && pointsRight3D(a, 3)).toBe(true); // RL, RR
      expect(svgClockwise(a, 0)).toBe(false);
      expect(svgClockwise(a, 2)).toBe(true);
    }
    expect(isSteering(W_A)).toBe(true);
  });

  test("right turns (D, W+D): fronts point right, rears left, on screen", () => {
    for (const a of [W_D, D_ALONE]) {
      expect(pointsRight3D(a, 0) && pointsRight3D(a, 1)).toBe(true);
      expect(pointsLeft3D(a, 2) && pointsLeft3D(a, 3)).toBe(true);
      expect(svgClockwise(a, 1)).toBe(true);
    }
    // D alone: FR at full lock (servo 0) is turned 90 degrees, sideways to the right;
    // A alone mirrors it: FL at 180 is turned 90 degrees to the left.
    expect((-steerHeadingRad(A_ALONE, 0) * 180) / Math.PI).toBeCloseTo(-90);
    expect((-steerHeadingRad(D_ALONE, 1) * 180) / Math.PI).toBeCloseTo(90);
  });

  test("W, S and release: all straight", () => {
    const straight: SteerAngles = [90, 90, 90, 90];
    expect(isSteering(straight)).toBe(false);
    expect([0, 1, 2, 3].every((i) => steerHeadingRad(straight, i) === 0)).toBe(true);
  });
});
