import { describe, expect, it } from "vitest";

import { ECLIPTIC_POLE, planetPositions, sunDirection } from "./ephemeris.js";
import { raDecToVector } from "./astro.js";
import { DEG, dot3 } from "./math.js";

const separation = (a, b) => Math.acos(Math.min(1, dot3(a, b))) / DEG;
const planet = (date, name) => planetPositions(new Date(date)).find((entry) => entry.name === name);

describe("ephemeris", () => {
  it("puts the Sun on the celestial equator at the March equinox", () => {
    const sun = sunDirection(new Date("2000-03-20T07:35:00Z"));
    expect(Math.asin(sun[2]) / DEG).toBeCloseTo(0, 1);
    expect(Math.abs(Math.atan2(sun[1], sun[0]) / DEG)).toBeLessThan(0.1);
  });

  it("keeps the Sun on the ecliptic", () => {
    const sun = sunDirection(new Date("2026-10-23T00:00:00Z"));
    expect(Math.abs(dot3(sun, ECLIPTIC_POLE))).toBeLessThan(1e-3);
  });

  it("finds the 2020 great conjunction of Jupiter and Saturn", () => {
    const date = "2020-12-21T18:00:00Z";
    expect(separation(planet(date, "jupiter").direction, planet(date, "saturn").direction)).toBeLessThan(0.2);
  });

  it("finds Venus at greatest eastern elongation, brilliant", () => {
    const venus = planet("2020-03-24T12:00:00Z", "venus");
    expect(venus.elongation).toBeCloseTo(46.1, 0);
    expect(venus.magnitude).toBeLessThan(-4.2);
  });

  it("finds Mars and Jupiter at opposition, opposite the Sun and bright", () => {
    const mars = planet("2020-10-13T23:00:00Z", "mars");
    expect(mars.elongation).toBeGreaterThan(175);
    expect(mars.magnitude).toBeCloseTo(-2.6, 0);

    const jupiter = planet("2022-09-26T20:00:00Z", "jupiter");
    expect(jupiter.elongation).toBeGreaterThan(178);
    expect(jupiter.magnitude).toBeCloseTo(-2.9, 0);
  });

  // Astrometric right ascension and declination (J2000) and magnitude from JPL Horizons.
  it.each([
    ["venus", "2027-03-08T07:50:00Z", 310.3507, -17.9606, -4.04],
    ["mars", "2027-03-08T07:50:00Z", 148.0216, 17.3287, -1.05],
    ["jupiter", "2027-03-08T07:50:00Z", 141.3278, 16.2835, -2.49],
    ["mercury", "2027-03-08T07:50:00Z", 323.826, -13.5744, 0.48],
    ["saturn", "2026-12-09T19:42:00Z", 7.9414, 0.6523, 0.65],
    ["jupiter", "2026-10-10T20:30:00Z", 143.5067, 15.1147, -1.91],
  ])("agrees with JPL on %s at %s", (name, date, ra, dec, magnitude) => {
    const found = planet(date, name);
    expect(separation(found.direction, raDecToVector(ra * DEG, dec * DEG))).toBeLessThan(0.1);
    expect(Math.abs(found.magnitude - magnitude)).toBeLessThan(0.45);
  });

  it("agrees with JPL on the Sun", () => {
    const sun = sunDirection(new Date("2026-12-09T19:42:00Z"));
    expect(separation(sun, raDecToVector(256.2761 * DEG, -22.8381 * DEG))).toBeLessThan(0.02);
  });

  it("returns unit directions for every planet", () => {
    for (const { direction } of planetPositions(new Date("2026-10-23T00:00:00Z"))) {
      expect(Math.hypot(...direction)).toBeCloseTo(1, 9);
    }
  });
});
