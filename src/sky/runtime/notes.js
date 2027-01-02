// Lines for the caption about what is special in this sky right now.

import { dot3, smoothstep } from "../math.js";
import { planetPositions } from "../ephemeris.js";
import { describeMoon } from "../moon.js";
import { isMidnightSun } from "../night.js";
import { radiantNow } from "./transients.js";

// The planets that can be picked out now, in words, or null.
const visiblePlanets = ({ settings, clock, frame }) => {
  if (!settings.layers.planets) return null;
  const lost = -2.5 * Math.log10(frame.twilight.starlight);
  const names = planetPositions(clock.time)
    .filter(({ direction, magnitude }) => magnitude + lost < 2.5 && dot3(direction, frame.zenith) > 0.05)
    .toSorted((a, b) => a.magnitude - b.magnitude)
    .map(({ name }) => name[0].toUpperCase() + name.slice(1));
  if (names.length === 0) return null;
  const last = names.pop();
  return names.length ? `${names.join(", ")} and ${last} are up` : `${last} is up`;
};

/**
 * @param {{ settings: import("../settings.js").Settings, clock: import("./clock.js").SkyClock,
 *   frame: import("./frame.js").Frame }} sky
 * @returns {string[]}
 */
export const skyNotes = (sky) => {
  const { settings, clock, frame } = sky;
  const { night } = clock;
  const radiant = radiantNow(clock, frame);
  const lines = [];
  if (night.tonight) lines.push(`Tonight from ten o'clock. ${describeMoon(clock.moon)}`);
  if (frame.sunAltitude > -0.8) {
    lines.push(isMidnightSun(clock.time, clock.place) ? "The Sun does not set tonight" : "The Sun is still up");
  }
  if (frame.halo > 0.002) lines.push("A halo of ice around the Moon");
  const planets = visiblePlanets(sky);
  if (planets) lines.push(planets);
  if (settings.layers.meteors && radiant && radiant[2] > 0.05 && frame.sunAltitude < -8) {
    lines.push(`${night.shower.name.replace(/s$/, "")} meteor shower`);
  }
  if (frame.hexagon > 0.3) lines.push("The Winter Hexagon");
  return lines;
};

// How light the sky is, 0 at night to 1 by day.
export const daylight = ({ settings, frame }) =>
  settings.layers.atmosphere ? smoothstep(-9, -3, frame.sunAltitude) : 0;
