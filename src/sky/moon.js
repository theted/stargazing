// Where the Moon is and how it is lit, from the Astronomical Almanac's low-precision
// series (good to about 0.3°), precessed to J2000 to sit among the catalogue stars and
// seen from the observer's place on Earth rather than its centre.

import { DEG, clamp, cross3, dot3, normalize3 } from "./math.js";
import { julianDate, raDecToVector } from "./astro.js";
import { ECLIPTIC_POLE, eclipticToEquatorial, sunDirection } from "./ephemeris.js";

// General precession in ecliptic longitude, degrees per Julian century.
const PRECESSION = 1.397;

const sin = (degrees) => Math.sin(degrees * DEG);
const cos = (degrees) => Math.cos(degrees * DEG);

const centuries = (date) => (julianDate(date) - 2451545) / 36525;

// Geocentric ecliptic position of date: longitude, latitude, horizontal parallax (degrees).
export const moonEcliptic = (date) => {
  const t = centuries(date);
  return {
    longitude:
      218.32 + 481267.881 * t +
      6.29 * sin(135.0 + 477198.87 * t) - 1.27 * sin(259.3 - 413335.36 * t) +
      0.66 * sin(235.7 + 890534.22 * t) + 0.21 * sin(269.9 + 954397.74 * t) -
      0.19 * sin(357.5 + 35999.05 * t) - 0.11 * sin(186.5 + 966404.03 * t),
    latitude:
      5.13 * sin(93.3 + 483202.02 * t) + 0.28 * sin(228.2 + 960400.89 * t) -
      0.28 * sin(318.3 + 6003.15 * t) - 0.17 * sin(217.6 - 407332.21 * t),
    parallax:
      0.9508 + 0.0518 * cos(135.0 + 477198.87 * t) + 0.0095 * cos(259.3 - 413335.36 * t) +
      0.0078 * cos(235.7 + 890534.22 * t) + 0.0028 * cos(269.9 + 954397.74 * t),
  };
};

// `lst` and `latitude` (radians) place the observer; omit them for the geocentric view.
export const moonState = (date, { lst, latitude } = {}) => {
  const t = centuries(date);
  const moon = moonEcliptic(date);
  let direction = eclipticToEquatorial(raDecToVector((moon.longitude - PRECESSION * t) * DEG, moon.latitude * DEG));
  const sun = sunDirection(date);
  const cosElongation = clamp(dot3(direction, sun), -1, 1);
  // The Moon waxes while it is east of the Sun along the ecliptic.
  const waxing = dot3(cross3(sun, direction), ECLIPTIC_POLE) > 0;

  if (lst !== undefined) {
    const distance = 1 / sin(moon.parallax); // Earth radii
    const observer = raDecToVector(lst, latitude);
    direction = normalize3(direction.map((value, index) => value * distance - observer[index]));
  }

  return {
    direction,
    sun,
    // Illuminated fraction of the disc, 0 (new) to 1 (full).
    illumination: (1 - cosElongation) / 2,
    waxing,
  };
};

export const describeMoon = ({ illumination, waxing }) => {
  const percent = Math.round(illumination * 100);
  if (percent <= 1) return "New moon";
  if (percent >= 99) return "Full moon";
  const shape = percent < 45 ? "crescent" : percent <= 55 ? "half" : "gibbous";
  return `${waxing ? "Waxing" : "Waning"} ${shape} moon, ${percent}% lit`;
};
