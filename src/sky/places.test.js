import { describe, expect, it } from "vitest";

import { PLACES, PLACE_KEYS, getPlace } from "./places.js";
import { DEG } from "./math.js";
import { moonState } from "./moon.js";
import { sunHeight } from "./night.js";
import { MILKY_WAY_FEATURES, packMilkyWayFeatures } from "./milkyway.js";
import { createPlaceUniforms } from "./render/placeUniforms.js";

describe("places", () => {
  it.each(PLACE_KEYS)("%s describes a plausible site", (key) => {
    const place = PLACES[key];
    expect(Math.abs(place.latitude)).toBeLessThanOrEqual(90);
    expect(Number.isFinite(Date.parse(place.date))).toBe(true);
    expect(place.landscape.ridges.length).toBeGreaterThan(0);
    expect(place.label.length).toBeGreaterThan(0);
  });

  it.each(PLACE_KEYS)("%s packs into finite shader uniforms", (key) => {
    const uniforms = createPlaceUniforms(PLACES[key]);
    for (const value of Object.values(uniforms)) {
      const values = typeof value === "number" ? [value] : Array.from(value);
      values.forEach((number) => expect(Number.isFinite(number)).toBe(true));
    }
    expect(uniforms.landscapeTop).toBeGreaterThan(0);
  });

  it.each(PLACE_KEYS)("%s is photographed in full darkness, near new moon", (key) => {
    const taken = Date.parse(PLACES[key].date);
    expect(Math.asin(sunHeight(taken, PLACES[key])) / DEG).toBeLessThan(-18);
    expect(moonState(taken).illumination).toBeLessThan(0.02);
  });

  it.each(PLACE_KEYS.filter((key) => PLACES[key].landscape.water))("%s puts its water between the ridges", (key) => {
    const { ridges, water } = PLACES[key].landscape;
    expect(water.layer).toBeGreaterThan(0);
    expect(water.layer).toBeLessThanOrEqual(ridges.length);
    expect(water.shore).toBeLessThan(0);
    // The far shore meets the water: ridges behind it reach down to the shoreline.
    ridges.slice(0, water.layer).forEach((ridge) => expect(ridge.base).toBeLessThanOrEqual(water.shore));
    const uniforms = createPlaceUniforms(PLACES[key]);
    expect(uniforms.water[0]).toBe(water.layer);
    expect(uniforms.waterWave).toBeGreaterThan(0);
  });

  it("marks places without water", () => {
    expect(createPlaceUniforms(PLACES.atacama).water[0]).toBe(-1);
  });

  it("falls back to the first place for unknown keys", () => {
    expect(getPlace("nowhere")).toBe(PLACES[PLACE_KEYS[0]]);
    expect(getPlace("constructor")).toBe(PLACES[PLACE_KEYS[0]]);
  });
});

describe("Milky Way features", () => {
  it("pack with axes tangent to the sky", () => {
    const { data, count } = packMilkyWayFeatures();
    expect(count).toBe(MILKY_WAY_FEATURES.length);
    for (let index = 0; index < count; index += 1) {
      const centre = data.slice(index * 16, index * 16 + 3);
      const axis1 = data.slice(index * 16 + 4, index * 16 + 7);
      const axis2 = data.slice(index * 16 + 8, index * 16 + 11);
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(dot(centre, centre)).toBeCloseTo(1, 5);
      expect(dot(centre, axis1)).toBeCloseTo(0, 5);
      expect(dot(centre, axis2)).toBeCloseTo(0, 5);
      expect(dot(axis1, axis2)).toBeCloseTo(0, 5);
    }
  });
});
