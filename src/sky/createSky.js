// The running sky: sets up WebGL, wires the parts in runtime/ together, runs the
// animation loop and offers the public API.
//
//   runtime/clock.js       time: the moment, the night, Moon, planets, Sun
//   runtime/frame.js       what the renderer draws from: matrices and shared values
//   runtime/framing.js     canvas size and composition
//   runtime/sweep.js       turning from one sky to the next
//   runtime/transients.js  meteors and satellites
//   runtime/bandStars.js   faint stars scattered along the baked galaxy
//   runtime/input.js       drag, pinch, wheel, double click
//   runtime/notes.js       what the caption says about this sky

import { QUALITY_TIERS, RENDER_TUNING } from "./config.js";
import { detectQuality, mergeSettings } from "./settings.js";
import { SIDEREAL_RATE } from "./astro.js";
import { createCamera, glideCamera, setCameraView, updateCamera } from "./camera.js";
import { clamp } from "./math.js";
import { createBrightStarData } from "./stars.js";
import { hexagonInSeason } from "./hexagon.js";
import { createPlaceUniforms } from "./render/placeUniforms.js";
import { createRenderer } from "./render/renderer.js";
import { createSkyClock } from "./runtime/clock.js";
import { createFrame, prepareFrame, readScene } from "./runtime/frame.js";
import { SWEEP_SECONDS, createSweep } from "./runtime/sweep.js";
import { createSize, faceTonight, frameView } from "./runtime/framing.js";
import { createTransients } from "./runtime/transients.js";
import { createBandStars } from "./runtime/bandStars.js";
import { attachInput } from "./runtime/input.js";
import { daylight, skyNotes } from "./runtime/notes.js";

const TIME_WRAP_SECONDS = 4096;

