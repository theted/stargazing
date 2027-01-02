// The size of the canvas, and how a place's view is composed for it.

import { RENDER_TUNING } from "../config.js";
import { DEG, clamp, mat3TransformVec3 } from "../math.js";
import { altitudeForHorizon } from "../projection.js";
import { horizontalToAltAz, raDecToVector, skyToHorizontalMatrix } from "../astro.js";

const ORION = raDecToVector(83.8 * DEG, -1.2 * DEG);

/**
 * @typedef {object} Size
 * @property {number} width  Drawing buffer, in device pixels.
 * @property {number} height
 * @property {number} cssWidth
 * @property {number} cssHeight
 * @property {number} pixelRatio
 * @property {() => boolean} resize  Fits the canvas to its box; true when the box changed.
 */

/** @returns {Size} */
export const createSize = (canvas, dprCap) => {
  const size = {
    width: 1,
    height: 1,
    cssWidth: 1,
    cssHeight: 1,
    pixelRatio: 1,
    resize: () => {
      const bounds = canvas.getBoundingClientRect();
      const previous = [size.cssWidth, size.cssHeight];
      size.cssWidth = Math.max(1, bounds.width || window.innerWidth);
      size.cssHeight = Math.max(1, bounds.height || window.innerHeight);
      size.pixelRatio = Math.min(window.devicePixelRatio || 1, dprCap);
      size.width = Math.max(1, Math.round(size.cssWidth * size.pixelRatio));
      size.height = Math.max(1, Math.round(size.cssHeight * size.pixelRatio));

      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
      }

      return previous[0] !== size.cssWidth || previous[1] !== size.cssHeight;
    },
  };

  return size;
};

// A place's framing depends on the screen: resolve its horizon line to an altitude.
export const frameView = (view, { cssWidth, cssHeight }) => ({
  ...view,
  altitude:
    view.altitude ??
    clamp(
      altitudeForHorizon(cssWidth, cssHeight, view.fov, RENDER_TUNING.projectionAlpha, view.horizon ?? 0.8),
      5,
      65
    ),
});

// Turns toward what is worth seeing tonight: Orion if it is up, else the Moon. While it
// is still light, the place's own view.
export const faceTonight = (view, clock) => {
  if (!clock.night.tonight || clock.night.dawn > -6) return view;
  const toHorizontal = skyToHorizontalMatrix(clock.time, clock.place);
  const target = [ORION, clock.moon.direction]
    .map((direction) => mat3TransformVec3(toHorizontal, direction))
    .find((direction) => direction[2] > 0.2);
  return target ? { ...view, azimuth: horizontalToAltAz(target).azimuth / DEG } : view;
};
