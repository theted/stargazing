import { createSky } from "./sky/createSky.js";
import { definedEntries } from "./sky/settings.js";
import { createInterface } from "./ui/createInterface.js";
import { addressFor, readPreferences, readUrlOptions, snapshotPreferences, writePreferences } from "./ui/preferences.js";

const canvas = document.querySelector("canvas.sky");
const { interface: showInterface, ...urlOptions } = readUrlOptions(window.location.search);
const saved = readPreferences();

try {
  const sky = createSky(canvas, { ...saved, ...definedEntries(urlOptions), layers: { ...saved.layers } });

  window.sky = sky;

  let shown = { place: sky.settings.place, tonight: sky.settings.tonight };
  const remember = () => {
    const { place, tonight } = sky.settings;
    // Only a new place or night rewrites the address: a linked view stays as linked.
    if (place !== shown.place || tonight !== shown.tonight) {
      shown = { place, tonight };
      window.history.replaceState(window.history.state, "", addressFor(window.location.href, shown));
    }
    writePreferences(snapshotPreferences(sky.settings));
  };

  createInterface({ sky, visible: showInterface !== false, onChange: remember });
} catch (error) {
  console.error(error);
  document.body.dataset.fallback = "true";
}
