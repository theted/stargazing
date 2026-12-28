import { describe, expect, it } from "vitest";

import { SHOWERS, activeShower, meteorMix } from "./showers.js";

const on = (text) => activeShower(new Date(`${text}T21:00:00Z`));

describe("meteor showers", () => {
  it("are chosen by date", () => {
    expect(on("2026-12-14").name).toBe("Geminids");
    expect(on("2026-08-12").name).toBe("Perseids");
    expect(on("2026-12-22").name).toBe("Ursids");
    expect(on("2026-12-27")).toBeNull();
    expect(on("2026-06-10")).toBeNull();
  });

  it("carry the Quadrantids across the new year", () => {
    expect(on("2026-12-29").name).toBe("Quadrantids");
    expect(on("2027-01-03").name).toBe("Quadrantids");
    expect(on("2027-01-03").rate).toBeGreaterThan(on("2027-01-01").rate * 5);
  });

  it("hands late August to the Perseids, not the fading Aquariids", () => {
    for (const day of ["21", "22", "23"]) expect(on(`2026-08-${day}`).name).toBe("Perseids");
  });

  it("give the Dragon its few nights among the first Orionids", () => {
    expect(on("2026-10-05").name).toBe("Orionids");
    expect(on("2026-10-10").name).toBe("Draconids");
    expect(on("2026-10-12").name).toBe("Orionids");
  });

  it("have unit radiants", () => {
    SHOWERS.forEach(({ radiant }) => expect(Math.hypot(...radiant)).toBeCloseTo(1, 10));
  });

  it("add meteors only while the radiant is up", () => {
    const geminids = on("2026-12-14");
    expect(meteorMix(geminids, 0.9, 2).rate).toBeGreaterThan(6);
    expect(meteorMix(geminids, -0.2, 2)).toEqual({ rate: 2, showerShare: 0 });
    expect(meteorMix(null, 1, 2)).toEqual({ rate: 2, showerShare: 0 });
  });
});
