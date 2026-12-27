// The Winter Hexagon: six bright stars that rule the evening sky from December to mid
// March. It is drawn now and then as a faint figure, never as a chart.

import { DEG, smoothstep } from "./math.js";
import { raDecToVector } from "./astro.js";

// Rigel, Aldebaran, Capella, Pollux, Procyon, Sirius (J2000 degrees), in ring order.
export const HEXAGON = [
  [78.634, -8.202],
  [68.98, 16.509],
  [79.172, 45.998],
  [116.329, 28.026],
  [114.825, 5.225],
  [101.287, -16.716],
].map(([ra, dec]) => raDecToVector(ra * DEG, dec * DEG));

export const hexagonInSeason = (date) => {
  const month = date.getUTCMonth() + 1;
  return month === 12 || month <= 2 || (month === 3 && date.getUTCDate() <= 15);
};

const PERIOD_SECONDS = 64; // divides the runtime's time wrap, so it never jumps

// 0…1: absent most of the time, then breathing in and out over about twenty seconds.
export const hexagonGlow = (seconds) => {
  const t = seconds % PERIOD_SECONDS;
  return smoothstep(10, 18, t) * (1 - smoothstep(26, 36, t));
};
