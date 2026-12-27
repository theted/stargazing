import { afterEach, describe, expect, it, vi } from "vitest";

import { createSky } from "./createSky.js";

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
});
