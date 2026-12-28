// What the Sun does to the sky from below the horizon, and just above it.
//
// A real twilight spans a factor of a million in brightness and the eye closes down along
// with it. Each row says, for one altitude of the Sun, how the scene looks to an eye (or
// camera) that has adapted: how many magnitudes the starlight has lost, and the colours of
// the twilight itself in display-linear light. Values between the rows are interpolated.

import { clamp, lerp } from "./math.js";

const ROWS = [
  // Sun  lost   overhead             along the horizon     how closely the glow keeps to
  //  °   mag    r     g     b        r     g     b         the Sun's side, and its height
  [-18, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.2, 0.06],
  [-15, 0.3, 0.0004, 0.0008, 0.0022, 0.016, 0.0065, 0.0016, 2.8, 0.065],
  [-12, 1.1, 0.0015, 0.004, 0.0118, 0.12, 0.042, 0.006, 2.4, 0.075],
  [-9, 2.5, 0.0048, 0.015, 0.045, 0.52, 0.17, 0.016, 2.0, 0.085],
  [-6, 4.4, 0.0115, 0.039, 0.118, 1.35, 0.46, 0.045, 1.6, 0.1],
  [-3, 6.9, 0.027, 0.084, 0.225, 1.9, 0.76, 0.1, 1.3, 0.125],
  [0, 10, 0.05, 0.14, 0.34, 2.0, 0.95, 0.18, 1.1, 0.15],
  [6, 12, 0.082, 0.205, 0.48, 1.6, 0.95, 0.3, 0.9, 0.18],
  [15, 13, 0.12, 0.31, 0.7, 0.7, 0.68, 0.6, 0.4, 0.24],
];

export const createTwilight = () => ({
  // Share of the starlight that is left, 1 in full darkness.
  starlight: 1,
  overhead: new Float32Array(3),
  horizon: new Float32Array(3),
  // Concentration toward the Sun's azimuth, and height as the sine of an altitude.
  shape: new Float32Array(2),
});

// Fills `twilight` for the Sun at `altitude` degrees; allocates nothing.
export const updateTwilight = (twilight, altitude) => {
  const sun = clamp(altitude, ROWS[0][0], ROWS.at(-1)[0]);
  let above = 1;
  while (ROWS[above][0] < sun) above += 1;
  const [a, b] = [ROWS[above - 1], ROWS[above]];
  const t = (sun - a[0]) / (b[0] - a[0]);
  const at = (column) => lerp(a[column], b[column], t);

  twilight.starlight = Math.pow(10, -0.4 * at(1));
  for (let channel = 0; channel < 3; channel += 1) {
    twilight.overhead[channel] = at(2 + channel);
    twilight.horizon[channel] = at(5 + channel);
  }
  twilight.shape[0] = at(8);
  twilight.shape[1] = at(9);
  return twilight;
};