/**
 * @param {HTMLCanvasElement} canvas
 * @param {Partial<import("./settings.js").Settings>} [options]
 */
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
  const bandStars = createBandStars(quality);
  let renderer = null;
  const clock = createSkyClock(settings, { onPlanets: (planets) => renderer.setPlanets(planets) });
  // Everything on the GPU lives in the renderer, so a lost context is healed by making
  // a new one.
  const buildRenderer = () =>
    createRenderer(gl, {
      bakeSize: quality.bakeSize,
      brightStars,
      fieldStars: bandStars.field,
      planets: clock.planets,
      trailSegments: quality.trailSegments,
    });
  renderer = buildRenderer();

  // One set per place, so that the renderer bakes each skyline once.
  const uniformsByPlace = new Map();
  const uniformsOf = (place) => uniformsByPlace.get(place) ?? uniformsByPlace.set(place, createPlaceUniforms(place)).get(place);
  let placeUniforms = uniformsOf(clock.place);
  const camera = createCamera(settings.view ?? { ...clock.place.view, altitude: 25 });
  const size = createSize(canvas, quality.dprCap);
  const frame = createFrame({ settings, clock, quality, qualityName });
  const transients = createTransients({ clock, frame, size });
  const sweep = createSweep(reducedMotion ? 0 : SWEEP_SECONDS);
  // What is in the sky on screen: the clock's and the place's, or on the way there.
  const scene = {};

  // Everything that runs in real time, whatever the sky's clock does.
  const motion = {
    time: 0,
    introElapsed: settings.intro ? 0 : RENDER_TUNING.introSeconds,
    trailAngle: 0,
    auroraTime: 200,
    // The dawn fades through darkness into the dusk: 1 = fully visible, and `dawning`
    // while it closes.
    curtain: 1,
    dawning: false,
  };
  const loop = { lastFrame: 0, handle: 0, running: false, contextLost: false };
  const fps = { value: 0, frames: 0, elapsed: 0 };
  // True while the view is still the place's own composition (not dragged), so it can
  // be recomposed when the screen changes shape.
  let framed = !settings.view;

  const placeView = () => frameView(faceTonight(clock.place.view, clock), size);

  // Turning a phone would otherwise leave the old tilt, with the horizon off screen.
  const recompose = () => {
    if (!framed) return;
    const { altitude } = frameView({ ...clock.place.view, fov: camera.targetFov }, size);
    if (camera.glide) camera.glide.altitude = altitude;
    else camera.altitude = altitude;
  };

  const applyPlace = (key, { keepView = false } = {}) => {
    settings.place = key;
    // A URL's sidereal time describes the first view only.
    settings.lst = undefined;
    clock.moveTo(key);
    placeUniforms = uniformsOf(clock.place);
    // A choice made during the dawn fade calls it off.
    motion.dawning = false;
    if (!keepView) {
      setCameraView(camera, placeView());
      framed = true;
    }
  };

  // At once, ending any sweep under way.
  const cutTo = (key) => {
    sweep.stop();
    applyPlace(key);
    renderer.setPlanets(clock.planets);
    transients.clear();
  };

  // The same, but seen on the way: see runtime/sweep.js.
  const sweepTo = (key, options) => {
    const from = sweep.capture({
      scene,
      precession: clock.precession,
      camera,
      clockPlanets: clock.planets,
      horizon: placeUniforms,
    });
    applyPlace(key, options);
    readScene(scene, clock, placeUniforms);
    sweep.start(from, { scene, precession: clock.precession, camera, horizon: placeUniforms });
    // Keeps `scene` at what is on screen, should another choice come before a frame does.
    sweep.apply(scene, clock.precession);
    if (!sweep.active) transients.clear();
  };

  // ─── Loop ─────────────────────────────────────────────────────────────────

  const countFrame = (dt) => {
    fps.frames += 1;
    fps.elapsed += dt;
    if (fps.elapsed >= 0.5) {
      fps.value = fps.frames / fps.elapsed;
      fps.frames = 0;
      fps.elapsed = 0;
    }
  };

  // A trail grows like a real exposure (at least over a few seconds) and retracts
  // quickly when the shutter closes.
  const updateTrail = (dt, timeScale) => {
    const target = (settings.trails / 60 / 24) * Math.PI * 2 * 1.0027379;
    if (motion.trailAngle < target) {
      const growth = Math.max(SIDEREAL_RATE * timeScale, target / 4);
      motion.trailAngle = Math.min(target, motion.trailAngle + growth * dt);
    } else {
      motion.trailAngle = Math.max(target, motion.trailAngle - Math.max(motion.trailAngle, 0.05) * 1.5 * dt);
    }
  };

  const updateCurtain = (dt) => {
    if (!motion.dawning) {
      motion.curtain = Math.min(1, motion.curtain + dt / 1.6);
      return;
    }
    motion.curtain = Math.max(0, motion.curtain - dt / 2.4);
    if (motion.curtain === 0) {
      clock.repeatNight();
      motion.dawning = false;
    }
  };

  // Carries the sky one frame further along a sweep, and returns the camera to draw.
  const updateSweep = (dt) => {
    const sweeping = sweep.active;
    sweep.advance(dt);
    readScene(scene, clock, placeUniforms);
    sweep.apply(scene, clock.precession);
    // The planets are a buffer on the GPU: rewritten on the way, and left alone after.
    if (sweeping) renderer.setPlanets(sweep.active ? sweep.planets(clock.planets) : clock.planets);
    frame.place = sweep.base(placeUniforms);
    sweep.overlays(frame.overlays);
    return sweep.view(camera);
  };

  const tick = (now) => {
    loop.handle = window.requestAnimationFrame(tick);
    const dt = loop.lastFrame ? clamp((now - loop.lastFrame) / 1000, 0, 0.1) : 1 / 60;
    loop.lastFrame = now;
    countFrame(dt);

    const timeScale = reducedMotion ? Math.min(settings.timeScale, 1) : settings.timeScale;
    if (clock.dateHasMoved()) sweepTo(settings.place, { keepView: true });
    // A racing clock must not run on into the day while the dawn fades out.
    clock.advance((motion.dawning ? Math.min(timeScale, 60) : timeScale) * dt);
    updateTrail(dt, timeScale);
    motion.time = (motion.time + dt) % TIME_WRAP_SECONDS;
    updateCurtain(dt);
    // Aurora drifts in real time, a little quicker when the sky is racing.
    motion.auroraTime += dt * (reducedMotion ? 0.2 : 1 + Math.min(timeScale, 120) / 60);
    motion.introElapsed += dt;
    updateCamera(camera, dt);

    if (size.resize()) recompose();
    const view = updateSweep(dt);
    prepareFrame(frame, { settings, clock, scene, size, view, motion, reducedMotion });
    // On the way between two skies the Sun says nothing about the night's end.
    if (!sweep.active && clock.isOver(frame.sunAltitude, frame.sunClimbs)) motion.dawning = true;
    const eventsRun = !reducedMotion && motion.introElapsed > RENDER_TUNING.introSeconds * 0.5;
    transients.update(eventsRun ? dt : 0, settings.layers);
    renderer.draw(frame);

    bandStars.advance(renderer);
  };

  const start = () => {
    if (loop.running) return;
    loop.running = true;
    loop.lastFrame = 0;
    loop.handle = window.requestAnimationFrame(tick);
  };

  const stop = () => {
    loop.running = false;
    window.cancelAnimationFrame(loop.handle);
  };

  const handleVisibility = () => (document.hidden || loop.contextLost ? stop() : start());

  // The browser may take the GPU away (driver reset, sleep, too many tabs). Asking to
  // have it back means preventing the default; every resource then has to be remade.
  const handleContextLost = (event) => {
    event.preventDefault();
    loop.contextLost = true;
    stop();
  };

  const handleContextRestored = () => {
    loop.contextLost = false;
    renderer = buildRenderer();
    bandStars.restore(renderer);
    handleVisibility();
  };

  const listeners = new AbortController();
  const { signal } = listeners;

  if (settings.interactive) {
    attachInput(canvas, {
      camera,
      size,
      signal,
      onGrab: () => sweep.releaseCamera(camera),
      onMove: () => (framed = false),
      onWish: (point) => api.triggerMeteor(point),
    });
  }

  document.addEventListener("visibilitychange", handleVisibility, { signal });
  canvas.addEventListener("webglcontextlost", handleContextLost, { signal });
  canvas.addEventListener("webglcontextrestored", handleContextRestored, { signal });

  // ─── Public API ───────────────────────────────────────────────────────────

  const api = {
    get settings() {
      return settings;
    },
    get place() {
      return clock.place;
    },
    get camera() {
      return camera;
    },
    // The moment being shown.
    get date() {
      return new Date(clock.time);
    },
    // How light the sky is, 0 at night to 1 by day, for whatever is laid over it.
    get daylight() {
      return daylight({ settings, frame });
    },
    get localSiderealTime() {
      return clock.lst;
    },
    get hexagonSeason() {
      return hexagonInSeason(clock.night.date);
    },
    // True while the sky is on its way to another place or night.
    get sweeping() {
      return sweep.active;
    },
    // Silent while the sky is on its way to something else.
    get notes() {
      return sweep.active ? [] : skyNotes({ settings, clock, frame });
    },
    get placeKey() {
      return settings.place;
    },
    // Switches site: the sky sweeps across unless `immediate` (or motion is reduced).
    setPlace: (key, { immediate = false } = {}) => {
      if (immediate) cutTo(key);
      else if (key !== settings.place) sweepTo(key);
    },
    setTimeScale: (value) => {
      settings.timeScale = Math.max(0, value);
    },
    setTrails: (minutes) => {
      settings.trails = Math.max(0, minutes);
    },
    // Switches between each place's composed night and tonight's real one.
    setTonight: (enabled, { immediate = false } = {}) => {
      if (Boolean(enabled) === settings.tonight && !immediate) return;
      settings.tonight = Boolean(enabled);
      if (immediate) cutTo(settings.place);
      else sweepTo(settings.place);
    },
    setLayer: (name, enabled) => {
      settings.layers[name] = Boolean(enabled);
    },
    resetView: () => {
      sweep.releaseCamera(camera);
      framed = true;
      glideCamera(camera, placeView());
    },
    // Launches a meteor now, optionally through a point given in CSS pixels;
    // `fireball: true` forces a bright one.
    triggerMeteor: (wish) => transients.trigger(wish, sweep.view(camera).fov),
    getStats: () => ({
      fps: fps.value,
      width: size.width,
      height: size.height,
      quality: qualityName,
      stars: brightStars.count + bandStars.field.count,
      dustStars: renderer.dustCount,
      fieldLimit: bandStars.field.limit,
      bakeDone: renderer.bakeDone,
    }),
    dispose: () => {
      stop();
      listeners.abort();
      renderer.dispose();
    },
  };

  size.resize();
  clock.moveTo(settings.place);
  readScene(scene, clock, placeUniforms);
  if (!settings.view) setCameraView(camera, placeView());
  start();
  return api;
};
