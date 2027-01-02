// The one owner of what the renderer draws from: the frame object, with the matrices and
// every value its shaders share. It is made once and rewritten in place each frame.

import { RENDER_TUNING } from "../config.js";
import { DEG, clamp, dot3, mat3, mat3Multiply, mat3Row, mat3TransformVec3, mat3Transpose, smoothstep } from "../math.js";
import { equatorialToHorizontalMatrix } from "../astro.js";
import { createViewport, horizontalToViewMatrix } from "../projection.js";
import { createTwilight, updateTwilight } from "../twilight.js";
import { HEXAGON, hexagonGlow, hexagonInSeason } from "../hexagon.js";
import { STAR_STRIDE } from "../stars.js";
import { MAX_DYNAMIC_STARS } from "../render/renderer.js";
import { moonFrame } from "./moonFrame.js";

// The colour an aurora lends the ground, and how strongly ground that is grey under the
// stars takes on the blue of twilight.
const AURORA_ON_GROUND = [0.0012, 0.005, 0.0026];
const TWILIGHT_ON_GROUND = 22;

/**
 * @typedef {ReturnType<typeof createFrame>} Frame
 * "Equatorial" is J2000 here, as in the catalogue: the precession to the night's own
 * equator is folded into equatorialToHorizontal and everything derived from it.
 */

/**
 * @param {{ settings: import("../settings.js").Settings, clock: import("./clock.js").SkyClock,
 *   quality: object, qualityName: string }} sky
 */
export const createFrame = ({ settings, clock, quality, qualityName }) => ({
  width: 1,
  height: 1,
  cx: 0,
  cy: 0,
  scale: 1,
  equatorialOfDateToHorizontal: mat3(),
  equatorialToHorizontal: mat3(),
  equatorialToView: mat3(),
  horizontalToView: mat3(),
  viewToHorizontal: mat3(),
  horizontalToEquatorial: mat3(),
  zenith: new Float32Array(3),
  pole: clock.pole,
  sun: clock.sun,
  sunHorizontal: new Float32Array(3),
  // The Sun's altitude in degrees, and whether it is on its way up.
  sunAltitude: -90,
  sunClimbs: false,
  twilight: createTwilight(),
  // What lays a glade across the water, the Moon or a low Sun: direction and light.
  lamp: new Float32Array([0, 0, 1]),
  lampLight: new Float32Array(3),
  moon: null,
  moonlight: 0,
  halo: 0,
  zodiacal: 0,
  extinction: new Float32Array(3),
  time: 0,
  exposure: 1,
  fade: 1,
  referenceMagnitude: RENDER_TUNING.referenceMagnitude,
  alpha: RENDER_TUNING.projectionAlpha,
  sigma: 1,
  skirtSigma: 1,
  glowSigma: 1,
  haloRatio: new Float32Array([RENDER_TUNING.skirtRatio, RENDER_TUNING.glowRatio]),
  haloKnee: new Float32Array([RENDER_TUNING.skirtKnee, RENDER_TUNING.glowKnee]),
  fieldBoost: RENDER_TUNING.fieldBoost,
  dustBoost: RENDER_TUNING.dustBoost,
  maxRadius: 100,
  twinkle: 1,
  milkyWayGain: RENDER_TUNING.milkyWayGain,
  hexagon: 0,
  trailAngle: 0,
  trailStars: quality.trailStars,
  trailGain: RENDER_TUNING.trailGain,
  trailFade: RENDER_TUNING.trailFade,
  trailDimming: 0,
  vignette: RENDER_TUNING.vignette,
  auroraStrength: 0,
  groundLight: new Float32Array(3),
  auroraTime: 0,
  auroraHeading: 0,
  meteors: [],
  dynamicStars: new Float32Array(MAX_DYNAMIC_STARS * STAR_STRIDE),
  dynamicCount: 0,
  bakeTiles: qualityName === "high" ? 6 : 3,
  debug: { allsky: 1, stars: 2, dust: 3 }[settings.debug] ?? 0,
  layers: settings.layers,
  place: null,
  // Horizons dissolving in over `place` during a sweep, as { place, mix }.
  overlays: [],
});

/**
 * The scene as the clock and the place have it; a sweep may then move it (sweep.js).
 * Reuses `scene`, so that a still sky costs nothing new.
 * @param {Partial<import("./sweep.js").Scene>} scene
 * @param {import("./clock.js").SkyClock} clock
 * @param {object} placeUniforms  From createPlaceUniforms.
 * @returns {import("./sweep.js").Scene}
 */
export const readScene = (scene, clock, placeUniforms) => {
  const { atmosphere, latitude } = clock.place;
  scene.lst = clock.lst;
  scene.latitude = latitude * DEG;
  scene.sun = clock.sun;
  scene.moon = clock.moon;
  scene.extinction = atmosphere.extinction;
  // Frost hangs in the air in the winter half of the year, while the Sun is on the
  // other side of the equator.
  scene.frost = clock.sun[2] * latitude < 0 ? (atmosphere.frost ?? 0) : 0;
  scene.aurora = atmosphere.aurora;
  scene.auroraHeading = (atmosphere.auroraHeading ?? 0) * DEG;
  scene.groundLight = placeUniforms.groundLight;
  return scene;
};

// How strongly the Winter Hexagon shows: in season, all six stars up, and only now
// and then. With reduced motion it simply stays, very faint.
const hexagonStrength = (frame, { settings, clock, time, trailAngle, reducedMotion }) => {
  if (!settings.layers.hexagon || !hexagonInSeason(clock.night.date) || trailAngle > 1e-4) return 0;
  if (HEXAGON.some((corner) => dot3(corner, frame.zenith) < 0.01)) return 0;
  return reducedMotion ? 0.5 : hexagonGlow(time);
};

