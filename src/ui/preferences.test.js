import { describe, expect, it } from "vitest";

import { SPEED_MAX, addressFor, formatTimeScale, readUrlOptions, sliderToTimeScale, timeScaleToSlider } from "./preferences.js";
import { mergeSettings } from "../sky/settings.js";
import { SKY_DEFAULTS } from "../sky/config.js";

describe("speed slider", () => {
  it("holds still at the left edge and reaches full speed at the right", () => {
    expect(sliderToTimeScale(0)).toBe(0);
    expect(sliderToTimeScale(0.02)).toBeCloseTo(1, 6);
    expect(sliderToTimeScale(1)).toBeCloseTo(SPEED_MAX, 6);
  });

  it("round-trips speeds", () => {
    for (const scale of [1, 36, 400]) {
      expect(sliderToTimeScale(timeScaleToSlider(scale))).toBeCloseTo(scale, 6);
    }
  });

  it("labels speeds for people", () => {
    expect(formatTimeScale(0)).toBe("Still");
    expect(formatTimeScale(1)).toBe("Real time");
    expect(formatTimeScale(36.4)).toBe("36×");
  });
});

describe("URL options", () => {
  it("reads a view and switches", () => {
    const options = readUrlOptions("?place=lapland&az=10&fov=80&speed=60&intro=0&ui=0");
    expect(options.place).toBe("lapland");
    expect(options.view).toEqual({ azimuth: 10, altitude: 30, fov: 80 });
    expect(options.timeScale).toBe(60);
    expect(options.intro).toBe(false);
    expect(options.interface).toBe(false);
  });

  it("leaves absent options undefined", () => {
    const options = readUrlOptions("");
    expect(options.place).toBeUndefined();
    expect(options.view).toBeUndefined();
    expect(options.intro).toBeUndefined();
  });
});

describe("a linked sidereal time", () => {
  it("asks for the composed night, whatever was saved", () => {
    expect(readUrlOptions("?lst=14").tonight).toBe(false);
    expect(readUrlOptions("?lst=14&tonight=1").tonight).toBe(true);
    expect(readUrlOptions("?lst=").tonight).toBeUndefined();
  });
});

describe("settings", () => {
  it("ignore undefined options instead of wiping the defaults", () => {
    const settings = mergeSettings({ timeScale: undefined, place: undefined, layers: { meteors: false, aurora: undefined } });
    expect(settings.timeScale).toBe(SKY_DEFAULTS.timeScale);
    expect(settings.place).toBe(SKY_DEFAULTS.place);
    expect(settings.layers.meteors).toBe(false);
    expect(settings.layers.aurora).toBe(true);
  });
});

describe("the address", () => {
  it("names the chosen place and night, and forgets how the old sky was framed", () => {
    const href = "https://example.org/sky/?place=atacama&lst=4.5&az=10&alt=30&fov=90&speed=60&date=2027-01-03";
    expect(addressFor(href, { place: "lapland", tonight: false })).toBe(
      "https://example.org/sky/?place=lapland&speed=60&date=2027-01-03&tonight=0"
    );
    expect(addressFor("https://example.org/sky/?tonight=1", { place: "lofoten", tonight: true })).toBe(
      "https://example.org/sky/?tonight=1&place=lofoten"
    );
  });

  // Left out, the night would be whichever one the person opening the link used last.
  it("says which night it is, either way", () => {
    for (const tonight of [true, false]) {
      const { search } = new URL(addressFor("https://example.org/sky/", { place: "lapland", tonight }));
      expect(readUrlOptions(search).tonight).toBe(tonight);
    }
  });
});
