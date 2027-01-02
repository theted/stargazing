// Runtime: owns the WebGL context, input, resize/visibility handling and the animation
// loop, and turns settings + time into the per-frame state the renderer draws.

import { QUALITY_TIERS, RENDER_TUNING, SKY_DEFAULTS } from "./config.js";
import { getPlace } from "./places.js";
import { planetPositions, sunDirection } from "./ephemeris.js";
import {
  SIDEREAL_RATE,
  airmass,
  equatorialToHorizontalMatrix,
  horizontalToAltAz,
  localSiderealTime,
  precessionMatrix,
  raDecToVector,
  skyToHorizontalMatrix,
  zenithDirection,
} from "./astro.js";
import { createCamera, dragCamera, glideCamera, releaseCamera, setCameraView, updateCamera, zoomCamera } from "./camera.js";
import { DEG, clamp, dot3, mat3, mat3Multiply, mat3Row, mat3TransformVec3, mat3Transpose, normalize3, slerp3, smoothstep } from "./math.js";
import { altitudeForHorizon, createViewport, horizontalToViewMatrix, projectDirection, unprojectPoint } from "./projection.js";
import { STAR_STRIDE, createBrightStarData, createPlanetData, generateBandStars } from "./stars.js";
import {
  createMeteorSystem,
  createSatelliteSystem,
  spawnMeteor,
  satellitePosition,
  satelliteVisibility,
  updateMeteors,
  updateSatellites,
} from "./events.js";
import { activeShower, meteorMix } from "./showers.js";
import { describeMoon, moonState } from "./moon.js";
import { dawnAltitude, duskBefore, isMidnightSun, openingMoment } from "./night.js";
import { createTwilight, updateTwilight } from "./twilight.js";
import { HEXAGON, hexagonGlow, hexagonInSeason } from "./hexagon.js";
import { createPlaceUniforms } from "./render/placeUniforms.js";
import { MAX_DYNAMIC_STARS, createRenderer } from "./render/renderer.js";

const TIME_WRAP_SECONDS = 4096;
const ORION = raDecToVector(83.8 * DEG, -1.2 * DEG);
// The Moon's true radius, and how much larger it is drawn: at its real 2 px its phase
// could not be seen, much as photographs of the night use a longer lens for it.
const MOON_RADIUS = 0.26 * DEG;
const MOON_SCALE = 3.2;
// How much light the Moon and the Sun throw on water, in the shader's display-linear units.
const MOON_GLADE = 0.016;
const SUN_GLADE = 0.05;
// How often (in sky time) the Moon's place is worked out again, and the planets'.
const MOON_REFRESH_MS = 60000;
const PLANET_REFRESH_MS = 3600000;
const DAY_MS = 86400000;
// The colour an aurora lends the ground, and how strongly ground that is grey under the
// stars takes on the blue of twilight.
const AURORA_ON_GROUND = [0.0012, 0.005, 0.0026];
const TWILIGHT_ON_GROUND = 22;

export const detectQuality = () => {
  if (typeof window === "undefined") return "medium";
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (coarse) return cores >= 8 ? "medium" : "low";
  return cores >= 8 ? "high" : "medium";
};

const definedEntries = (object = {}) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

export const mergeSettings = (options = {}) => ({
  ...SKY_DEFAULTS,
  ...definedEntries(options),
  layers: { ...SKY_DEFAULTS.layers, ...definedEntries(options.layers) },
});

