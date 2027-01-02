# Stargazing

A night sky whose only job is to be beautiful. The real stars of the Yale Bright Star
Catalogue turn slowly over a silhouetted horizon, the Milky Way rises with its dust lanes
and star clouds, meteors streak out of a shower radiant, satellites slide into Earth's
shadow, and in Lapland an aurora hangs its curtains over the spruce forest. In Lofoten
a still fjord mirrors all of it. The planets, the Moon and the Sun stand where they really
do, and every night runs from dusk to dawn.

![The Milky Way and its dust lanes rising over a volcano and desert ridges at Cerro Paranal in the Atacama Desert](docs/screenshot.webp)

![Green aurora curtains over a spruce treeline at Abisko in Swedish Lapland](docs/screenshot-lapland.webp)

![A waning Moon over the peaks of Lofoten, its glade and Jupiter and an aurora mirrored in the fjord below](docs/screenshot-lofoten.webp)

![Orion inside the faintly traced Winter Hexagon, with a waning gibbous Moon rising over the Atacama, as seen with Tonight on 26 December](docs/screenshot-winter.webp)

It runs in any browser with WebGL 2, with no runtime dependencies.

## Looking at it

```bash
npm install
npm run dev
```

- **Drag** to look around (it coasts when you let go), **scroll** or **pinch** to zoom.
  Zooming in reveals fainter stars, as binoculars would.
- **Changing place or night** turns the sky there in a little over a second, while the new
  horizon dissolves over the old one. Choose again on the way and it goes on from what you see.
- **Double-click** the sky to make a wish: a meteor streaks through that spot.
- **Tonight** (in the panel, or `N`) shows each place at ten o'clock this evening, with the
  Moon where it really is, at its true phase, and in as much light as there is: in June the
  Sun does not set over Abisko.
- The button in the corner opens a small panel: place, the speed of time, long-exposure
  trails, and the individual layers.
- Keys: `Space` pause, `T` cycle exposure, `1`–`3` places, `R` reset view,
  `M` meteor, `N` tonight, `F` full screen, `H` hide everything.

The interface fades away while you are just looking. Choices are remembered per browser.
URL parameters override them, which is handy for sharing a view (choosing a place or night
rewrites the address to match):

```
?place=lapland&speed=120&trails=60&az=350&alt=30&fov=90&lst=4.5&intro=0&ui=0
?tonight=1&date=2027-01-03
?place=lofoten&date=2026-12-26T19:40:00Z&az=80
```

`date` is the evening shown with Tonight, and otherwise the date of the place's own hour; a
full timestamp is that very moment. `lst` (sidereal time, in hours) finds the nearest dark
night that has it.

## How it is made

Everything is drawn in physically motivated linear light and tone mapped with
`1 − e^−x`. That curve makes it possible to draw each star *already tone mapped*
into an sRGB target with `ONE, ONE_MINUS_SRC_COLOR` blending: because
`1 − (1 − a)(1 − b) = 1 − e^−(x + y)`, overlapping light combines exactly as if it had
been summed first, with no float render targets needed.

- **Stars.** The 9,096 catalogue stars keep their real positions, magnitudes and colours.
  Colours come from B−V through blackbody chromaticity. Each star is a point-spread
  function: a pin-sharp core, a skirt and a soft glow, like a lens with a light diffusion
  filter. Only bright stars bloom, and their cores burn white while their halos keep the
  colour. Twinkling is gentle overhead and lively near the horizon, where bright stars
  also flicker in colour.
- **The Milky Way** is described as data: named star clouds, dark nebulae such as the Coalsack
  and the Great Rift, emission nebulae, and the Magellanic Clouds, Andromeda and Omega
  Centauri, all in galactic or equatorial coordinates. A shader adds the procedural band,
  mottling and dust filaments, and bakes the whole galaxy once into a cube map in a few
  tiles per frame. Its light is then read back so that ~140,000 field stars and ~360,000
  faint "dust" stars can be scattered along it. That is why the band reads as a river of
  stars rather than smoke.
- **One clock.** Each place is dated to one real night near new moon, and everything reads
  the same moment: sidereal time, planets, Moon, Sun and showers. The five naked-eye
  planets are computed from JPL's Keplerian elements and shine steadily while the stars
  twinkle. The catalogue is of the year 2000, so the whole sky is precessed to the night on
  show. Positions are tested against JPL Horizons.
- **The Sun** works from below the horizon. Far down it lights the **zodiacal light**: a
  warm, tapering cone along the ecliptic that leans out of the horizon before dawn and
  after dusk, and the faint gegenschein opposite. Nearer the horizon it brings **twilight**,
  drawn as an adapting eye would see it: the Milky Way goes first, then the faint stars,
  Venus last. When dawn breaks, the night fades out and begins again at dusk.
- **Atmosphere.** Starlight dims and reddens toward the horizon with air mass. Airglow
  rises in a faint green band with slow gravity-wave ripples, distant towns leave warm
  light domes, and the background sky deepens toward the zenith.
- **Places** are pure data in [`src/sky/places.js`](src/sky/places.js): latitude, the night, a horizon
  composed like a photograph, layered ridges with valley mist, a volcano, a spruce
  treeline or a fjord, and whether there is an aurora.
