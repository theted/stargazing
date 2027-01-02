// The viewer's choices: defaults, overlaid with whatever was asked for.

import { SKY_DEFAULTS } from "./config.js";

/** @typedef {typeof SKY_DEFAULTS & { lst?: number, date?: string, view?: View, debug?: string }} Settings */
/** @typedef {{ azimuth: number, altitude?: number, fov?: number, horizon?: number }} View degrees */

export const definedEntries = (object = {}) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/** @returns {Settings} */
export const mergeSettings = (options = {}) => ({
  ...SKY_DEFAULTS,
  ...definedEntries(options),
  layers: { ...SKY_DEFAULTS.layers, ...definedEntries(options.layers) },
});

// The tier of QUALITY_TIERS that suits this device.
export const detectQuality = () => {
  if (typeof window === "undefined") return "medium";
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (coarse) return cores >= 8 ? "medium" : "low";
  return cores >= 8 ? "high" : "medium";
};
