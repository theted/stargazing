import { describe, expect, it } from "vitest";

import {
  EQUATORIAL_TO_GALACTIC,
  airmass,
  bvToTemperature,
  bvToLinearRgb,
  equatorialToHorizontalMatrix,
  galacticToVector,
  horizontalToAltAz,
  localSiderealTime,
  precessionMatrix,
  raDecToVector,
  skyToHorizontalMatrix,
  vectorToGalactic,
} from "./astro.js";
import { planetPositions } from "./ephemeris.js";
import { DEG, mat3Row, mat3TransformVec3 } from "./math.js";

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe("galactic frame", () => {
  // Matrices are Float32Array (they go straight to the GPU), so ~6 digits is the limit.
  it("is a rotation", () => {
    for (let row = 0; row < 3; row += 1) {
      const r = mat3Row(EQUATORIAL_TO_GALACTIC, row);
      expect(Math.hypot(...r)).toBeCloseTo(1, 6);
    }
  });

  it("puts Sagittarius A* at the galactic centre", () => {
    const { l, b } = vectorToGalactic(raDecToVector(266.405 * DEG, -28.936 * DEG));
    expect(Math.min(l, 2 * Math.PI - l) / DEG).toBeLessThan(0.1);
    expect(Math.abs(b) / DEG).toBeLessThan(0.1);
  });

  it("round-trips galactic coordinates", () => {
    const { l, b } = vectorToGalactic(galacticToVector(1.2, -0.4));
    expect(l).toBeCloseTo(1.2, 6);
    expect(b).toBeCloseTo(-0.4, 6);
  });
});

describe("precession", () => {
  const degrees = ([x, y, z]) => [(Math.atan2(y, x) / DEG + 360) % 360, Math.asin(z) / DEG];

  it("matches Meeus example 21.b (θ Persei in 2028)", () => {
    const date = new Date("2028-11-13T04:33:36Z");
    const star = raDecToVector(41.054063 * DEG, 49.22775 * DEG);
    const [ra, dec] = degrees(mat3TransformVec3(precessionMatrix(date), star));
    expect(ra).toBeCloseTo(41.547214, 3);
    expect(dec).toBeCloseTo(49.348483, 3);
  });

  it("brings Polaris closer to the pole than the catalogue has it", () => {
    const polaris = raDecToVector(37.9546 * DEG, 89.2641 * DEG);
    const [, dec] = degrees(mat3TransformVec3(precessionMatrix(new Date("2027-01-01T00:00:00Z")), polaris));
    expect(dec).toBeCloseTo(89.374, 2);
  });

  it("changes nothing at the catalogue's epoch", () => {
    const m = precessionMatrix(new Date("2000-01-01T12:00:00Z"));
    expect([m[0], m[4], m[8]]).toEqual([1, 1, 1]);
  });

  // Azimuth and altitude without refraction, from JPL Horizons.
  it.each([
    ["jupiter", "2026-12-09T19:42:00Z", { latitude: 68.35, longitude: 18.82 }, 60.5945, 3.028],
    ["saturn", "2026-10-10T20:30:00Z", { latitude: 67.93, longitude: 13.09 }, 146.7077, 20.5399],
    ["venus", "2027-03-08T07:50:00Z", { latitude: -24.627, longitude: -70.404 }, 109.4498, 0.5615],
  ])("puts %s where JPL sees it in the sky at %s", (name, date, place, azimuth, altitude) => {
    const { direction } = planetPositions(new Date(date)).find((planet) => planet.name === name);
    const found = horizontalToAltAz(mat3TransformVec3(skyToHorizontalMatrix(new Date(date), place), direction));
    expect(Math.abs(found.azimuth / DEG - azimuth)).toBeLessThan(0.1);
    expect(Math.abs(found.altitude / DEG - altitude)).toBeLessThan(0.1);
  });
});

describe("horizontal frame", () => {
  it("puts a star at declination = latitude on the meridian at the zenith", () => {
    const latitude = 52 * DEG;
    const lst = 3.1;
    const m = equatorialToHorizontalMatrix(lst, latitude);
    const h = mat3TransformVec3(m, raDecToVector(lst, latitude));
    expect(h[2]).toBeCloseTo(1, 6);
  });

  it("puts the celestial pole at an altitude equal to the latitude, due north", () => {
    const latitude = 68.35 * DEG;
    const { altitude, azimuth } = horizontalToAltAz(mat3TransformVec3(equatorialToHorizontalMatrix(1.7, latitude), [0, 0, 1]));
    expect(altitude).toBeCloseTo(latitude, 6);
    expect(Math.min(azimuth, 2 * Math.PI - azimuth)).toBeLessThan(1e-5);
  });

  it("rises in the east", () => {
    const latitude = 0;
    const lst = 0;
    // Six hours east of the meridian on the equator sits on the eastern horizon.
    const h = mat3TransformVec3(equatorialToHorizontalMatrix(lst, latitude), raDecToVector(Math.PI / 2, 0));
    expect(h[0]).toBeCloseTo(1, 6);
    expect(h[2]).toBeCloseTo(0, 6);
  });
});

describe("sidereal time", () => {
  it("matches GMST at the J2000 epoch", () => {
    const lst = localSiderealTime(new Date(Date.UTC(2000, 0, 1, 12)), 0);
    expect(lst / DEG).toBeCloseTo(280.46061837, 4);
  });

  it("adds east longitude", () => {
    const date = new Date(Date.UTC(2026, 9, 7, 3));
    const difference = localSiderealTime(date, 15) - localSiderealTime(date, 0);
    expect(((difference + 2 * Math.PI) % (2 * Math.PI)) / DEG).toBeCloseTo(15, 6);
  });
});

describe("air mass", () => {
  it("is one overhead and grows toward the horizon without blowing up", () => {
    expect(airmass(90 * DEG)).toBeCloseTo(1, 3);
    expect(airmass(30 * DEG)).toBeCloseTo(2, 1);
    expect(airmass(0)).toBeGreaterThan(30);
    expect(airmass(0)).toBeLessThan(45);
  });
});

describe("star colour", () => {
  it("gives the Sun its temperature", () => {
    expect(bvToTemperature(0.65)).toBeGreaterThan(5650);
    expect(bvToTemperature(0.65)).toBeLessThan(5900);
  });

  it("makes hot stars blue and cool stars orange at unit luminance", () => {
    const hot = bvToLinearRgb(-0.2);
    const cool = bvToLinearRgb(1.6);
    expect(hot[2]).toBeGreaterThan(hot[0]);
    expect(cool[0]).toBeGreaterThan(cool[2]);
    expect(luminance(hot)).toBeCloseTo(1, 5);
    expect(luminance(cool)).toBeCloseTo(1, 5);
  });

  it("exaggerates hue without changing luminance", () => {
    const plain = bvToLinearRgb(1.2, 1);
    const vivid = bvToLinearRgb(1.2, 1.5);
    expect(vivid[0] - vivid[2]).toBeGreaterThan(plain[0] - plain[2]);
    expect(luminance(vivid)).toBeCloseTo(1, 5);
  });
});