- **Water** lies between the far ridges and the near ones. Each view ray meets the surface,
  reflects off wind-driven waves and picks up the sky, the aurora, the star buffer and the
  far shore. Wave slopes too fine for a pixel are not aliased: they widen the reflection
  instead, read from mip levels of the star buffer. Calm patches mirror sharply, gusts
  smear stars into short vertical streaks, and Fresnel reflectance brightens the water
  toward the far shore. The Moon lays a **glade** across it, from how likely a wavelet is to
  tilt its light toward the eye (Cox & Munk).
- **Aurora** curtains are meandering sheets of light hanging from ~100 km. Every view ray
  is intersected with every sheet, rather than marched through a volume, which gives a
  green lower edge with a pink fringe, red tops, drifting rays and bright folds where a
  curtain is seen edge-on.
- **Long exposure.** Trails are drawn analytically as ribbons along each star's circle around
  the pole, so they stay crisp while the camera moves. The Milky Way smears with them.
- **The year.** Meteors follow the IMO shower calendar, streaming from the true radiant on
  the nights a shower is active. On winter evenings the Winter Hexagon is now and then
  traced in between its six stars. Tonight adds the Moon (drawn about three times its real
  size so the phase can be seen), and moonlight washes out the faintest sky. In the frosty
  half of the year it wears a 22° halo of ice over Lapland.
- **Projection** is a blend between stereographic and rectilinear
  (`r = scale·tan(αθ)/2α`), so wide skies keep star patterns intact while the horizon
  only bends gently.

The sky turns 36× faster than reality by default, one sidereal hour every 100 seconds.
Twinkle, meteors and the aurora stay in real time. With
`prefers-reduced-motion`, the sky slows to real time, transient effects are disabled and a
change of place or night cuts straight there.

## Project structure

| Path | Role |
|---|---|
| `src/main.js` | Bootstrap: preferences, URL options, sky, interface |
| `src/ui/` | Caption, settings panel, keyboard, preferences |
| `src/sky/createSky.js` | The running sky: WebGL context, animation loop, public API |
| `src/sky/runtime/` | Its parts: clock, frame state, framing, input, meteors, faint stars, caption notes |
| `src/sky/settings.js` | Defaults merged with what was asked for, and the quality tier |
| `src/sky/config.js` | Tuning surface: defaults, the look, quality tiers |
| `src/sky/places.js` | Observing sites |
| `src/sky/astro.js` | Celestial frames, sidereal time, extinction, star colour |
| `src/sky/night.js` | The clock: which moment is shown, when a night begins and ends |
| `src/sky/ephemeris.js` | Sun and planet positions and magnitudes for a date |
| `src/sky/twilight.js` | What the Sun does to the sky and the stars, by its altitude |
| `src/sky/projection.js` | Camera projection and composition |
| `src/sky/stars.js` | Catalogue decoding, planets, field and dust star generation |
| `src/sky/milkyway.js` | The galaxy's named features |
| `src/sky/events.js` | Meteors and satellites |
| `src/sky/showers.js`, `moon.js`, `tonight.js`, `hexagon.js` | The calendar: showers, the Moon, this evening, the Winter Hexagon |
| `src/sky/camera.js` | Drag, inertia, zoom, glides |
| `src/sky/render/` | WebGL resources, passes and shaders (`shaders/*.glsl`) |
| `src/sky/data/bright-stars.js` | Generated catalogue (see below) |

## Quality and performance

`quality: "auto"` picks a tier from the device (`low`, `medium` or `high` in
`QUALITY_TIERS`). The tier sets the pixel-ratio cap, star counts, cube-map size and trail
detail. Faint stars are generated a few milliseconds per frame while the intro fades in, so
start-up never stutters. On an integrated laptop GPU the high tier holds 60 fps at 1600×900
with ~510,000 stars.

## Embedding

`npm run build:embed` writes a single self-contained file, `dist/embed/sky.js` (~90 KB
gzipped, ~56 KB of it the star catalogue). It needs no CSS and no UI:

```html
<canvas class="sky"></canvas>   <!-- optional: created if missing -->
<script src="sky.js"></script>
```

Options are baked in from `embed-config.json`, using any key of `SKY_DEFAULTS`
(`place`, `timeScale`, `trails`, `layers`, `quality`, `interactive`, `intro`, `tonight`). Text laid over
the sky should expect dusk and dawn: `window.sky.daylight` goes from 0 at night to 1. The sky is
exposed as `window.sky`, with `setPlace`, `setTimeScale`, `setTrails`, `setLayer`,
`setTonight`, `resetView`, `triggerMeteor`, `getStats` and `dispose`. The same API is `window.sky` on
the main page.

## Scripts

```bash
npm test             # Vitest: frames, ephemeris, the clock, projection, catalogue, generation, camera, events
npm run build        # site, GitHub Pages aware (see vite.config.js)
npm run build:embed  # single-file embed
node scripts/build-star-catalog.mjs [catalog.gz]   # regenerate the star data
```

## Credits

Star positions, magnitudes and colours are from the Yale Bright Star Catalogue, 5th
Revised Edition (Hoffleit & Warren, 1991), retrieved from CDS VizieR (catalogue V/50).
Planet positions use E. M. Standish's Keplerian elements (JPL, 1800–2050) and
magnitudes from Mallama & Hilton (2018). The zodiacal light follows the brightness tables
of Leinert et al. (1998), and the glitter on the water Cox & Munk (1954).
