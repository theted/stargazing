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

const createHarness = (size = { width: 1440, height: 900 }, { reducedMotion = false } = {}) => {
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
    matchMedia: (query) => ({ matches: reducedMotion && query.includes("reduced-motion") }),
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
    const sky = createSky(canvas, { quality: "low", intro: false, tonight: true, date: "2026-12-26" });
    step();

    // Cerro Paranal at 22:00 local mean time on 27 December: sidereal time about 04h 25m.
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(4.4, 0);
    expect(sky.notes[0]).toMatch(/Waning gibbous moon, \d+% lit/);
    // Orion is up, so the view turns north-east to meet it.
    expect(sky.camera.azimuth).toBeLessThan(90);
    expect(calls.some(([name, args]) => name === "drawArrays" && args[2] === 4)).toBe(true);

    // The composed night follows the same date: 03:08 on the 26th, five hours on.
    sky.setTonight(false, { immediate: true });
    step();
    expect(sky.date.toISOString().slice(0, 13)).toBe("2026-12-26T07");
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(9.46, 1);
    expect(sky.notes.join()).not.toMatch(/Tonight/);
    sky.dispose();
  });

  it("opens each place on its own night", () => {
    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false });
    step();
    expect(sky.date.toISOString().slice(0, 16)).toBe("2027-03-08T07:50");
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(14.2, 1);
    sky.setPlace("lapland", { immediate: true });
    step();
    expect(sky.date.toISOString().slice(0, 10)).toBe("2026-12-09");
    // The Geminids are at work that night, whatever the date is where the viewer sits.
    expect(sky.notes).toContain("Geminid meteor shower");
    sky.dispose();
  });

  it("runs a place's own night from dusk to dawn, over and over", () => {
    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, timeScale: 30000 });
    const camera = { ...sky.camera };
    const seen = [];
    for (let index = 0; index < 700; index += 1) {
      step();
      seen.push(sky.date.getTime());
    }
    const dawn = Date.parse("2027-03-08T10:05:00Z");
    const dusk = Date.parse("2027-03-07T23:10:00Z");
    // Opened at 07:50, faded out in civil dawn, began again in the dusk before.
    expect(Math.abs(Math.max(...seen) - dawn)).toBeLessThan(20 * 60000);
    expect(Math.abs(Math.min(...seen) - dusk)).toBeLessThan(20 * 60000);
    expect(sky.camera.azimuth).toBe(camera.azimuth);
    sky.dispose();
  });

  it("says what is worth looking for", () => {
    const { canvas, step } = createHarness();
    const options = { quality: "low", intro: false, tonight: true, place: "lapland", timeScale: 0 };
    const winter = createSky(canvas, { ...options, date: "2026-12-26" });
    step();
    // JPL Horizons has Jupiter, Mars and Saturn up over Abisko, and no Venus.
    expect(winter.notes).toContain("Jupiter, Mars and Saturn are up");
    expect(winter.notes).toContain("A halo of ice around the Moon");
    winter.setLayer("planets", false);
    expect(winter.notes.join()).not.toMatch(/Jupiter/);
    winter.dispose();

    // The same Moon in the desert has no ice to shine through.
    const other = createHarness();
    const desert = createSky(other.canvas, { ...options, place: "atacama", date: "2026-12-24" });
    other.step();
    expect(desert.notes.join()).not.toMatch(/halo/);
    desert.dispose();
  });

  it("knows when the Sun does not set", () => {
    const { canvas, step } = createHarness();
    const options = { quality: "low", intro: false, tonight: true, place: "lapland", timeScale: 0 };
    const summer = createSky(canvas, { ...options, date: "2026-06-21" });
    step();
    step();
    expect(summer.notes).toContain("The Sun does not set tonight");
    // The place's own view, toward the Sun, not Orion or the Moon.
    expect(summer.camera.azimuth).toBe(summer.place.view.azimuth);
    summer.dispose();

    const other = createHarness();
    const winter = createSky(other.canvas, { ...options, date: "2026-12-21" });
    other.step();
    other.step();
    expect(winter.notes.join()).not.toMatch(/Sun/);
    winter.dispose();
  });

  it("honours a linked sidereal time", () => {
    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, lst: 4.5, timeScale: 0 });
    step();
    expect((sky.localSiderealTime * 12) / Math.PI).toBeCloseTo(4.5, 3);
    sky.dispose();
  });

  it("takes a bare date as that evening at the place", () => {
    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, tonight: true, date: "2026-12-14" });
    step();
    // The Moon at ten on the 14th at Paranal is 30% lit; on the 13th it was 21%.
    expect(sky.notes[0]).toMatch(/30% lit/);
    sky.dispose();
  });

  it("keeps a zoomed view's tilt when the screen changes size", () => {
    const { canvas, size, handlers, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false });
    step();
    handlers.wheel({ deltaY: -600, deltaMode: 0, preventDefault: () => {} });
    for (let index = 0; index < 100; index += 1) step();
    const tilt = sky.camera.altitude;
    size.height = 700;
    step();
    expect(sky.camera.altitude).toBeCloseTo(tilt, 6);
    sky.dispose();
  });

  it("notices that the date has moved on while it slept", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-27T21:00:00Z"));
    const other = createHarness();
    const tonight = createSky(other.canvas, { quality: "low", intro: false, tonight: true, timeScale: 0 });
    other.step();
    expect(tonight.notes[0]).toMatch(/87% lit|78% lit/);
    const before = tonight.notes[0];

    vi.setSystemTime(new Date("2027-01-07T21:00:00Z"));
    for (let index = 0; index < 100; index += 1) other.step();
    expect(tonight.notes[0]).not.toBe(before);
    expect(tonight.notes[0]).toMatch(/New moon/);
    tonight.dispose();
    vi.useRealTimers();
  });

  it("recomposes for a place chosen while dawn is fading", () => {
    const options = { quality: "low", intro: false, tonight: true, date: "2026-12-26" };
    const fresh = createHarness();
    const expected = createSky(fresh.canvas, { ...options, place: "lapland" });
    const azimuth = expected.camera.azimuth;
    expected.dispose();

    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { ...options, timeScale: 1e6 });
    step();
    step();
    step(); // past eight hours: the dawn fade has begun
    sky.setTimeScale(0);
    sky.setPlace("lapland");
    for (let index = 0; index < 100; index += 1) step();
    expect(sky.placeKey).toBe("lapland");
    expect(sky.camera.azimuth).toBeCloseTo(azimuth, 6);
    sky.dispose();
  });

  it("has the chosen place in its settings at once, before the fade is over", () => {
    const { canvas, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false });
    step();
    sky.setPlace("lapland");
    // The interface saves the settings as soon as a place is picked.
    expect(sky.settings.place).toBe("lapland");
    sky.dispose();
  });

  it("is at the new place at once, and says what is there when the sweep is over", () => {
    const { canvas, calls, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, timeScale: 0 });
    step();
    sky.setPlace("lapland");
    expect(sky.place.name).toBe("Abisko");
    expect(sky.date.toISOString().slice(0, 10)).toBe("2026-12-09");
    step();
    expect(sky.notes).toEqual([]);
    // Both horizons are drawn while one dissolves into the other.
    expect(calls.some(([name]) => name === "blendColor")).toBe(true);
    for (let index = 0; index < 100; index += 1) step();
    expect(sky.notes).toContain("Geminid meteor shower");
    calls.length = 0;
    step();
    // A still sky is drawn as it was: no blending over, no planets sent again.
    expect(count(calls, "blendColor")).toBe(0);
    expect(count(calls, "bufferData")).toBe(0);
    sky.dispose();
  });

  it("drops a sweep under way when asked to be somewhere at once", () => {
    const { canvas, calls, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, timeScale: 0 });
    step();
    sky.setPlace("lofoten");
    step();
    sky.setPlace("lapland", { immediate: true });
    calls.length = 0;
    step();
    expect(sky.sweeping).toBe(false);
    expect(sky.notes).toContain("Geminid meteor shower");
    expect(count(calls, "blendColor")).toBe(0);
    sky.dispose();
  });

  it("cuts straight to the new place when motion is reduced", () => {
    const { canvas, calls, step } = createHarness(undefined, { reducedMotion: true });
    const sky = createSky(canvas, { quality: "low", intro: false, timeScale: 0 });
    step();
    sky.setPlace("lapland");
    step();
    expect(sky.notes).toContain("Geminid meteor shower");
    expect(count(calls, "blendColor")).toBe(0);
    sky.dispose();
  });

  it("turns back to Orion on reset", () => {
    const { canvas, handlers, step } = createHarness();
    const sky = createSky(canvas, { quality: "low", intro: false, tonight: true, date: "2026-12-26", timeScale: 0 });
    step();
    const facing = sky.camera.azimuth;
    handlers.pointerdown({ pointerId: 1, clientX: 100, clientY: 100, button: 0 });
    handlers.pointermove({ pointerId: 1, clientX: 500, clientY: 100 });
    handlers.pointerup({ pointerId: 1 });
    sky.resetView();
    for (let index = 0; index < 600; index += 1) step();
    expect(sky.camera.azimuth).toBeCloseTo(facing, 0);
    sky.dispose();
  });
});
