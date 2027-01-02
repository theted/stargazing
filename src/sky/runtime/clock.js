// The one owner of time: the moment being shown, the night it belongs to, and everything
// that only changes when the moment does (sidereal time, Moon, planets, Sun, precession).
// night.js says which moment a night starts on; this runs it.

import { activeShower } from "../showers.js";
import { RENDER_TUNING } from "../config.js";
import { dawnAltitude, duskBefore, openingMoment } from "../night.js";
import { localSiderealTime, precessionMatrix, zenithDirection } from "../astro.js";
import { sunDirection } from "../ephemeris.js";
import { getPlace } from "../places.js";
import { moonState } from "../moon.js";
import { createPlanetData } from "../stars.js";
import { mat3, mat3Row } from "../math.js";

// How often (in sky time) the Moon's place is worked out again, and the planets'.
const MOON_REFRESH_MS = 60000;
const PLANET_REFRESH_MS = 3600000;
const DAY_MS = 86400000;
// How often (in real time) the calendar is looked at.
const DATE_CHECK_MS = 60000;

/**
 * @typedef {object} SkyClock
 * @property {import("../places.js").Place} place
 * @property {number} time  The moment being shown, in milliseconds UTC.
 * @property {number} lst  Local sidereal time then, in radians.
 * @property {ReturnType<typeof moonState>} moon
 * @property {{ data: Float32Array, count: number }} planets  In the star layout.
 * @property {Float32Array} precession  From J2000 to the equator of the night.
 * @property {Float32Array} pole  The celestial pole of the night, which everything turns around.
 * @property {Float32Array} sun  Toward the Sun, J2000.
 * @property {{ opening: number, start: number, dawn: number, tonight: boolean, date: Date, shower: ?object }} night
 * @property {(key: string) => void} moveTo  Goes to a place and begins its night.
 * @property {() => void} repeatNight
 * @property {(seconds: number) => void} advance
 * @property {() => boolean} dateHasMoved  True once Tonight has become another evening.
 * @property {(sunAltitude: number, sunClimbs: boolean) => boolean} isOver
 */

/**
 * @param {import("../settings.js").Settings} settings
 * @param {{ onPlanets: (planets: SkyClock["planets"]) => void }} hooks
 * @returns {SkyClock}
 */
export const createSkyClock = (settings, { onPlanets }) => {
  let moonTime = 0;
  let planetTime = 0;
  let dateChecked = Date.now();
  // The night on show: the moment it opened on and what the calendar holds for it.
  const night = { opening: 0, start: 0, dawn: 0, tonight: false, date: null, shower: null };

  const updateMoon = () => {
    moonTime = clock.time;
    clock.moon = moonState(clock.time, zenithDirection(clock.time, clock.place));
  };

  const updatePlanets = () => {
    planetTime = clock.time;
    precessionMatrix(clock.time, clock.precession);
    clock.pole.set(mat3Row(clock.precession, 2));
    clock.sun.set(sunDirection(clock.time));
    clock.planets = createPlanetData(clock.time, { colorSaturation: RENDER_TUNING.starSaturation });
    onPlanets(clock.planets);
  };

  // Moves the clock; whatever it has outrun is worked out again.
  const setTime = (moment) => {
    clock.time = moment;
    clock.lst = localSiderealTime(moment, clock.place.longitude);
    if (Math.abs(moment - moonTime) >= MOON_REFRESH_MS) updateMoon();
    if (Math.abs(moment - planetTime) >= PLANET_REFRESH_MS) updatePlanets();
  };

  const findOpening = () => openingMoment(clock.place, settings);

  const beginNight = () => {
    night.opening = findOpening();
    night.tonight = settings.tonight;
    night.date = new Date(night.opening);
    night.shower = activeShower(night.date);
    night.dawn = dawnAltitude(night.opening, clock.place);
    night.start = night.opening;
    setTime(night.start);
    // Parallax moves the Moon between places even at the same moment.
    updateMoon();
  };

  const clock = {
    place: getPlace(settings.place),
    time: 0,
    lst: 0,
    moon: null,
    planets: { data: new Float32Array(0), count: 0 },
    precession: mat3(),
    pole: new Float32Array([0, 0, 1]),
    sun: new Float32Array(3),
    night,
    moveTo: (key) => {
      clock.place = getPlace(key);
      beginNight();
    },
    // The same night once more: Tonight from ten, a place's own night from its dusk, so
    // that all of it is seen and not only the hours after the view was taken.
    repeatNight: () => {
      night.start = night.tonight ? night.opening : duskBefore(night.opening, clock.place);
      setTime(night.start);
    },
    advance: (seconds) => setTime(clock.time + seconds * 1000),
    // The page may sleep for days, so the calendar is looked at again every minute.
    dateHasMoved: () => {
      if (Date.now() - dateChecked < DATE_CHECK_MS) return false;
      dateChecked = Date.now();
      return night.tonight && findOpening() !== night.opening;
    },
    // Dawn has broken (or, in a polar night, a whole day has passed).
    isOver: (sunAltitude, sunClimbs) =>
      (sunClimbs && sunAltitude > night.dawn) || clock.time - night.start > DAY_MS,
  };

  return clock;
};
