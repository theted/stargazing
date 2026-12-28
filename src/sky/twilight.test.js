import { describe, expect, it } from "vitest";

import { createTwilight, updateTwilight } from "./twilight.js";

const at = (altitude) => updateTwilight(createTwilight(), altitude);
const sum = (values) => values.reduce((total, value) => total + value, 0);

describe("twilight", () => {
  it("leaves a dark night alone", () => {
    for (const altitude of [-18, -25, -90]) {
      const { starlight, overhead, horizon } = at(altitude);
      expect(starlight).toBe(1);
      expect(sum(overhead) + sum(horizon)).toBe(0);
    }
  });

  it("puts out the stars and lights the sky, step by step", () => {
    let before = at(-18);
    for (let altitude = -17.5; altitude <= 15; altitude += 0.5) {
      const now = at(altitude);
      expect(now.starlight).toBeLessThan(before.starlight);
      expect(sum(now.overhead)).toBeGreaterThan(sum(before.overhead));
      before = now;
    }
  });

  it("keeps the brightest stars at the end of civil twilight, and none by day", () => {
    // Drawn against the exposure for mag 2.7: 4.4 magnitudes leave Vega, not Polaris.
    expect(-2.5 * Math.log10(at(-6).starlight)).toBeCloseTo(4.4, 5);
    expect(at(4.5).starlight).toBeLessThan(1e-4);
  });

  it("glows orange low down and blue overhead", () => {
    const { overhead, horizon } = at(-6);
    expect(horizon[0]).toBeGreaterThan(horizon[2] * 4);
    expect(overhead[2]).toBeGreaterThan(overhead[0] * 4);
  });
});
