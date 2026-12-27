// The night being shown. Everything in the sky that depends on the date (planets, Moon,
// Sun, sidereal time, showers, the Winter Hexagon) reads one clock, and this module says
// where that clock starts:
//
//   the place's own dated night     no options
//   the same hour on another date   ?date=2027-01-03 (a full timestamp is that very moment)
//   ten in the evening              Tonight: this evening's, or that of ?date=
//   a linked sidereal time          ?lst=4.5: the nearest dark, moonless moment that has it
//
// Moments are milliseconds UTC. Clock hours are local mean solar time at the place.

import { DEG, TAU, clamp, dot3, wrapAngle } from "./math.js";
import { SIDEREAL_DAY_SECONDS, SIDEREAL_RATE, localSiderealTime, zenithDirection } from "./astro.js";
import { sunDirection } from "./ephemeris.js";
import { moonState } from "./moon.js";
import { eveningOf } from "./tonight.js";

const DAY = 86400000;
const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

// How far local mean solar time runs ahead of UTC.
export const solarOffset = (longitude) => (longitude / 360) * DAY;

// Midnight UTC of the calendar day it is on the place's own clock.
const localDay = (moment, longitude) => Math.floor((moment + solarOffset(longitude)) / DAY) * DAY;

// Sine of the Sun's altitude at the place.
export const sunHeight = (moment, place) => dot3(sunDirection(moment), zenithDirection(moment, place));

const altitudeOfSun = (moment, place) => Math.asin(clamp(sunHeight(moment, place), -1, 1)) / DEG;

// A night runs from dusk to dawn: it is over when the Sun, climbing, comes this high (in
// degrees). One that opened in brighter light, as in a northern summer, ends in the same.
export const dawnAltitude = (opening, place) => Math.max(-6, altitudeOfSun(opening, place) + 2);

// The dusk before `opening`, or `opening` itself when the Sun has been down for a day.
export const duskBefore = (opening, place) => {
  const limit = dawnAltitude(opening, place);
  const step = 5 * 60000;
  for (let moment = opening - step; moment > opening - DAY; moment -= step) {
    if (altitudeOfSun(moment, place) > limit) return moment;
  }
  return opening;
};

// Whether the Sun stays above the horizon all through the night around `moment`.
export const isMidnightSun = (moment, place) => {
  const declination = Math.asin(dot3(sunDirection(moment), zenithDirection(moment, { ...place, latitude: 90 }))) / DEG;
  return Math.abs(place.latitude + declination) > 90 - 0.83;
};

const isDark = (moment, place) => {
  if (sunHeight(moment, place) > Math.sin(-18 * DEG)) return false;
  const zenith = zenithDirection(moment, place);
  const moon = moonState(moment, zenith);
  return moon.illumination < 0.15 || dot3(moon.direction, zenith) < 0;
};

// The moment nearest to `near` when the sidereal time is `lst` (hours) and the sky dark.
export const momentOfSiderealTime = (lst, place, near) => {
  const ahead = wrapAngle((lst / 24) * TAU - localSiderealTime(near, place.longitude)) / SIDEREAL_RATE;
  const first = near + ahead * 1000;
  // Every sidereal day has it once more; the seasons move it through the day. Far north
  // some sidereal times never fall in full darkness, so remember the darkest.
  let darkest = { moment: first, height: Infinity };
  for (let days = 0; days <= 366; days += 1) {
    const step = (days % 2 ? -1 : 1) * Math.ceil(days / 2);
    const moment = first + step * SIDEREAL_DAY_SECONDS * 1000;
    if (isDark(moment, place)) return moment;
    const height = sunHeight(moment, place);
    if (height < darkest.height) darkest = { moment, height };
  }
  return darkest.moment;
};

// ?date= as { moment, bare }, or null when it is missing or unreadable.
const readDate = (text) => {
  const bare = BARE_DATE.test(text ?? "");
  const moment = Date.parse(bare ? `${text}T00:00:00Z` : text ?? "");
  return Number.isNaN(moment) ? null : { moment, bare };
};

export const openingMoment = (place, { tonight = false, date, lst, now = Date.now() } = {}) => {
  const pinned = readDate(date);
  const composed = Date.parse(place.date);

  if (tonight) {
    // A bare date means that calendar evening where you stand, not UTC midnight.
    const evening = pinned?.bare ? pinned.moment + 0.75 * DAY - solarOffset(place.longitude) : (pinned?.moment ?? now);
    return eveningOf(new Date(evening), place.longitude).getTime();
  }

  const near = pinned?.bare ? composed + pinned.moment - localDay(composed, place.longitude) : (pinned?.moment ?? composed);
  return lst === undefined ? near : momentOfSiderealTime(lst, place, near);
};