export const createSky = (canvas, options = {}) => {
  const settings = mergeSettings(options);
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: "high-performance",
  });

  if (!gl) {
    throw new Error("WebGL2 is not available.");
  }

  const qualityName = settings.quality === "auto" ? detectQuality() : settings.quality;
  const quality = Object.hasOwn(QUALITY_TIERS, qualityName) ? QUALITY_TIERS[qualityName] : QUALITY_TIERS.medium;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  const brightStars = createBrightStarData({ colorSaturation: RENDER_TUNING.starSaturation });
  // Field stars wait for the baked galaxy so they can follow its clouds and lanes.
  let fieldStars = { data: new Float32Array(0), count: 0, limit: 0 };
  let planets = { data: new Float32Array(0), count: 0 };
  // Everything on the GPU lives in the renderer, so a lost context is healed by making
  // a new one.
  const buildRenderer = () =>
    createRenderer(gl, {
      bakeSize: quality.bakeSize,
      brightStars,
      fieldStars,
      planets,
      trailSegments: quality.trailSegments,
    });
  let renderer = buildRenderer();

  // Once the galaxy is baked: read its light back (asynchronously), then scatter the
  // faint stars along it a few milliseconds per frame so the intro never stutters.
  const bandStars = { read: null, task: null, dust: null, done: false };
  const SLICE_MILLISECONDS = 5;

  const advanceBandStars = () => {
    if (bandStars.done || !renderer.bakeDone) return;

    if (!bandStars.read) {
      bandStars.read = renderer.readMilkyWayLuminanceAsync(128);
      return;
    }

    if (!bandStars.task) {
      const map = bandStars.read.poll();
      if (map) {
        bandStars.task = generateBandStars({
          ...map,
          fieldCount: quality.fieldStars,
          dustCount: quality.dustStars,
          fieldSaturation: RENDER_TUNING.fieldStarSaturation,
          fieldBandShare: RENDER_TUNING.fieldBandShare,
        });
      }
      return;
    }

    const deadline = performance.now() + SLICE_MILLISECONDS;
    let step;
    do {
      step = bandStars.task.next();
    } while (!step.done && performance.now() < deadline);

    if (step.done) {
      fieldStars = step.value.field;
      bandStars.dust = step.value.dust;
      renderer.setFieldStars(step.value.field);
      renderer.setDustStars(step.value.dust);
      bandStars.done = true;
    }
  };

  let place = getPlace(settings.place);
  let placeUniforms = createPlaceUniforms(place);
  // The night on show: the moment it opened on and what the calendar holds for it.
  const night = { opening: 0, start: 0, dawn: 0, tonight: false, date: null, shower: null };
  // The radiant in the horizontal frame now, or null outside any shower.
  const radiantNow = () => (night.shower ? mat3TransformVec3(matrices.equatorialToHorizontal, night.shower.radiant) : null);
  const camera = createCamera(settings.view ?? { ...place.view, altitude: 25 });
  const meteors = createMeteorSystem({ rate: RENDER_TUNING.meteorsPerMinute });
  const satellites = createSatelliteSystem({ rate: RENDER_TUNING.satellitesPerMinute });

  const state = {
    width: 1,
    height: 1,
    cssWidth: 1,
    cssHeight: 1,
    pixelRatio: 1,
    lst: 0,
    time: 0,
    // The one clock: the moment being shown, in milliseconds UTC. `lst` follows from it.
    skyTime: 0,
    moon: null,
    moonTime: 0,
    planetTime: 0,
    moonlight: 0,
    introElapsed: settings.intro ? 0 : RENDER_TUNING.introSeconds,
    trailAngle: 0,
    auroraTime: 200,
    // The Sun's altitude in degrees, and whether it is on its way up.
    sunAltitude: -90,
    sunClimbs: false,
    // Changes of place or night fade through darkness: curtain 1 = fully visible, and
    // `pending` is what to show once it has closed: { place, keepView, again }.
    curtain: 1,
    pending: null,
    lastFrame: 0,
    frameHandle: 0,
    running: false,
    contextLost: false,
    // True while the view is still the place's own composition (not dragged), so it can
    // be recomposed when the screen changes shape.
    framed: !settings.view,
    fps: 0,
    fpsFrames: 0,
    fpsElapsed: 0,
  };

  // "Equatorial" is J2000 here, as in the catalogue: the precession to the night's own
  // equator is folded into equatorialToHorizontal and everything derived from it.
  const matrices = {
    precession: mat3(),
    equatorialOfDateToHorizontal: mat3(),
    equatorialToHorizontal: mat3(),
    horizontalToView: mat3(),
    equatorialToView: mat3(),
    viewToHorizontal: mat3(),
    horizontalToEquatorial: mat3(),
  };

  const frame = {
    width: 1,
    height: 1,
    cx: 0,
    cy: 0,
    scale: 1,
    equatorialToView: matrices.equatorialToView,
    horizontalToView: matrices.horizontalToView,
    viewToHorizontal: matrices.viewToHorizontal,
    horizontalToEquatorial: matrices.horizontalToEquatorial,
    zenith: new Float32Array(3),
    // The celestial pole of the night, which everything turns around.
    pole: new Float32Array([0, 0, 1]),
    sun: new Float32Array(3),
    sunHorizontal: new Float32Array(3),
    twilight: createTwilight(),
    // What lays a glade across the water, the Moon or a low Sun: direction and light.
    lamp: new Float32Array([0, 0, 1]),
    lampLight: new Float32Array(3),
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
    place: placeUniforms,
  };

  // ─── The night ────────────────────────────────────────────────────────────

  const updateMoon = () => {
    state.moonTime = state.skyTime;
    state.moon = moonState(state.skyTime, zenithDirection(state.skyTime, place));
  };

  const updatePlanets = () => {
    state.planetTime = state.skyTime;
    precessionMatrix(state.skyTime, matrices.precession);
    frame.pole.set(mat3Row(matrices.precession, 2));
    frame.sun.set(sunDirection(state.skyTime));
    planets = createPlanetData(state.skyTime, { colorSaturation: RENDER_TUNING.starSaturation });
    renderer.setPlanets(planets);
  };

  // Moves the clock; whatever it has outrun is worked out again.
  const setClock = (moment) => {
    state.skyTime = moment;
    state.lst = localSiderealTime(moment, place.longitude);
    if (Math.abs(moment - state.moonTime) >= MOON_REFRESH_MS) updateMoon();
    if (Math.abs(moment - state.planetTime) >= PLANET_REFRESH_MS) updatePlanets();
  };

  const findOpening = () => openingMoment(place, settings);

  const beginNight = () => {
    night.opening = findOpening();
    night.tonight = settings.tonight;
    night.date = new Date(night.opening);
    night.shower = activeShower(night.date);
    night.dawn = dawnAltitude(night.opening, place);
    night.start = night.opening;
    setClock(night.start);
    // Parallax moves the Moon between places even at the same moment.
    updateMoon();
  };

  // The same night once more: Tonight from ten, a place's own night from its dusk, so
  // that all of it is seen and not only the hours after the view was taken.
  const repeatNight = () => {
    night.start = night.tonight ? night.opening : duskBefore(night.opening, place);
    setClock(night.start);
  };

  // The page may sleep for days, so the calendar is looked at again every minute.
  let dateChecked = Date.now();
  const checkDate = () => {
    if (Date.now() - dateChecked < 60000) return;
    dateChecked = Date.now();
    if (night.tonight && !state.pending && findOpening() !== night.opening) {
      state.pending = { place: settings.place, keepView: true };
    }
  };

  // Turns toward what is worth seeing tonight: Orion if it is up, else the Moon. While it
  // is still light, the place's own view.
  const faceTonight = (view) => {
    if (!settings.tonight || night.dawn > -6) return view;
    const toHorizontal = skyToHorizontalMatrix(state.skyTime, place);
    const target = [ORION, state.moon.direction]
      .map((direction) => mat3TransformVec3(toHorizontal, direction))
      .find((direction) => direction[2] > 0.2);
    return target ? { ...view, azimuth: horizontalToAltAz(target).azimuth / DEG } : view;
  };

  const advanceNight = (seconds) => {
    setClock(state.skyTime + seconds * 1000);
  };

  const watchForDawn = () => {
    // Dawn has broken (or, in a polar night, a whole day has passed).
    const over = (state.sunClimbs && state.sunAltitude > night.dawn) || state.skyTime - night.start > DAY_MS;
    if (over && !state.pending) state.pending = { place: settings.place, keepView: true, again: true };
  };

  const lightLamp = (direction, strength, color) => {
    const air = airmass(Math.asin(clamp(direction[2], -1, 1)));
    const up = strength * smoothstep(-0.01, 0.02, direction[2]);
    frame.lamp.set(direction);
    frame.lampLight.set(color.map((value, channel) => value * up * Math.exp(-frame.extinction[channel] * air)));
  };

  // Where the Moon goes on screen and how it is lit, or null when it cannot be seen.
  const moonFrame = (viewport, fade) => {
    const moon = state.moon;
    const horizontal = mat3TransformVec3(matrices.equatorialToHorizontal, moon.direction);
    state.moonlight = Math.pow(moon.illumination, 2.2) * smoothstep(-0.02, 0.25, horizontal[2]);
    if (frame.sunHorizontal[2] > -0.01) lightLamp(frame.sunHorizontal, SUN_GLADE * fade, [1, 0.8, 0.5]);
    else lightLamp(horizontal, MOON_GLADE * Math.pow(moon.illumination, 1.5) * fade, [1, 0.94, 0.84]);
    if (horizontal[2] < -0.03) return null;

    const view = mat3TransformVec3(matrices.equatorialToView, moon.direction);
    const centre = projectDirection(view, viewport);
    if (!centre) return null;

    // Screen directions toward a point on the sphere: a short step from the Moon.
    const screenToward = (target) => {
      const stepped = normalize3(moon.direction.map((value, index) => value + 0.01 * target[index]));
      const point = projectDirection(mat3TransformVec3(matrices.equatorialToView, stepped), viewport) ?? centre;
      const length = Math.hypot(point[0] - centre[0], point[1] - centre[1]) || 1;
      return [(point[0] - centre[0]) / length, (point[1] - centre[1]) / length];
    };

    const up = screenToward([0, 0, 1]);
    const sunward = screenToward(moon.sun.map((value, index) => value - moon.direction[index]));
    const cosPhase = clamp(2 * moon.illumination - 1, -1, 1);
    const sinPhase = Math.sqrt(1 - cosPhase * cosPhase);
    const lit = [
      (sunward[0] * up[1] - sunward[1] * up[0]) * sinPhase,
      (sunward[0] * up[0] + sunward[1] * up[1]) * sinPhase,
      cosPhase,
    ];
    const air = airmass(Math.asin(clamp(horizontal[2], -1, 1)));

    return {
      x: centre[0],
      y: centre[1],
      radius: Math.max((MOON_SCALE * viewport.scale * MOON_RADIUS) / 2, 7 * state.pixelRatio),
      up,
      light: lit,
      illumination: moon.illumination,
      tint: Array.from(frame.extinction, (k) => Math.exp(-k * air) * fade),
    };
  };

  // ─── Size ─────────────────────────────────────────────────────────────────

  const resize = () => {
    const bounds = canvas.getBoundingClientRect();
    const previous = [state.cssWidth, state.cssHeight];
    state.cssWidth = Math.max(1, bounds.width || window.innerWidth);
    state.cssHeight = Math.max(1, bounds.height || window.innerHeight);
    state.pixelRatio = Math.min(window.devicePixelRatio || 1, quality.dprCap);
    state.width = Math.max(1, Math.round(state.cssWidth * state.pixelRatio));
    state.height = Math.max(1, Math.round(state.cssHeight * state.pixelRatio));

    if (canvas.width !== state.width || canvas.height !== state.height) {
      canvas.width = state.width;
      canvas.height = state.height;
    }

    return previous[0] !== state.cssWidth || previous[1] !== state.cssHeight;
  };

  // Turning a phone would otherwise leave the old tilt, with the horizon off screen.
  const recompose = () => {
    if (!state.framed) return;
    const { altitude } = frameView({ ...place.view, fov: camera.targetFov });
    if (camera.glide) camera.glide.altitude = altitude;
    else camera.altitude = altitude;
  };

  // A place's framing depends on the screen: resolve its horizon line to an altitude.
  const frameView = (view) => ({
    ...view,
    altitude:
      view.altitude ??
      clamp(
        altitudeForHorizon(state.cssWidth, state.cssHeight, view.fov, RENDER_TUNING.projectionAlpha, view.horizon ?? 0.8),
        5,
        65
      ),
  });

  // The planets that can be picked out now, in words, or null.
  const visiblePlanets = () => {
    if (!settings.layers.planets) return null;
    const lost = -2.5 * Math.log10(frame.twilight.starlight);
    const names = planetPositions(state.skyTime)
      .filter(({ direction, magnitude }) => magnitude + lost < 2.5 && dot3(direction, frame.zenith) > 0.05)
      .sort((a, b) => a.magnitude - b.magnitude)
      .map(({ name }) => name[0].toUpperCase() + name.slice(1));
    if (names.length === 0) return null;
    const last = names.pop();
    return names.length ? `${names.join(", ")} and ${last} are up` : `${last} is up`;
  };

  // How strongly the Winter Hexagon shows: in season, all six stars up, and only now
  // and then. With reduced motion it simply stays, very faint.
  const hexagonStrength = () => {
    if (!settings.layers.hexagon || !hexagonInSeason(night.date) || state.trailAngle > 1e-4) return 0;
    if (HEXAGON.some((corner) => dot3(corner, frame.zenith) < 0.01)) return 0;
    return reducedMotion ? 0.5 : hexagonGlow(state.time);
  };

  // ─── Frame state ──────────────────────────────────────────────────────────

  const prepareFrame = () => {
    const viewport = createViewport(state.width, state.height, camera.fov, RENDER_TUNING.projectionAlpha);
    const tuning = RENDER_TUNING;
    const latitude = place.latitude * DEG;

    equatorialToHorizontalMatrix(state.lst, latitude, matrices.equatorialOfDateToHorizontal);
    mat3Multiply(matrices.equatorialOfDateToHorizontal, matrices.precession, matrices.equatorialToHorizontal);
    horizontalToViewMatrix(camera.azimuth, camera.altitude, 0, matrices.horizontalToView);
    mat3Multiply(matrices.horizontalToView, matrices.equatorialToHorizontal, matrices.equatorialToView);
    mat3Transpose(matrices.horizontalToView, matrices.viewToHorizontal);
    mat3Transpose(matrices.equatorialToHorizontal, matrices.horizontalToEquatorial);
    frame.zenith.set(mat3Row(matrices.equatorialToHorizontal, 2));

    frame.sunHorizontal.set(mat3TransformVec3(matrices.equatorialToHorizontal, frame.sun));
    state.sunAltitude = Math.asin(clamp(frame.sunHorizontal[2], -1, 1)) / DEG;
    state.sunClimbs = frame.sunHorizontal[0] > 0;
    // Without air there is no twilight, only the black sky and the stars.
    updateTwilight(frame.twilight, settings.layers.atmosphere ? state.sunAltitude : -90);

    const intro = smoothstep(0, 1, state.introElapsed / tuning.introSeconds) * smoothstep(0, 1, state.curtain);
    // Dark adaptation: the sky brightens first, the faintest stars arrive last. In
    // twilight the eye closes down again, for all the light of the night alike.
    const exposure = tuning.exposure * Math.max(intro * intro, 1e-4) * frame.twilight.starlight;
    const zoomBoost = Math.pow(tuning.referenceFov / camera.fov, tuning.zoomGain * 2);
    const k = settings.layers.atmosphere ? place.atmosphere.extinction * 0.921 : 0;

    frame.width = state.width;
    frame.height = state.height;
    frame.cx = viewport.cx;
    frame.cy = viewport.cy;
    frame.scale = viewport.scale;
    frame.time = state.time;
    frame.exposure = exposure;
    frame.fade = intro;
    frame.referenceMagnitude = tuning.referenceMagnitude + 2.5 * Math.log10(exposure * zoomBoost);
    frame.extinction.set(tuning.extinctionColor.map((factor) => factor * k));
    frame.sigma = tuning.psfSigma * state.pixelRatio;
    frame.skirtSigma = tuning.skirtSigma * state.pixelRatio;
    frame.glowSigma = tuning.glowSigma * state.pixelRatio;
    frame.maxRadius = 0.2 * Math.min(state.width, state.height);
    frame.twinkle = settings.layers.twinkle && !reducedMotion ? tuning.twinkle : 0;
    frame.trailAngle = state.trailAngle;
    // Untrailed faint stars would sit as static dots among the trails, so they fade.
    frame.trailDimming = 2.2 * smoothstep(0, 2 * DEG, state.trailAngle);
    // Moonlight washes out the faint sky, as it does outside.
    frame.moon = moonFrame(viewport, intro);
    const moonlight = state.moonlight;
    frame.referenceMagnitude -= 0.8 * moonlight;
    frame.milkyWayGain = tuning.milkyWayGain * (1 - 0.7 * moonlight);
    frame.moonlight = moonlight;
    // Frost hangs in the air in the winter half of the year, while the Sun is on the
    // other side of the equator.
    const frosty = settings.layers.atmosphere && frame.sun[2] * place.latitude < 0 ? (place.atmosphere.frost ?? 0) : 0;
    frame.halo = state.sunAltitude < -0.6 ? tuning.moonHalo * frosty * moonlight : 0;
    frame.hexagon = hexagonStrength() * intro * (1 - 0.5 * moonlight) * frame.twilight.starlight;
    // By daylight the aurora is lost, and not worth drawing.
    const auroraShows = settings.layers.aurora && frame.twilight.starlight > 0.004;
    frame.auroraStrength = auroraShows ? place.atmosphere.aurora * intro : 0;
    frame.auroraTime = state.auroraTime;
    // Snow and sand pick up the sky's light; an aurora tints the ground green, and
    // twilight turns snow blue.
    for (let channel = 0; channel < 3; channel += 1) {
      const starlit = placeUniforms.groundLight[channel];
      frame.groundLight[channel] =
        starlit * frame.twilight.starlight +
        frame.auroraStrength * frame.twilight.starlight * AURORA_ON_GROUND[channel] +
        starlit * TWILIGHT_ON_GROUND * frame.twilight.overhead[channel];
    }
    frame.auroraHeading = (place.atmosphere.auroraHeading ?? 0) * DEG;
    // The zodiacal light only shows once twilight has gone, and never beside the Moon.
    frame.zodiacal = tuning.zodiacalLight * smoothstep(-12, -20, state.sunAltitude) * (1 - 0.8 * moonlight);
    frame.layers = settings.layers;
    frame.place = placeUniforms;
    return frame;
  };

  // ─── Meteors and satellites ───────────────────────────────────────────────

  const writeDynamicStar = (horizontal, magnitude, color) => {
    if (frame.dynamicCount >= MAX_DYNAMIC_STARS) return;
    const direction = mat3TransformVec3(matrices.horizontalToEquatorial, horizontal);
    frame.dynamicStars.set([...direction, magnitude, ...color, 0.5], frame.dynamicCount * STAR_STRIDE);
    frame.dynamicCount += 1;
  };

  const updateEvents = (dt) => {
    const enabled = !reducedMotion && state.introElapsed > RENDER_TUNING.introSeconds * 0.5;
    const radiant = radiantNow();
    const mix = meteorMix(night.shower, radiant ? radiant[2] : 0, RENDER_TUNING.meteorsPerMinute);
    meteors.rate = mix.rate;
    meteors.showerShare = mix.showerShare;
    updateMeteors(meteors, enabled && settings.layers.meteors ? dt : 0, radiant);
    updateSatellites(satellites, enabled && settings.layers.satellites ? dt : 0);

    frame.meteors.length = 0;
    frame.dynamicCount = 0;

    if (settings.layers.meteors) {
      for (const meteor of meteors.active) {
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
      }
    }

    if (settings.layers.satellites) {
      for (const satellite of satellites.active) {
        const visibility = satelliteVisibility(satellite);
        if (visibility > 1e-3) {
          writeDynamicStar(satellitePosition(satellite), satellite.magnitude - 2.5 * Math.log10(visibility), [1, 0.97, 0.92]);
        }
      }
    }
  };

  // ─── Loop ─────────────────────────────────────────────────────────────────

  const tick = (now) => {
    state.frameHandle = window.requestAnimationFrame(tick);
    const dt = state.lastFrame ? clamp((now - state.lastFrame) / 1000, 0, 0.1) : 1 / 60;
    state.lastFrame = now;

    state.fpsFrames += 1;
    state.fpsElapsed += dt;
    if (state.fpsElapsed >= 0.5) {
      state.fps = state.fpsFrames / state.fpsElapsed;
      state.fpsFrames = 0;
      state.fpsElapsed = 0;
    }

    const timeScale = reducedMotion ? Math.min(settings.timeScale, 1) : settings.timeScale;
    checkDate();
    // A racing clock must not run on into the day while the dawn fades out.
    advanceNight((state.pending?.again ? Math.min(timeScale, 60) : timeScale) * dt);

    // A trail grows like a real exposure (at least over a few seconds) and retracts
    // quickly when the shutter closes.
    const targetTrail = (settings.trails / 60 / 24) * Math.PI * 2 * 1.0027379;
    if (state.trailAngle < targetTrail) {
      const growth = Math.max(SIDEREAL_RATE * timeScale, targetTrail / 4);
      state.trailAngle = Math.min(targetTrail, state.trailAngle + growth * dt);
    } else {
      state.trailAngle = Math.max(targetTrail, state.trailAngle - Math.max(state.trailAngle, 0.05) * 1.5 * dt);
    }
    state.time = (state.time + dt) % TIME_WRAP_SECONDS;

    if (state.pending) {
      // Dawn closes more slowly than a change of place.
      state.curtain = Math.max(0, state.curtain - dt / (state.pending.again ? 2.4 : 0.7));
      if (state.curtain === 0) {
        if (state.pending.again) repeatNight();
        else applyPlace(state.pending.place, state.pending);
        state.pending = null;
      }
    } else {
      state.curtain = Math.min(1, state.curtain + dt / 1.6);
    }
    // Aurora drifts in real time, a little quicker when the sky is racing.
    state.auroraTime += dt * (reducedMotion ? 0.2 : 1 + Math.min(timeScale, 120) / 60);
    state.introElapsed += dt;
    updateCamera(camera, dt);

    if (resize()) recompose();
    prepareFrame();
    watchForDawn();
    updateEvents(dt);
    renderer.draw(frame);

    advanceBandStars();
  };

  const start = () => {
    if (state.running) return;
    state.running = true;
    state.lastFrame = 0;
    state.frameHandle = window.requestAnimationFrame(tick);
  };

  const stop = () => {
    state.running = false;
    window.cancelAnimationFrame(state.frameHandle);
  };

  const handleVisibility = () => (document.hidden || state.contextLost ? stop() : start());

  // The browser may take the GPU away (driver reset, sleep, too many tabs). Asking to
  // have it back means preventing the default; every resource then has to be remade.
  const handleContextLost = (event) => {
    event.preventDefault();
    state.contextLost = true;
    stop();
  };

  const handleContextRestored = () => {
    state.contextLost = false;
    renderer = buildRenderer();
    if (bandStars.done) {
      renderer.setDustStars(bandStars.dust);
    } else if (!bandStars.task) {
      bandStars.read = null; // the pending read-back belonged to the old context
    }
    handleVisibility();
  };

  // ─── Input ────────────────────────────────────────────────────────────────

  const pointers = new Map();
  let lastMoveTime = 0;
  let pinchDistance = 0;

  const degreesPerPixel = () => camera.fov / Math.sqrt(state.cssWidth * state.cssHeight);

  const handlePointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
    canvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastMoveTime = performance.now();
    camera.velocityAzimuth = 0;
    camera.velocityAltitude = 0;
    canvas.style.cursor = "grabbing";

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  const handlePointerMove = (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;

    const now = performance.now();
    const dt = (now - lastMoveTime) / 1000;
    lastMoveTime = now;
    const current = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, current);

    if (pointers.size === 1) {
      state.framed = false;
      dragCamera(camera, current.x - previous.x, current.y - previous.y, degreesPerPixel(), dt);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDistance > 0 && distance > 0) {
        state.framed = false;
        zoomCamera(camera, pinchDistance / distance);
      }
      pinchDistance = distance;
    }
  };

  const handlePointerUp = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size === 0) {
      releaseCamera(camera, (performance.now() - lastMoveTime) / 1000);
      canvas.style.cursor = "grab";
    }
    pinchDistance = 0;
  };

  const handleDoubleClick = (event) => {
    const bounds = canvas.getBoundingClientRect();
    api.triggerMeteor({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
  };

  const handleWheel = (event) => {
    event.preventDefault();
    const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    state.framed = false;
    zoomCamera(camera, Math.exp(pixels * 0.0012));
  };

  const listeners = [];
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  };

  if (settings.interactive) {
    canvas.style.cursor = "grab";
    canvas.style.touchAction = "none";
    listen(canvas, "pointerdown", handlePointerDown);
    listen(canvas, "pointermove", handlePointerMove);
    listen(canvas, "pointerup", handlePointerUp);
    listen(canvas, "pointercancel", handlePointerUp);
    listen(canvas, "wheel", handleWheel, { passive: false });
    listen(canvas, "dblclick", handleDoubleClick);
  }

  listen(document, "visibilitychange", handleVisibility);
  listen(canvas, "webglcontextlost", handleContextLost);
  listen(canvas, "webglcontextrestored", handleContextRestored);

  // ─── Public API ───────────────────────────────────────────────────────────

  const applyPlace = (key, { keepView = false } = {}) => {
    place = getPlace(key);
    settings.place = key;
    placeUniforms = createPlaceUniforms(place);
    // A URL's sidereal time describes the first view only.
    settings.lst = undefined;
    beginNight();
    meteors.active.length = 0;
    satellites.active.length = 0;
    if (!keepView) {
      setCameraView(camera, frameView(faceTonight(place.view)));
      state.framed = true;
    }
  };

  const api = {
    get settings() {
      return settings;
    },
    get place() {
      return place;
    },
    get camera() {
      return camera;
    },
    // The moment being shown.
    get date() {
      return new Date(state.skyTime);
    },
    // How light the sky is, 0 at night to 1 by day, for whatever is laid over it.
    get daylight() {
      return settings.layers.atmosphere ? smoothstep(-9, -3, state.sunAltitude) : 0;
    },
    get localSiderealTime() {
      return state.lst;
    },
    get hexagonSeason() {
      return hexagonInSeason(night.date);
    },
    // Lines for the caption about what is special in this sky right now.
    get notes() {
      const radiant = radiantNow();
      const lines = [];
      if (night.tonight) lines.push(`Tonight from ten o'clock. ${describeMoon(state.moon)}`);
      if (state.sunAltitude > -0.8) {
        lines.push(isMidnightSun(state.skyTime, place) ? "The Sun does not set tonight" : "The Sun is still up");
      }
      if (frame.halo > 0.002) lines.push("A halo of ice around the Moon");
      const planets = visiblePlanets();
      if (planets) lines.push(planets);
      if (settings.layers.meteors && radiant && radiant[2] > 0.05 && state.sunAltitude < -8) lines.push(`${night.shower.name.replace(/s$/, "")} meteor shower`);
      if (frame.hexagon > 0.3) lines.push("The Winter Hexagon");
      return lines;
    },
    get placeKey() {
      return settings.place;
    },
    // Switches site, fading through darkness unless `immediate`.
    setPlace: (key, { immediate = false } = {}) => {
      if (immediate) {
        applyPlace(key);
        state.pending = null;
      } else if (key !== settings.place || state.pending) {
        // A choice made during the dawn fade gets its own framing. The setting changes at
        // once, so that what is saved is what was chosen.
        settings.place = key;
        state.pending = { place: key };
      }
    },
    setTimeScale: (value) => {
      settings.timeScale = Math.max(0, value);
    },
    setTrails: (minutes) => {
      settings.trails = Math.max(0, minutes);
    },
    // Switches between each place's composed night and tonight's real one.
    setTonight: (enabled, { immediate = false } = {}) => {
      settings.tonight = Boolean(enabled);
      if (immediate) {
        applyPlace(settings.place);
        state.pending = null;
      } else {
        state.pending = { place: state.pending?.place ?? settings.place };
      }
    },
    setLayer: (name, enabled) => {
      settings.layers[name] = Boolean(enabled);
    },
    resetView: () => {
      state.framed = true;
      glideCamera(camera, frameView(faceTonight(place.view)));
    },
    // Launches a meteor now, optionally through a point given in CSS pixels;
    // `fireball: true` forces a bright one.
    triggerMeteor: ({ fireball = false, x, y } = {}) => {
      let first = true;
      const random = () => (first && fireball ? ((first = false), 0) : meteors.random());
      let near = null;
      if (x !== undefined && y !== undefined) {
        const viewport = createViewport(state.width, state.height, camera.fov, RENDER_TUNING.projectionAlpha);
        const view = unprojectPoint(x * state.pixelRatio, (state.cssHeight - y) * state.pixelRatio, viewport);
        near = mat3TransformVec3(matrices.viewToHorizontal, view);
      }
      meteors.active.push(spawnMeteor(random, radiantNow(), near, meteors.showerShare));
    },
    getStats: () => ({
      fps: state.fps,
      width: state.width,
      height: state.height,
      quality: qualityName,
      stars: brightStars.count + fieldStars.count,
      dustStars: renderer.dustCount,
      fieldLimit: fieldStars.limit,
      bakeDone: renderer.bakeDone,
    }),
    dispose: () => {
      stop();
      listeners.forEach((remove) => remove());
      renderer.dispose();
    },
  };

  resize();
  beginNight();
  if (!settings.view) setCameraView(camera, frameView(faceTonight(place.view)));
  start();
  return api;
};
