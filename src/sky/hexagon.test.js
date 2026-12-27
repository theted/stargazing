import { describe, expect, it } from "vitest";

import { HEXAGON, hexagonGlow, hexagonInSeason } from "./hexagon.js";
import { decodeBrightStars } from "./stars.js";
import { raDecToVector } from "./astro.js";
import { DEG, dot3 } from "./math.js";

describe("the Winter Hexagon", () => {
  it("has a bright catalogue star at every corner", () => {
    const bright = decodeBrightStars().filter((star) => star.magnitude < 1.3);
    HEXAGON.forEach((corner) => {
      const nearest = Math.min(
        ...bright.map((star) => Math.acos(Math.min(1, dot3(corner, raDecToVector(star.ra, star.dec)))))
      );
      expect(nearest / DEG).toBeLessThan(0.1);
    });
  });

  it("belongs to winter evenings", () => {
    expect(hexagonInSeason(new Date("2026-12-27T00:00:00Z"))).toBe(true);
    expect(hexagonInSeason(new Date("2027-03-15T00:00:00Z"))).toBe(true);
    expect(hexagonInSeason(new Date("2027-07-01T00:00:00Z"))).toBe(false);
  });

  it("comes and goes", () => {
    expect(hexagonGlow(0)).toBe(0);
    expect(hexagonGlow(22)).toBe(1);
    expect(hexagonGlow(50)).toBe(0);
  });
});
