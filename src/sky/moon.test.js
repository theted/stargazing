import { describe, expect, it } from "vitest";

import { describeMoon, moonEcliptic, moonState } from "./moon.js";
import { horizontalToAltAz, raDecToVector, skyToHorizontalMatrix, zenithDirection } from "./astro.js";
import { DEG, dot3, mat3TransformVec3 } from "./math.js";

const at = (text) => new Date(text);
const degreesBetween = (a, b) => Math.acos(Math.min(1, dot3(a, b))) / DEG;

describe("the Moon", () => {
  it("matches Meeus example 47.a", () => {
    const { longitude, latitude, parallax } = moonEcliptic(at("1992-04-12T00:00:00Z"));
    expect(Math.abs((((longitude - 133.1627) % 360) + 540) % 360 - 180)).toBeLessThan(0.4);
    expect(latitude).toBeCloseTo(-3.229, 0);
    expect(parallax).toBeCloseTo(0.992, 2);
  });

  it("agrees with JPL Horizons, seen from Abisko", () => {
    const date = at("2026-12-27T20:44:00Z");
    const abisko = { latitude: 68.35, longitude: 18.82 };
    const moon = moonState(date, zenithDirection(date, abisko));
    expect(degreesBetween(moon.direction, raDecToVector(151.0085 * DEG, 10.3633 * DEG))).toBeLessThan(0.4);
    expect(Math.abs(moon.illumination - 0.797)).toBeLessThan(0.01);
    expect(moon.waxing).toBe(false);
    // Above that horizon: azimuth 90.64°, altitude 11.27°.
    const { azimuth, altitude } = horizontalToAltAz(mat3TransformVec3(skyToHorizontalMatrix(date, abisko), moon.direction));
    expect(Math.abs(azimuth / DEG - 90.638)).toBeLessThan(0.3);
    expect(Math.abs(altitude / DEG - 11.269)).toBeLessThan(0.3);
  });

  it("shows the right phase on known dates", () => {
    expect(moonState(at("2026-12-09T00:52:00Z")).illumination).toBeLessThan(0.01);
    expect(moonState(at("2026-12-17T05:43:00Z")).illumination).toBeCloseTo(0.5, 1);
    expect(moonState(at("2026-12-17T05:43:00Z")).waxing).toBe(true);
    expect(moonState(at("2026-12-24T01:28:00Z")).illumination).toBeGreaterThan(0.99);
    expect(moonState(at("2026-12-27T22:00:00Z")).waxing).toBe(false);
  });

  it("covers the Sun at a total eclipse, seen from under it", () => {
    // Greatest eclipse, 8 April 2024: 18:17 UT at 25.3° N, 104.1° W.
    const date = at("2024-04-08T18:17:00Z");
    const moon = moonState(date, zenithDirection(date, { latitude: 25.3, longitude: -104.1 }));
    expect(degreesBetween(moon.direction, moon.sun)).toBeLessThan(0.5);
  });

  it("is named for people", () => {
    expect(describeMoon({ illumination: 0.83, waxing: false })).toBe("Waning gibbous moon, 83% lit");
    expect(describeMoon({ illumination: 0.999, waxing: true })).toBe("Full moon");
  });
});
