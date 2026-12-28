// The year's major meteor showers (IMO working list): radiant at maximum (J2000 degrees),
// the days either side of the peak on which the shower is active, the zenithal hourly
// rate at the peak and how sharply that rate falls away.

import { DEG, clamp } from "./math.js";
import { raDecToVector } from "./astro.js";

const DAY = 86400000;

export const SHOWERS = [
  { name: "Quadrantids", month: 1, day: 3, before: 6, after: 9, ra: 230, dec: 49, zhr: 110, falloff: 0.6 },
  { name: "Lyrids", month: 4, day: 22, before: 8, after: 8, ra: 271, dec: 34, zhr: 18, falloff: 0.22 },
  { name: "Eta Aquariids", month: 5, day: 6, before: 17, after: 22, ra: 338, dec: -1, zhr: 50, falloff: 0.08 },
  { name: "Southern Delta Aquariids", month: 7, day: 30, before: 18, after: 24, ra: 340, dec: -16, zhr: 25, falloff: 0.09 },
  { name: "Perseids", month: 8, day: 12, before: 26, after: 12, ra: 48, dec: 58, zhr: 100, falloff: 0.2 },
  { name: "Draconids", month: 10, day: 8, before: 2, after: 2, ra: 262, dec: 54, zhr: 5, falloff: 0.2 },
  { name: "Orionids", month: 10, day: 21, before: 19, after: 17, ra: 95, dec: 16, zhr: 20, falloff: 0.12 },
  { name: "Leonids", month: 11, day: 17, before: 11, after: 13, ra: 152, dec: 22, zhr: 15, falloff: 0.39 },
  { name: "Geminids", month: 12, day: 14, before: 10, after: 6, ra: 112, dec: 33, zhr: 150, falloff: 0.3 },
  { name: "Ursids", month: 12, day: 22, before: 5, after: 4, ra: 217, dec: 76, zhr: 10, falloff: 0.6 },
].map((shower) => ({ ...shower, radiant: raDecToVector(shower.ra * DEG, shower.dec * DEG) }));

// Whole days from the nearest year's peak to `date` (negative before it).
const daysFromPeak = (shower, date) => {
  const year = date.getUTCFullYear();
  const offsets = [year - 1, year, year + 1].map(
    (candidate) => (date.getTime() - Date.UTC(candidate, shower.month - 1, shower.day, 12)) / DAY
  );
  return Math.round(offsets.reduce((best, value) => (Math.abs(value) < Math.abs(best) ? value : best)));
};

// The strongest shower active on `date`, with its current zenithal hourly rate, or null.
export const activeShower = (date) => {
  let best = null;

  for (const shower of SHOWERS) {
    const days = daysFromPeak(shower, date);
    if (days < -shower.before || days > shower.after) continue;
    // Compared before the floor, so two fading showers do not tie on it.
    const strength = shower.zhr * Math.pow(10, -shower.falloff * Math.abs(days));
    if (!best || strength > best.strength) best = { ...shower, strength, rate: Math.max(2, strength) };
  }

  return best;
};

// Meteors per minute to show: a steady sporadic background plus the shower, which scales
// with the height of its radiant. Far denser than reality, as the sky is a picture.
export const meteorMix = (shower, radiantSinAltitude, sporadicPerMinute) => {
  const extra = shower ? (6 * shower.rate * clamp(radiantSinAltitude, 0, 1)) / 150 : 0;
  const rate = sporadicPerMinute + extra;
  return { rate, showerShare: rate > 0 ? extra / rate : 0 };
};
