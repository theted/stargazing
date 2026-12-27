import { afterEach, describe, expect, it, vi } from "vitest";

import { createSky } from "./createSky.js";
import { createViewport, horizontalToViewMatrix, projectDirection } from "./projection.js";
import { mat3TransformVec3 } from "./math.js";
import { RENDER_TUNING } from "./config.js";

// Just enough of a browser to run the loop: a WebGL context that accepts every call,
// and animation frames that run when asked.
const fakeContext = (calls) =>
  new Proxy(
    {},
    {
      get: (target, name) => {
        if (typeof name !== "string") return undefined;
        if (name === name.toUpperCase()) return name;
        return (...args) => {
          calls.push([name, args]);
          if (name === "getProgramParameter") return args[1] === "ACTIVE_UNIFORMS" ? 0 : true;
          if (name === "getShaderParameter") return true;
          if (name === "clientWaitSync") return 0;
          return {};
        };
      },
    }
  );

const createHarness = (size = { width: 1440, height: 900 }) => {
  const calls = [];
  const handlers = {};
  const frames = [];
  const canvas = {
    style: {},
    getContext: () => fakeContext(calls),
    getBoundingClientRect: () => ({ left: 0, top: 0, ...size }),
    addEventListener: (type, handler) => (handlers[type] = handler),
    removeEventListener: () => {},
  };

  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback) => frames.push(callback),
    cancelAnimationFrame: () => frames.splice(0),
  });
  vi.stubGlobal("document", { hidden: false, addEventListener: () => {}, removeEventListener: () => {} });

  let now = 1000;
  const step = () => {
    const queued = frames.splice(0);
    now += 16;
    queued.forEach((callback) => callback(now));
    return queued.length;
  };

  return { canvas, size, calls, handlers, step };
};

const count = (calls, name) => calls.filter(([called]) => called === name).length;

describe("the sky runtime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("pauses while the graphics context is lost and rebuilds when it returns", () => {
    const { canvas, calls, handlers, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false });
    step();
    const programs = count(calls, "createProgram");
    const preventDefault = vi.fn();

    handlers.webglcontextlost({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(step()).toBe(0);

    handlers.webglcontextrestored();
    expect(count(calls, "createProgram")).toBe(programs * 2);
    expect(step()).toBe(1);
    sky.dispose();
  });

  it("keeps the horizon on screen when a phone is turned", () => {
    const { canvas, size, step } = createHarness({ width: 390, height: 844 });
    const sky = createSky(canvas, { quality: "low", intro: false });
    step();
    Object.assign(size, { width: 844, height: 390 });
    step();

    const { azimuth, altitude, fov } = sky.camera;
    const radians = (azimuth * Math.PI) / 180;
    const horizon = mat3TransformVec3(horizontalToViewMatrix(azimuth, altitude), [Math.sin(radians), Math.cos(radians), 0]);
    const point = projectDirection(horizon, createViewport(844, 390, fov, RENDER_TUNING.projectionAlpha));
    const fromTop = 1 - point[1] / 390;
    expect(fromTop).toBeGreaterThan(0.6);
    expect(fromTop).toBeLessThan(0.95);
    sky.dispose();
  });

  it("shows the real sky for ten this evening, with the Moon", () => {
    const { canvas, calls, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, tonight: true, date: "2026-12-27T12:00:00Z" });
    step();

    // Cerro Paranal at 22:00 local mean time on 27 December: sidereal time about 04h 25m.
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(4.4, 0);
    expect(sky.notes[0]).toMatch(/Waning gibbous moon, \d+% lit/);
    // Orion is up, so the view turns north-east to meet it.
    expect(sky.camera.azimuth).toBeLessThan(90);
    expect(calls.some(([name, args]) => name === "drawArrays" && args[2] === 4)).toBe(true);

    sky.setTonight(false, { immediate: true });
    step();
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(14.2, 1);
    expect(sky.notes).toEqual([]);
    sky.dispose();
  });
});
