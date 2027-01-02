import { describe, expect, it } from "vitest";

import { createSweep } from "./sweep.js";
import { equatorialToHorizontalMatrix, horizontalToAltAz } from "../astro.js";
import { DEG, mat3, mat3TransformVec3, mat3Transpose, wrapAngle } from "../math.js";

const precession = Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);

// A sky with the Sun (and Moon) at a given altitude and azimuth, in degrees.
const sceneOf = ({ lst, latitude, altitude, azimuth }) => {
  const toStars = mat3Transpose(equatorialToHorizontalMatrix(lst, latitude * DEG, mat3()));
  const direction = mat3TransformVec3(toStars, [
    Math.cos(altitude * DEG) * Math.sin(azimuth * DEG),
    Math.cos(altitude * DEG) * Math.cos(azimuth * DEG),
    Math.sin(altitude * DEG),
  ]);
  return {
    lst,
    latitude: latitude * DEG,
    sun: direction,
    moon: { direction, sun: direction, illumination: 0.5 },
    extinction: 0.1,
    frost: 0,
    aurora: 0,
    auroraHeading: 0,
    groundLight: [0, 0, 0],
  };
};

const sunAltitude = (scene) =>
  horizontalToAltAz(mat3TransformVec3(equatorialToHorizontalMatrix(scene.lst, scene.latitude, mat3()), scene.sun)).altitude / DEG;

const atacama = { lst: 6.1, latitude: -24.6, altitude: -30, azimuth: 100 };
const lapland = { lst: 0.4, latitude: 68.4, altitude: -20, azimuth: 300 };
const camera = (azimuth) => ({ azimuth, altitude: 25, fov: 100, targetFov: 100 });
const planets = { data: new Float32Array(8).fill(0.5), count: 1 };

const setOff = (sweep, from, to, fromCamera = camera(350), toCamera = camera(10)) => {
  const taken = sweep.capture({ scene: from, precession, camera: fromCamera, clockPlanets: planets, horizon: "a" });
  sweep.start(taken, { scene: to, precession, camera: toCamera, horizon: "b" });
  return toCamera;
};

const step = (sweep, target, seconds) => {
  sweep.advance(seconds);
  const scene = { ...target };
  sweep.apply(scene, precession);
  return scene;
};

describe("the sweep between two skies", () => {
  it("starts where the viewer is and ends exactly where it was going", () => {
    const sweep = createSweep(1);
    const to = sceneOf(lapland);
    const going = setOff(sweep, sceneOf(atacama), to);
    const first = step(sweep, to, 0);
    expect(wrapAngle(first.lst - atacama.lst)).toBeCloseTo(0, 5);
    expect(first.latitude).toBeCloseTo(atacama.latitude * DEG, 5);
    expect(sweep.view(going).azimuth % 360).toBeCloseTo(-10, 5);

    const last = step(sweep, to, 1);
    expect(sweep.active).toBe(false);
    expect(last.lst).toBe(to.lst);
    expect(sweep.view(going)).toEqual({ azimuth: 10, altitude: 25, fov: 100 });
  });

  it("does not bring the Sun up on the way between two nights", () => {
    const sweep = createSweep(1);
    const to = sceneOf(lapland);
    setOff(sweep, sceneOf(atacama), to);
    for (let index = 0; index < 20; index += 1) {
      expect(sunAltitude(step(sweep, to, 0.05))).toBeLessThan(-19.9);
    }
  });

  it("can be interrupted without a jump", () => {
    const sweep = createSweep(1);
    const first = sceneOf(lapland);
    const going = setOff(sweep, sceneOf(atacama), first);
    const shown = step(sweep, first, 0.4);
    const view = sweep.view(going);

    const back = sceneOf(atacama);
    const next = setOff(sweep, shown, back, going, camera(180));
    const resumed = step(sweep, back, 0);
    expect(wrapAngle(resumed.lst - shown.lst)).toBeCloseTo(0, 5);
    expect(resumed.latitude).toBeCloseTo(shown.latitude, 5);
    expect(wrapAngle((sweep.view(next).azimuth - view.azimuth) * DEG)).toBeCloseTo(0, 5);
  });

  it("dissolves one horizon into the next, and then keeps only that", () => {
    const sweep = createSweep(1);
    const to = sceneOf(lapland);
    setOff(sweep, sceneOf(atacama), to);
    step(sweep, to, 0.5);
    expect(sweep.base("now")).toBe("a");
    expect(sweep.overlays([])).toEqual([{ place: "b", mix: 0.5 }]);
    step(sweep, to, 0.5);
    expect(sweep.base("now")).toBe("now");
    expect(sweep.overlays([])).toEqual([]);
  });

  it("cuts straight there when motion is reduced", () => {
    const sweep = createSweep(0);
    const to = sceneOf(lapland);
    const going = setOff(sweep, sceneOf(atacama), to);
    expect(sweep.active).toBe(false);
    expect(step(sweep, to, 0).lst).toBe(to.lst);
    expect(sweep.view(going).azimuth).toBe(10);
  });
});