/**
 * Writes this moment into the frame. Meteors and satellites are added by transients.js.
 * @param {Frame} frame
 * @param {object} sky
 * @param {import("../settings.js").Settings} sky.settings
 * @param {import("./clock.js").SkyClock} sky.clock
 * @param {import("./sweep.js").Scene} sky.scene
 * @param {import("./framing.js").Size} sky.size
 * @param {{ azimuth: number, altitude: number, fov: number }} sky.view  The camera as drawn.
 * @param {{ time: number, introElapsed: number, curtain: number, trailAngle: number, auroraTime: number }} sky.motion
 * @param {boolean} sky.reducedMotion
 */
export const prepareFrame = (frame, { settings, clock, scene, size, view, motion, reducedMotion }) => {
  const viewport = createViewport(size.width, size.height, view.fov, RENDER_TUNING.projectionAlpha);
  const tuning = RENDER_TUNING;

  equatorialToHorizontalMatrix(scene.lst, scene.latitude, frame.equatorialOfDateToHorizontal);
  mat3Multiply(frame.equatorialOfDateToHorizontal, clock.precession, frame.equatorialToHorizontal);
  horizontalToViewMatrix(view.azimuth, view.altitude, 0, frame.horizontalToView);
  mat3Multiply(frame.horizontalToView, frame.equatorialToHorizontal, frame.equatorialToView);
  mat3Transpose(frame.horizontalToView, frame.viewToHorizontal);
  mat3Transpose(frame.equatorialToHorizontal, frame.horizontalToEquatorial);
  frame.zenith.set(mat3Row(frame.equatorialToHorizontal, 2));

  frame.sun = scene.sun;
  frame.sunHorizontal.set(mat3TransformVec3(frame.equatorialToHorizontal, frame.sun));
  frame.sunAltitude = Math.asin(clamp(frame.sunHorizontal[2], -1, 1)) / DEG;
  frame.sunClimbs = frame.sunHorizontal[0] > 0;
  // Without air there is no twilight, only the black sky and the stars.
  updateTwilight(frame.twilight, settings.layers.atmosphere ? frame.sunAltitude : -90);

  const intro = smoothstep(0, 1, motion.introElapsed / tuning.introSeconds) * smoothstep(0, 1, motion.curtain);
  // Dark adaptation: the sky brightens first, the faintest stars arrive last. In
  // twilight the eye closes down again, for all the light of the night alike.
  const exposure = tuning.exposure * Math.max(intro * intro, 1e-4) * frame.twilight.starlight;
  const zoomBoost = Math.pow(tuning.referenceFov / view.fov, tuning.zoomGain * 2);
  const k = settings.layers.atmosphere ? scene.extinction * 0.921 : 0;

  frame.width = size.width;
  frame.height = size.height;
  frame.cx = viewport.cx;
  frame.cy = viewport.cy;
  frame.scale = viewport.scale;
  frame.time = motion.time;
  frame.exposure = exposure;
  frame.fade = intro;
  frame.referenceMagnitude = tuning.referenceMagnitude + 2.5 * Math.log10(exposure * zoomBoost);
  frame.extinction.set(tuning.extinctionColor.map((factor) => factor * k));
  frame.sigma = tuning.psfSigma * size.pixelRatio;
  frame.skirtSigma = tuning.skirtSigma * size.pixelRatio;
  frame.glowSigma = tuning.glowSigma * size.pixelRatio;
  frame.maxRadius = 0.2 * Math.min(size.width, size.height);
  frame.twinkle = settings.layers.twinkle && !reducedMotion ? tuning.twinkle : 0;
  frame.trailAngle = motion.trailAngle;
  // Untrailed faint stars would sit as static dots among the trails, so they fade.
  frame.trailDimming = 2.2 * smoothstep(0, 2 * DEG, motion.trailAngle);
  // Moonlight washes out the faint sky, as it does outside.
  frame.moon = moonFrame(frame, { moon: scene.moon, viewport, fade: intro, pixelRatio: size.pixelRatio });
  const { moonlight } = frame;
  frame.referenceMagnitude -= 0.8 * moonlight;
  frame.milkyWayGain = tuning.milkyWayGain * (1 - 0.7 * moonlight);
  const frosty = settings.layers.atmosphere ? scene.frost : 0;
  frame.halo = frame.sunAltitude < -0.6 ? tuning.moonHalo * frosty * moonlight : 0;
  frame.hexagon =
    hexagonStrength(frame, { settings, clock, time: motion.time, trailAngle: motion.trailAngle, reducedMotion }) *
    intro *
    (1 - 0.5 * moonlight) *
    frame.twilight.starlight;
  // By daylight the aurora is lost, and not worth drawing.
  const auroraShows = settings.layers.aurora && frame.twilight.starlight > 0.004;
  frame.auroraStrength = auroraShows ? scene.aurora * intro : 0;
  frame.auroraTime = motion.auroraTime;
  // Snow and sand pick up the sky's light; an aurora tints the ground green, and
  // twilight turns snow blue.
  for (let channel = 0; channel < 3; channel += 1) {
    const starlit = scene.groundLight[channel];
    frame.groundLight[channel] =
      starlit * frame.twilight.starlight +
      frame.auroraStrength * frame.twilight.starlight * AURORA_ON_GROUND[channel] +
      starlit * TWILIGHT_ON_GROUND * frame.twilight.overhead[channel];
  }
  frame.auroraHeading = scene.auroraHeading;
  // The zodiacal light only shows once twilight has gone, and never beside the Moon.
  frame.zodiacal = tuning.zodiacalLight * smoothstep(-12, -20, frame.sunAltitude) * (1 - 0.8 * moonlight);
  frame.layers = settings.layers;
  return frame;
};
