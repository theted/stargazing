// The Moon in the frame: where its disc goes and how it is lit, how much it washes out
// the faint sky, and which lamp (the Moon or a low Sun) lays a glade across the water.

import { DEG, clamp, mat3TransformVec3, normalize3, smoothstep } from "../math.js";
import { airmass } from "../astro.js";
import { projectDirection } from "../projection.js";

// The Moon's true radius, and how much larger it is drawn: at its real 2 px its phase
// could not be seen, much as photographs of the night use a longer lens for it.
const MOON_RADIUS = 0.26 * DEG;
const MOON_SCALE = 3.2;
// How much light the Moon and the Sun throw on water, in the shader's display-linear units.
const MOON_GLADE = 0.016;
const SUN_GLADE = 0.05;

const lightLamp = (frame, direction, strength, color) => {
  const air = airmass(Math.asin(clamp(direction[2], -1, 1)));
  const up = strength * smoothstep(-0.01, 0.02, direction[2]);
  frame.lamp.set(direction);
  frame.lampLight.set(color.map((value, channel) => value * up * Math.exp(-frame.extinction[channel] * air)));
};

// Writes the lamp and `moonlight` into the frame, and returns where the Moon goes on
// screen and how it is lit, or null when it cannot be seen. Needs the frame's matrices,
// extinction and sunHorizontal.
export const moonFrame = (frame, { moon, viewport, fade, pixelRatio }) => {
  const horizontal = mat3TransformVec3(frame.equatorialToHorizontal, moon.direction);
  frame.moonlight = Math.pow(moon.illumination, 2.2) * smoothstep(-0.02, 0.25, horizontal[2]);
  if (frame.sunHorizontal[2] > -0.01) lightLamp(frame, frame.sunHorizontal, SUN_GLADE * fade, [1, 0.8, 0.5]);
  else lightLamp(frame, horizontal, MOON_GLADE * Math.pow(moon.illumination, 1.5) * fade, [1, 0.94, 0.84]);
  if (horizontal[2] < -0.03) return null;

  const view = mat3TransformVec3(frame.equatorialToView, moon.direction);
  const centre = projectDirection(view, viewport);
  if (!centre) return null;

  // Screen directions toward a point on the sphere: a short step from the Moon.
  const screenToward = (target) => {
    const stepped = normalize3(moon.direction.map((value, index) => value + 0.01 * target[index]));
    const point = projectDirection(mat3TransformVec3(frame.equatorialToView, stepped), viewport) ?? centre;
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
    radius: Math.max((MOON_SCALE * viewport.scale * MOON_RADIUS) / 2, 7 * pixelRatio),
    up,
    light: lit,
    illumination: moon.illumination,
    tint: Array.from(frame.extinction, (k) => Math.exp(-k * air) * fade),
  };
};
