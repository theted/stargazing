// A change of place or night is not a cut: the sky turns to its new state and the new
// horizon dissolves over the old one.
//
// The clock, the place and the camera jump to where they are going at once. What is drawn
// lags behind by an offset that shrinks to nothing, so another choice made on the way
// simply starts from what is on screen. Sun and Moon are carried across the observer's
// sky (altitude and azimuth), not among the stars, so that going from one night to
// another never swings the Sun up on the way.

import { DEG, TAU, clamp, mat3, mat3Multiply, mat3TransformVec3, mat3Transpose, normalize3, wrapAngle } from "../math.js";
import { equatorialToHorizontalMatrix, horizontalToAltAz } from "../astro.js";
import { STAR_STRIDE } from "../stars.js";

export const SWEEP_SECONDS = 1.2;
// Horizons that can be on screen at once, when choices come faster than they dissolve.
const MAX_HORIZONS = 3;
const ANGLES = new Set(["lst", "sunAzimuth", "moonAzimuth", "auroraHeading"]);

export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const toVector = (altitude, azimuth) => [
  Math.cos(altitude) * Math.sin(azimuth),
  Math.cos(altitude) * Math.cos(azimuth),
  Math.sin(altitude),
];

const matrixOf = (scene, precession) =>
  mat3Multiply(equatorialToHorizontalMatrix(scene.lst, scene.latitude, mat3()), precession);

// Everything about a scene that can be carried across, as plain numbers.
const measure = (scene, precession) => {
  const matrix = matrixOf(scene, precession);
  const sun = horizontalToAltAz(mat3TransformVec3(matrix, scene.sun));
  const moon = horizontalToAltAz(mat3TransformVec3(matrix, scene.moon.direction));
  return {
    lst: scene.lst,
    latitude: scene.latitude,
    sunAltitude: sun.altitude,
    sunAzimuth: sun.azimuth,
    moonAltitude: moon.altitude,
    moonAzimuth: moon.azimuth,
    illumination: scene.moon.illumination,
    extinction: scene.extinction,
    frost: scene.frost,
    aurora: scene.aurora,
    auroraHeading: scene.auroraHeading,
    groundRed: scene.groundLight[0],
    groundGreen: scene.groundLight[1],
    groundBlue: scene.groundLight[2],
  };
};

const difference = (from, to) =>
  Object.fromEntries(
    Object.keys(to).map((key) => [key, ANGLES.has(key) ? wrapAngle(from[key] - to[key]) : from[key] - to[key]])
  );

// Degrees, the short way round.
const turn = (degrees) => wrapAngle(degrees * DEG) / DEG;

/**
 * @typedef {object} Scene  What is in the sky, as prepareFrame reads it.
 * @property {number} lst
 * @property {number} latitude  Radians.
 * @property {Float32Array | number[]} sun  Toward the Sun, J2000.
 * @property {{ direction: number[], sun: number[], illumination: number }} moon
 * @property {number} extinction  The place's k, before the atmosphere layer.
 * @property {number} frost
 * @property {number} aurora
 * @property {number} auroraHeading  Radians.
 * @property {ArrayLike<number>} groundLight
 */

