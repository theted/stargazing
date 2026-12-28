// Where the Sun and the naked-eye planets are on a given date.
//
// Keplerian elements and their rates from Standish, "Keplerian Elements for Approximate
// Positions of the Major Planets" (JPL, table 1: 1800–2050 AD), good to a few
// arcminutes, which is far below a pixel. Magnitudes follow Mallama & Hilton (2018).
// Directions come back as equatorial unit vectors (J2000), like the star catalogue.

import { DEG, TAU, clamp } from "./math.js";
import { julianDate } from "./astro.js";

const OBLIQUITY = 23.43928 * DEG;

//            a (au)       e            I (°)         L (°)          ϖ (°)          Ω (°)
// rates per Julian century follow on the second line of each body.
const ELEMENTS = {
  mercury: [
    [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
    [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  ],
  venus: [
    [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
    [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
  ],
  earth: [
    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0],
    [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  ],
  mars: [
    [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  ],
  jupiter: [
    [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  ],
  saturn: [
    [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  ],
};

// Visual magnitude from distances (au) and phase angle (degrees).
const MAGNITUDES = {
  mercury: (i) => -0.613 + i * (6.328e-2 + i * (-1.6336e-3 + i * (3.3644e-5 + i * (-3.4265e-7 + i * (1.6893e-9 - i * 3.0334e-12))))),
  venus: (i) => -4.384 + i * (-1.044e-3 + i * (3.687e-4 + i * (-2.814e-6 + i * 8.938e-9))),
  mars: (i) => -1.601 + i * (2.267e-2 - i * 1.302e-4),
  jupiter: (i) => -9.395 + i * (3.7e-4 + i * 6.16e-4),
  // The rings add a few tenths when open; a fixed share is close enough here.
  saturn: (i) => -9.05 + 0.044 * i,
};

// Colour indices (B−V) of the planets as seen by eye.
const COLOR_INDEX = { mercury: 0.93, venus: 0.82, mars: 1.36, jupiter: 0.83, saturn: 1.04 };

export const PLANETS = Object.keys(MAGNITUDES);

const centuriesSinceJ2000 = (date) => (julianDate(date) - 2451545) / 36525;

const solveKepler = (meanAnomaly, eccentricity) => {
  let E = meanAnomaly + eccentricity * Math.sin(meanAnomaly);
  for (let iteration = 0; iteration < 8; iteration += 1) {
    E -= (E - eccentricity * Math.sin(E) - meanAnomaly) / (1 - eccentricity * Math.cos(E));
  }
  return E;
};

// Heliocentric position in the J2000 ecliptic frame, in au.
export const heliocentricPosition = (body, T) => {
  const [base, rate] = ELEMENTS[body];
  const [a, e, inclination, meanLongitude, perihelion, node] = base.map((value, index) => value + rate[index] * T);
  const I = inclination * DEG;
  const Omega = node * DEG;
  const omega = (perihelion - node) * DEG;
  const M = ((((meanLongitude - perihelion) * DEG) % TAU) + TAU) % TAU;
  const E = solveKepler(M, e);

  const x = a * (Math.cos(E) - e);
  const y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(omega);
  const sw = Math.sin(omega);
  const cO = Math.cos(Omega);
  const sO = Math.sin(Omega);
  const cI = Math.cos(I);
  const sI = Math.sin(I);

  return [
    (cw * cO - sw * sO * cI) * x + (-sw * cO - cw * sO * cI) * y,
    (cw * sO + sw * cO * cI) * x + (-sw * sO + cw * cO * cI) * y,
    sw * sI * x + cw * sI * y,
  ];
};

export const eclipticToEquatorial = ([x, y, z]) => [
  x,
  Math.cos(OBLIQUITY) * y - Math.sin(OBLIQUITY) * z,
  Math.sin(OBLIQUITY) * y + Math.cos(OBLIQUITY) * z,
];

// North ecliptic pole as an equatorial unit vector.
export const ECLIPTIC_POLE = eclipticToEquatorial([0, 0, 1]);

const unit = (v) => {
  const length = Math.hypot(...v);
  return v.map((value) => value / length);
};

export const sunDirection = (date) => {
  const earth = heliocentricPosition("earth", centuriesSinceJ2000(date));
  return unit(eclipticToEquatorial(earth.map((value) => -value)));
};

// [{ name, direction, magnitude, colorIndex, elongation }] for the five naked-eye planets.
export const planetPositions = (date) => {
  const T = centuriesSinceJ2000(date);
  const earth = heliocentricPosition("earth", T);
  const R = Math.hypot(...earth);

  return PLANETS.map((name) => {
    const helio = heliocentricPosition(name, T);
    const geo = helio.map((value, index) => value - earth[index]);
    const r = Math.hypot(...helio);
    const distance = Math.hypot(...geo);
    const phase = Math.acos(clamp((r * r + distance * distance - R * R) / (2 * r * distance), -1, 1)) / DEG;
    const elongation = Math.acos(clamp((R * R + distance * distance - r * r) / (2 * R * distance), -1, 1)) / DEG;

    return {
      name,
      direction: unit(eclipticToEquatorial(geo)),
      magnitude: MAGNITUDES[name](phase) + 5 * Math.log10(r * distance),
      colorIndex: COLOR_INDEX[name],
      elongation,
    };
  });
};
