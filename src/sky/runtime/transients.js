// Meteors and satellites in the running sky: advances events.js and writes what is in
// flight into the frame.

import { RENDER_TUNING } from "../config.js";
import { clamp, mat3TransformVec3, slerp3, smoothstep } from "../math.js";
import { createViewport, unprojectPoint } from "../projection.js";
import { STAR_STRIDE } from "../stars.js";
import {
  createMeteorSystem,
  createSatelliteSystem,
  spawnMeteor,
  satellitePosition,
  satelliteVisibility,
  updateMeteors,
  updateSatellites,
} from "../events.js";
import { meteorMix } from "../showers.js";
import { MAX_DYNAMIC_STARS } from "../render/renderer.js";

/**
 * The shower radiant in the horizontal frame now, or null outside any shower.
 * @param {import("./clock.js").SkyClock} clock
 * @param {import("./frame.js").Frame} frame
 */
export const radiantNow = (clock, frame) =>
  clock.night.shower ? mat3TransformVec3(frame.equatorialToHorizontal, clock.night.shower.radiant) : null;

/** @param {{ clock: import("./clock.js").SkyClock, frame: import("./frame.js").Frame, size: import("./framing.js").Size }} sky */
export const createTransients = ({ clock, frame, size }) => {
  const meteors = createMeteorSystem({ rate: RENDER_TUNING.meteorsPerMinute });
  const satellites = createSatelliteSystem({ rate: RENDER_TUNING.satellitesPerMinute });

  const writeDynamicStar = (horizontal, magnitude, color) => {
    if (frame.dynamicCount >= MAX_DYNAMIC_STARS) return;
    const direction = mat3TransformVec3(frame.horizontalToEquatorial, horizontal);
    frame.dynamicStars.set([...direction, magnitude, ...color, 0.5], frame.dynamicCount * STAR_STRIDE);
    frame.dynamicCount += 1;
  };

  const writeMeteor = (meteor) => {
    const head = meteor.age / meteor.duration;
    const afterglow = Math.max(0, meteor.age - meteor.duration) / meteor.trainLife;
    const lightCurve = Math.pow(Math.sin(Math.PI * clamp(head, 0.02, 1)), 0.6);
    const burning = head <= 1 ? 1 : Math.exp(-(head - 1) * 8);
    frame.meteors.push({
      start: meteor.start,
      end: meteor.end,
      head,
      wake: meteor.fireball ? 0.16 : 0.09,
      brightness: meteor.brightness * 0.32 * frame.twilight.starlight,
      train: (meteor.fireball ? 0.06 : 0.025) * smoothstep(0, 0.4, head) * Math.exp(-afterglow * 2.2),
      trainWidth: 1.6 + afterglow * 3,
      hue: meteor.hue,
    });

    const glow = meteor.brightness * lightCurve * burning;
    if (glow > 1e-3 && head <= 1.15) {
      const hot = [1 - 0.38 * meteor.hue, 0.94 + 0.06 * meteor.hue, 0.84 - 0.02 * meteor.hue];
      writeDynamicStar(slerp3(meteor.start, meteor.end, Math.min(head, 1)), 2.4 - 2.5 * Math.log10(glow), hot);
    }
  };

  const writeSatellite = (satellite) => {
    const visibility = satelliteVisibility(satellite);
    if (visibility > 1e-3) {
      writeDynamicStar(satellitePosition(satellite), satellite.magnitude - 2.5 * Math.log10(visibility), [1, 0.97, 0.92]);
    }
  };

  return {
    // `dt` is 0 while nothing new should happen; what is in flight is still written.
    update: (dt, layers) => {
      const radiant = radiantNow(clock, frame);
      const mix = meteorMix(clock.night.shower, radiant ? radiant[2] : 0, RENDER_TUNING.meteorsPerMinute);
      meteors.rate = mix.rate;
      meteors.showerShare = mix.showerShare;
      updateMeteors(meteors, layers.meteors ? dt : 0, radiant);
      updateSatellites(satellites, layers.satellites ? dt : 0);

      frame.meteors.length = 0;
      frame.dynamicCount = 0;
      if (layers.meteors) meteors.active.forEach(writeMeteor);
      if (layers.satellites) satellites.active.forEach(writeSatellite);
    },
    // Launches a meteor now, optionally through a point given in CSS pixels, seen with a
    // field of view of `fov` degrees; `fireball: true` forces a bright one.
    trigger: ({ fireball = false, x, y } = {}, fov) => {
      let first = true;
      const random = () => (first && fireball ? ((first = false), 0) : meteors.random());
      let near = null;
      if (x !== undefined && y !== undefined) {
        const viewport = createViewport(size.width, size.height, fov, RENDER_TUNING.projectionAlpha);
        const view = unprojectPoint(x * size.pixelRatio, (size.cssHeight - y) * size.pixelRatio, viewport);
        near = mat3TransformVec3(frame.viewToHorizontal, view);
      }
      meteors.active.push(spawnMeteor(random, radiantNow(clock, frame), near, meteors.showerShare));
    },
    clear: () => {
      meteors.active.length = 0;
      satellites.active.length = 0;
    },
  };
};