/** @param {number} seconds  0 cuts straight there. */
export const createSweep = (seconds) => {
  let elapsed = 0;
  let active = false;
  let offset = null;
  let viewOffset = null;
  let fromPlanets = null;
  let planets = null;
  // Place uniforms from the bottom up, each with the moment it began to appear.
  let horizons = [];
  let clockTime = 0;

  // The share of the way still to go.
  const remaining = () => 1 - easeInOut(clamp(elapsed / seconds, 0, 1));

  const sweep = {
    get active() {
      return active;
    },
    // Drops whatever is under way: what is drawn next is where things are.
    stop: () => {
      active = false;
      horizons = [];
    },
    // What is on screen now; take it before moving the clock or the camera.
    capture: ({ scene, precession, camera, clockPlanets, horizon }) => ({
      scene: measure(scene, precession),
      view: sweep.view(camera),
      planets: Float32Array.from((active ? planets : clockPlanets).data),
      horizon,
    }),
    // Sets off from `from` toward the scene and camera as they are now.
    start: (from, { scene, precession, camera, horizon }) => {
      if (!seconds) return;
      offset = difference(from.scene, measure(scene, precession));
      viewOffset = {
        azimuth: turn(from.view.azimuth - camera.azimuth),
        altitude: from.view.altitude - camera.altitude,
        fov: from.view.fov - camera.fov,
      };
      fromPlanets = from.planets;
      planets = { data: Float32Array.from(from.planets), count: from.planets.length / STAR_STRIDE };

      if (horizons.length === 0) horizons = [{ place: from.horizon, born: -Infinity }];
      if (horizons.at(-1).place !== horizon) horizons = [...horizons, { place: horizon, born: clockTime }].slice(-MAX_HORIZONS);
      elapsed = 0;
      active = true;
    },
    advance: (dt) => {
      clockTime += dt;
      if (!active) return;
      elapsed += dt;
      // A horizon that has fully appeared hides those under it.
      const solid = horizons.findLastIndex(({ born }) => (clockTime - born) / seconds >= 1);
      horizons = horizons.slice(Math.max(solid, 0));
      if (elapsed >= seconds) {
        active = false;
        horizons = [];
      }
    },
    // Moves the scene back toward where the sweep has got to.
    apply: (scene, precession) => {
      if (!active) return;
      const left = remaining();
      const target = measure(scene, precession);
      const at = (key) => target[key] + offset[key] * left;

      scene.lst = (at("lst") + TAU) % TAU;
      scene.latitude = at("latitude");
      const toStars = mat3Transpose(matrixOf(scene, precession));
      scene.sun = mat3TransformVec3(toStars, toVector(at("sunAltitude"), at("sunAzimuth")));
      scene.moon = {
        direction: mat3TransformVec3(toStars, toVector(at("moonAltitude"), at("moonAzimuth"))),
        sun: scene.sun,
        illumination: at("illumination"),
      };
      scene.extinction = at("extinction");
      scene.frost = at("frost");
      scene.aurora = at("aurora");
      scene.auroraHeading = at("auroraHeading");
      scene.groundLight = [at("groundRed"), at("groundGreen"), at("groundBlue")];
    },
    // The camera as drawn: `camera` is where it is going.
    view: (camera) => {
      if (!active) return { azimuth: camera.azimuth, altitude: camera.altitude, fov: camera.fov };
      const left = remaining();
      return {
        azimuth: camera.azimuth + viewOffset.azimuth * left,
        altitude: camera.altitude + viewOffset.altitude * left,
        fov: camera.fov + viewOffset.fov * left,
      };
    },
    // The viewer takes hold: the camera stays where it is seen, and the sky goes on.
    releaseCamera: (camera) => {
      if (!active) return;
      const shown = sweep.view(camera);
      camera.azimuth = shown.azimuth;
      camera.altitude = shown.altitude;
      camera.fov = shown.fov;
      camera.targetFov = shown.fov;
      camera.glide = null;
      viewOffset = { azimuth: 0, altitude: 0, fov: 0 };
    },
    // The planets on their way between two nights, in the star layout.
    planets: (to) => {
      const left = remaining();
      for (let start = 0; start < planets.data.length; start += STAR_STRIDE) {
        const mix = (index) => to.data[start + index] + (fromPlanets[start + index] - to.data[start + index]) * left;
        planets.data.set(normalize3([mix(0), mix(1), mix(2)]), start);
        for (let index = 3; index < STAR_STRIDE; index += 1) planets.data[start + index] = mix(index);
      }
      return planets;
    },
    // The horizon to draw first, or `current` when nothing is dissolving.
    base: (current) => horizons[0]?.place ?? current,
    // Those to lay over it, as { place, mix }, written into `out`.
    overlays: (out) => {
      out.length = 0;
      for (let index = 1; index < horizons.length; index += 1) {
        const { place, born } = horizons[index];
        out.push({ place, mix: easeInOut(clamp((clockTime - born) / seconds, 0, 1)) });
      }
      return out;
    },
  };

  return sweep;
};
