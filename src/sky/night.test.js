import { describe, expect, it } from "vitest";

import { PLACES } from "./places.js";
import { dawnAltitude, duskBefore, isMidnightSun, momentOfSiderealTime, openingMoment, solarOffset, sunHeight } from "./night.js";
import { localSiderealTime } from "./astro.js";
import { moonState } from "./moon.js";
import { DEG, wrapAngle } from "./math.js";

const { atacama, lapland } = PLACES;
// The moment as the place's own clock (local mean solar time) shows it.
const onClock = (moment, place) => new Date(moment + solarOffset(place.longitude)).toISOString().slice(0, 16);

describe("the night on show", () => {
  it("is the place's own unless something asks for another", () => {
    expect(openingMoment(atacama)).toBe(Date.parse(atacama.date));
    expect(openingMoment(atacama, { date: "no such day" })).toBe(Date.parse(atacama.date));
    expect(onClock(openingMoment(atacama), atacama)).toBe("2027-03-08T03:08");
  });

  it("keeps the place's hour on a pinned date, and the date on the place's clock", () => {
    expect(onClock(openingMoment(atacama, { date: "2026-12-26" }), atacama)).toBe("2026-12-26T03:08");
    expect(onClock(openingMoment(lapland, { date: "2026-12-26" }), lapland)).toBe("2026-12-26T20:57");
  });

  it("takes a full timestamp as that very moment", () => {
    const date = "2026-12-14T05:00:00Z";
    expect(openingMoment(atacama, { date })).toBe(Date.parse(date));
  });

  it("is ten in the evening with Tonight, on the same pinned date", () => {
    expect(onClock(openingMoment(atacama, { tonight: true, date: "2026-12-26" }), atacama)).toBe("2026-12-26T22:00");
    const now = Date.parse("2026-12-28T15:00:00Z");
    expect(onClock(openingMoment(lapland, { tonight: true, now }), lapland)).toBe("2026-12-28T22:00");
  });

  it("ends at civil dawn, or no brighter than it began", () => {
    expect(dawnAltitude(Date.parse(atacama.date), atacama)).toBe(-6);
    // 22:00 on midsummer's eve in Abisko: JPL has the Sun 4.5° up.
    const midsummer = openingMoment(lapland, { tonight: true, date: "2026-06-21" });
    expect(dawnAltitude(midsummer, lapland)).toBeCloseTo(6.5, 1);
    expect(isMidnightSun(midsummer, lapland)).toBe(true);
    expect(isMidnightSun(openingMoment(lapland, { tonight: true, date: "2026-08-10" }), lapland)).toBe(false);
  });

  it("began at the dusk before", () => {
    const dusk = duskBefore(Date.parse(atacama.date), atacama);
    expect(Math.abs(Math.asin(sunHeight(dusk, atacama)) / DEG + 6)).toBeLessThan(1.3);
    expect(onClock(dusk, atacama)).toMatch(/^2027-03-07T18/);
    // Even in Abisko's polar night the noon twilight parts one night from the next.
    expect(onClock(duskBefore(Date.parse(lapland.date), lapland), lapland)).toMatch(/^2026-12-09T14/);
  });

  it.each([0, 4.5, 9, 14.2, 20])("finds the dark for sidereal time %s h", (lst) => {
    for (const place of Object.values(PLACES)) {
      const moment = momentOfSiderealTime(lst, place, Date.parse(place.date));
      const shown = localSiderealTime(moment, place.longitude);
      expect(Math.abs(wrapAngle(shown - (lst / 12) * Math.PI))).toBeLessThan(1e-4);
      // At 68° N the sky never darkens fully while 20 h is on the meridian.
      const limit = lst === 20 && place.latitude > 60 ? -8 : -18;
      expect(sunHeight(moment, place)).toBeLessThan(Math.sin(limit * DEG));
      expect(Math.abs(moment - Date.parse(place.date)) / 86400000).toBeLessThan(184);
    }
  });

  it("stays with the place's own night when its sidereal time is asked for", () => {
    const composed = Date.parse(atacama.date);
    const lst = (localSiderealTime(composed, atacama.longitude) * 12) / Math.PI;
    expect(Math.abs(openingMoment(atacama, { lst }) - composed)).toBeLessThan(1000);
    expect(moonState(openingMoment(atacama, { lst: lst - 1 })).illumination).toBeLessThan(0.05);
  });
});
