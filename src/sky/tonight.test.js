import { describe, expect, it } from "vitest";

import { eveningOf } from "./tonight.js";

const iso = (date) => date.toISOString().slice(0, 16);

describe("tonight", () => {
  it("is ten in the evening where you stand", () => {
    expect(iso(eveningOf(new Date("2026-12-27T15:00:00Z"), 0))).toBe("2026-12-27T22:00");
    // Paranal is 4h42m behind Greenwich.
    expect(iso(eveningOf(new Date("2026-12-27T20:00:00Z"), -70.404))).toBe("2026-12-28T02:41");
  });

  it("means the coming evening once the night is over", () => {
    expect(iso(eveningOf(new Date("2026-12-28T09:00:00Z"), 0))).toBe("2026-12-28T22:00");
  });

  it("keeps the small hours with the evening before", () => {
    expect(iso(eveningOf(new Date("2026-12-28T03:00:00Z"), 0))).toBe("2026-12-27T22:00");
  });
});
