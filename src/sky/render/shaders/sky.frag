#version 300 es
precision highp float;
precision highp int;

// Final composite, one pass per frame: sky glow, the baked Milky Way, zodiacal light, the
// star buffer, aurora, the landscape silhouette, water mirroring all of it, vignette and
// dithered sRGB output.

#include "common.glsl"

uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uScale;
uniform float uAlpha;
uniform mat3 uViewToHorizontal;
uniform mat3 uHorizontalToEquatorial;
uniform float uTime;
uniform float uExposure;
uniform float uFade;

uniform samplerCube uMilkyWay;
uniform float uMilkyWayGain;
uniform float uTrailAngle;
uniform vec3 uPole;
uniform sampler2D uStars;
uniform sampler2D uAurora;
uniform float uAuroraOn;
uniform vec3 uSunward;
uniform vec3 uTwilightOverhead;
uniform vec3 uTwilightHorizon;
uniform vec2 uTwilightShape;
uniform vec3 uSun;
uniform vec3 uEclipticPole;
uniform float uZodiacal;

uniform vec3 uExtinction;
uniform float uAtmosphereOn;
uniform float uSkyGlow;
uniform vec2 uAirglow;
uniform vec4 uDome[3];
uniform vec3 uDomeColor[3];

uniform float uLandscapeOn;
uniform float uLandscapeTop;
uniform float uLandscapeFloor;
uniform vec4 uRidge[3];
uniform vec4 uRidgeColor[3];
uniform sampler2D uRidges;
uniform vec4 uTrees;
uniform float uTreeWidth;
uniform vec3 uTreeColor;
uniform vec3 uGroundLight;
uniform vec4 uWater;
uniform float uWaterWave;
uniform vec3 uWaterColor;
uniform vec3 uLamp;
uniform vec3 uLampLight;
uniform float uHalo;

uniform float uVignette;
uniform int uDebug;
uniform mat3 uGalacticToEquatorial;

out vec4 outColor;

float wrapAngle(float angle) {
  return angle - TAU * floor((angle + PI) / TAU);
}

// ── Zodiacal light ──────────────────────────────────────────────────────────

// Sunlight scattered by interplanetary dust: a tapering cone along the ecliptic that leans
// out of the horizon above the hidden Sun, and the faint gegenschein opposite it. A smooth
// fit to the tables of Leinert et al. (1998), in S10 units above the polar minimum (which
// the sky background already holds).
float zodiacalBrightness(vec3 equatorial) {
  float sinBeta = dot(equatorial, uEclipticPole);
  float beta = degrees(asin(clamp(sinBeta, -1.0, 1.0)));
  vec3 inPlane = equatorial - uEclipticPole * sinBeta;
  float lambda = degrees(acos(clamp(dot(inPlane / max(length(inPlane), 1e-4), uSun), -1.0, 1.0)));

  float along = 120.0 + 3200.0 * pow(30.0 / max(lambda, 15.0), 2.5);
  float width = 10.0 + 0.25 * lambda;
  float band = exp(-pow(abs(beta) / width, 1.2));
  float opposite = (180.0 - lambda) / 9.0;
  float gegenschein = 45.0 * exp(-0.5 * (opposite * opposite + beta * beta / 49.0));
  return along * band + gegenschein;
}

// ── Atmosphere ──────────────────────────────────────────────────────────────

// Brightening of a thin emitting shell toward the horizon (van Rhijn).
float vanRhijn(float sinAlt, float ratio) {
  float s = max(sinAlt, 0.0);
  return inversesqrt(max(1.0 - ratio * ratio * (1.0 - s * s), 1e-3));
}

// Where a view ray pierces a shell `height` km up, as an east/north offset in km.
vec2 shellPoint(vec3 h, float height) {
  const float R = 6371.0;
  float s = max(h.z, 0.0);
  float distance = sqrt(R * R * s * s + 2.0 * R * height + height * height) - R * s;
  return h.xy * distance;
}

vec3 airglow(vec3 h, vec3 transmission) {
  vec2 green = shellPoint(h, 95.0);
  vec2 red = shellPoint(h, 250.0);

  // Slow gravity-wave ripples and patchy cells drifting across the emitting layers.
  float waves = 0.5 + 0.5 * sin(dot(green, vec2(0.05, 0.03)) + uTime * 0.04 + 2.5 * noise2(green * 0.004 + uTime * 0.002));
  float cells = fbm2(green * 0.0042 + vec2(uTime * 0.003, 0.0), 4, 0.5) * 0.5 + 0.5;
  float greenStructure = mix(0.45, 1.45, cells) * mix(0.8, 1.2, waves);
  float redPatches = smoothstep(0.45, 0.85, fbm2(red * 0.0014 + 7.3, 4, 0.55) * 0.5 + 0.5);

  // Thin shells brighten steeply toward the horizon; squaring the van Rhijn factor keeps
  // the zenith clean and gathers the glow into a band a few degrees up.
  float greenRise = pow(vanRhijn(h.z, 0.9723), 2.0) / 36.0;
  float redRise = pow(vanRhijn(h.z, 0.9622), 2.0) / 13.5;
  vec3 greenGlow = vec3(0.07, 0.36, 0.25) * greenRise * greenStructure;
  vec3 redGlow = vec3(0.42, 0.07, 0.12) * redRise * redPatches * uAirglow.y;
  return (greenGlow + redGlow) * uAirglow.x * 0.042 * sqrt(transmission);
}

vec3 lightDomes(float azimuth, float sinAlt) {
  vec3 sum = vec3(0.0);
  float elevation = max(asin(clamp(sinAlt, -1.0, 1.0)), 0.0);
  for (int i = 0; i < 3; i++) {
    vec4 dome = uDome[i];
    if (dome.z <= 0.0) continue;
    float spread = wrapAngle(azimuth - dome.x) / dome.y;
    float falloff = exp(-spread * spread) * exp(-elevation / (0.12 + 0.05 * exp(-spread * spread)));
    sum += uDomeColor[i] * dome.z * falloff;
  }
  return sum * 0.02;
}

// Natural sky background: integrated starlight, zodiacal and scattered light. Deep blue
// overhead, lifting and turning slate-teal toward the horizon.
vec3 skyBackground(float sinAlt) {
  float lift = pow(1.0 - clamp(sinAlt, 0.0, 1.0), 3.0);
  vec3 zenith = vec3(0.0022, 0.0029, 0.0058);
  vec3 horizon = vec3(0.0056, 0.0085, 0.0115);
  return mix(zenith, horizon, lift) * uSkyGlow;
}

// Twilight, already adapted to the eye (see twilight.js): blue overhead, paling downward,
// and over the hidden Sun a band of ember, straw and faint green along the horizon.
vec3 twilight(vec3 h) {
  if (uTwilightOverhead.b <= 0.0) return vec3(0.0);
  float s = clamp(h.z, 0.0, 1.0);
  float lift = 1.0 - s;
  vec3 sky = uTwilightOverhead * (1.0 + vec3(1.5, 1.3, 0.75) * lift * lift * lift * lift);

  // How far round toward the Sun, losing its meaning (and its hold) toward the zenith.
  vec2 sunside = uSunward.xy / max(length(uSunward.xy), 1e-4);
  float toward = exp((dot(h.xy, sunside) - 1.0) * uTwilightShape.x);
  float low = exp(-s / uTwilightShape.y);
  float high = exp(-s / (uTwilightShape.y * 3.4));
  // The long path through the air near the Sun has lost its blue.
  sky *= 1.0 - 0.75 * toward * low;
  return sky + toward * (uTwilightHorizon * low + uTwilightHorizon.r * vec3(0.15, 0.17, 0.085) * high);
}

// Ice crystals in frosty air bend moonlight by 22° or a little more: a pale ring around the
// Moon, sharp and faintly red on the inside, with a darker sky within.
vec3 moonHalo(vec3 h) {
  float angle = degrees(acos(clamp(dot(h, uLamp), -1.0, 1.0)));
  float ring = smoothstep(21.2, 22.3, angle) * exp(-max(angle - 22.3, 0.0) / 2.4);
  vec3 tint = mix(vec3(1.0, 0.7, 0.5), vec3(0.84, 0.93, 1.0), smoothstep(21.2, 22.5, angle));
  return tint * ring * uHalo;
}

// The aurora is drawn at half resolution. Four taps between its pixels round off the steps
// along the edge of a fold.
vec3 auroraLight(vec2 screen) {
  vec2 d = 0.5 / vec2(textureSize(uAurora, 0));
  return 0.25 * (texture(uAurora, screen + d).rgb + texture(uAurora, screen - d).rgb +
                 texture(uAurora, screen + vec2(d.x, -d.y)).rgb + texture(uAurora, screen + vec2(-d.x, d.y)).rgb);
}

// The Sun itself, when it does not set: a small disc in its glare, reddened by the air.
vec3 sunlight(vec3 h) {
  if (uSunward.z < -0.02 || uAtmosphereOn < 0.5) return vec3(0.0);
  float angle = degrees(acos(clamp(dot(h, uSunward), -1.0, 1.0)));
  float shine = 30.0 * smoothstep(0.34, 0.26, angle) + 1.1 * exp(-angle / 2.2) + 0.55 * exp(-angle / 14.0);
  vec3 tint = exp(-vec3(0.012, 0.04, 0.095) * airmass(uSunward.z));
  return tint * shine * smoothstep(-0.02, 0.01, uSunward.z);
}

// ── Landscape ───────────────────────────────────────────────────────────────

// Skylines are baked by ridges.frag: 16384 samples per layer from azimuth −π, in
// RIDGE_ROWS rows of RIDGE_WIDTH texels, 16-bit fixed point in .rg.
const int RIDGE_WIDTH = 2048;
const int RIDGE_ROWS = 8;
const int RIDGE_SAMPLES = 16384;
const float RIDGE_RANGE = 1.0;

float ridgeSample(int layer, int index) {
  vec2 bytes = floor(texelFetch(uRidges, ivec2(index % RIDGE_WIDTH, layer * RIDGE_ROWS + index / RIDGE_WIDTH), 0).rg * 255.0 + 0.5);
  return ((bytes.x * 256.0 + bytes.y) / 65535.0 * 2.0 - 1.0) * RIDGE_RANGE;
}

float ridgeAltitude(int layer, float azimuth) {
  float position = fract((azimuth + PI) / TAU) * float(RIDGE_SAMPLES);
  int index = int(position);
  float a = ridgeSample(layer, index % RIDGE_SAMPLES);
  float b = ridgeSample(layer, (index + 1) % RIDGE_SAMPLES);
  return mix(a, b, fract(position));
}

float treeCoverage(float azimuth, float altitude, float ground, float pixel) {
  float cells = max(floor(uTrees.y * TAU), 1.0);
  float cellWidth = TAU / cells;
  float index = floor((azimuth + PI) / cellWidth);
  float coverage = 0.0;

  for (int k = -2; k <= 2; k++) {
    float cell = mod(index + float(k), cells);
    vec2 h = hash22(vec2(cell, 91.0));
    if (h.y < 0.1) continue;
    float centre = (cell + 0.15 + 0.7 * h.x) * cellWidth - PI;
    float height = uTrees.z * (1.0 - uTrees.w * fract(h.x * 17.3 + h.y * 5.9));
    float y = (altitude - ground + height * 0.06) / height;
    if (y < 0.0 || y > 1.0) continue;
    float tiers = 6.0 + floor(h.y * 5.0);
    float tier = fract(y * tiers + h.x);
    float halfWidth = height * uTreeWidth * pow(1.0 - y, 1.08) * (0.55 + 0.45 * tier);
    halfWidth = max(halfWidth, pixel * 0.35);
    float dx = abs(wrapAngle(azimuth - centre)) * cos(altitude);
    coverage = max(coverage, clamp((halfWidth - dx) / pixel + 0.5, 0.0, 1.0));
  }

  return coverage;
}

// Composites ridge layers `first` to `last - 1` over `color`, farthest first. `ground`
// holds each layer's skyline altitude at this azimuth.
vec3 drawLayers(vec3 color, float ground[3], int first, int last, float azimuth, float altitude, float pixel,
                vec3 mistColor, float fade) {
  for (int layer = 0; layer < 3; layer++) {
    if (layer < first || layer >= last) continue;
    float coverage = clamp((ground[layer] - altitude) / pixel + 0.5, 0.0, 1.0);
    float trees = 0.0;

    if (uTrees.x > -0.5 && int(uTrees.x + 0.5) == layer && altitude > ground[layer] - 4.0 * pixel) {
      trees = treeCoverage(azimuth, altitude, ground[layer], pixel);
    }

    float cover = max(coverage, trees);
    if (cover <= 0.0) continue;

    vec4 tint = uRidgeColor[layer];
    // Mist lies in the valleys: thick at the foot of a ridge, gone toward its crest.
    float height = clamp((altitude - uRidge[layer].x) / max(uRidge[layer].y * 0.9, 0.01), 0.0, 1.0);
    vec3 land = tint.rgb + mistColor * tint.a * (1.0 - smoothstep(0.0, 1.0, height));

    // The nearest ground catches a little sky light (snow under an aurora glows).
    if (layer == 2) {
      land += uGroundLight * smoothstep(0.0, 0.3, ground[layer] - altitude);
    }

    land = mix(land, uTreeColor, trees);
    color = mix(color, land * fade, cover);
  }

  return color;
}

// ── Sky ─────────────────────────────────────────────────────────────────────

// Diffuse light arriving from direction h, exposed but not yet tone mapped. The aurora
// lives in a screen-space buffer, so callers add it themselves.
vec3 skyLight(vec3 h, out vec3 transmission) {
  float sinAlt = h.z;
  transmission = uAtmosphereOn > 0.5 ? exp(-uExtinction * airmass(sinAlt)) : vec3(1.0);

  // Celestial light: the baked Milky Way, smeared along star trails in long exposures.
  vec3 equatorial = uHorizontalToEquatorial * h;
  vec3 galaxy = vec3(0.0);
  if (uMilkyWayGain > 0.0) {
    if (uTrailAngle > 0.0) {
      for (int i = 0; i < 12; i++) {
        galaxy += texture(uMilkyWay, rotateAbout(uPole, equatorial, -uTrailAngle * (float(i) + 0.5) / 12.0)).rgb;
      }
      galaxy *= 2.0 / 12.0;
    } else {
      galaxy = texture(uMilkyWay, equatorial).rgb * 2.0;
    }
    galaxy *= uMilkyWayGain;
  }

  vec3 sky = galaxy * transmission;
  if (uZodiacal > 0.0 && sinAlt > -0.02) {
    sky += vec3(1.1, 0.99, 0.83) * zodiacalBrightness(equatorial) * uZodiacal * transmission;
  }
  if (uAtmosphereOn > 0.5) {
    sky += airglow(h, transmission) + lightDomes(atan(h.x, h.y), sinAlt) + skyBackground(sinAlt);
    if (uHalo > 0.0) sky += moonHalo(h) * transmission;
  } else {
    sky += vec3(0.0012, 0.0015, 0.0024);
  }
  return sky * uExposure + twilight(h) * uFade;
}

// ── Water ───────────────────────────────────────────────────────────────────

const int WATER_TAPS = 6;

vec3 horizontalDirection(float altitude, float azimuth) {
  return vec3(cos(altitude) * sin(azimuth), cos(altitude) * cos(azimuth), sin(altitude));
}

// Slope of the wind-driven surface at p (in eye heights above the water). Each wave
// fades out where a pixel's footprint would alias it, and the slope variance it carried
// is returned in `hidden`, to blur the reflection instead.
vec2 waveSlope(vec2 p, vec2 range, vec2 footprint, out float hidden) {
  float ripple = uWater.z;
  float wavelength = uWaterWave;
  // Gusts ruffle patches of the surface and leave others mirror-calm.
  float gust = fbm2(p / (wavelength * 60.0) + vec2(uTime * 0.01, uTime * 0.004), 3, 0.5);
  ripple *= mix(0.15, 1.0, smoothstep(-0.4, 0.5, gust));

  vec2 slope = vec2(0.0);
  hidden = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float angle = uWater.w + 0.8 * sin(fi * 2.4 + 0.7);
    vec2 direction = vec2(sin(angle), cos(angle));
    float k = TAU / (wavelength * pow(0.62, fi));
    // Deep-water waves for a two-metre eye height: ω = √(g k).
    float omega = sqrt(9.81 * k * 0.5);
    float along = dot(direction, range);
    float blur = k * length(vec2(along * footprint.x, sqrt(max(1.0 - along * along, 0.0)) * footprint.y));
    float resolved = exp(-0.5 * blur * blur);
    float amplitude = ripple * pow(0.78, fi);
    slope += direction * amplitude * cos(dot(p, direction) * k - omega * uTime + fi * 1.9) * resolved;
    hidden += 0.5 * amplitude * amplitude * (1.0 - resolved * resolved);
  }
  return slope;
}

float screenEdgeFade(vec2 uv) {
  vec2 edge = smoothstep(vec2(0.0), vec2(0.02), uv) * smoothstep(vec2(1.0), vec2(0.98), uv);
  return edge.x * edge.y;
}

// The glade: the road of light the Moon (or a low Sun) lays across the water. Countless
// wavelets too small for the mirror image each tilt a glint toward the eye, so its
// brightness follows from how likely the slope is that would do it (Cox & Munk 1954).
vec3 glade(vec3 h, vec2 surface, vec2 range, vec2 footprint, vec2 slope, float hidden, int waterLayer) {
  const float WAVELET = 0.11; // in eye heights
  const float STEEPNESS = 0.05;

  // The mountains may stand in the way, and tower higher over water closer to their foot.
  float azimuth = atan(uLamp.x, uLamp.y);
  float skyline = 0.0;
  for (int layer = 0; layer < waterLayer; layer++) skyline = max(skyline, ridgeAltitude(layer, azimuth));
  skyline /= max(1.0 + uWater.y / max(-h.z, 1e-4), 0.02);
  float clear = smoothstep(-0.006, 0.01, asin(uLamp.z) - skyline);
  // Close under the far shore the water lies in the lee and hardly glitters.
  clear *= smoothstep(0.0, 0.035, uWater.y - h.z);
  if (clear <= 0.0) return vec3(0.0);

  vec3 tilt = normalize(uLamp - h);
  vec2 needed = -tilt.xy / tilt.z;

  // Near by, single wavelets glint; farther off they blend into an even sheen.
  float resolved = exp(-0.5 * pow(TAU / WAVELET * 0.35 * max(footprint.x, footprint.y), 2.0));
  if (resolved > 0.01) {
    vec2 p = surface / WAVELET;
    float t = uTime * 1.6;
    slope += STEEPNESS * 1.7 * resolved * vec2(noise2(p + vec2(t, 0.3 * t)), noise2(p * 1.13 + vec2(19.0 - 0.4 * t, t)));
  }
  float variance = 0.5 * hidden + STEEPNESS * STEEPNESS * (1.0 - 0.85 * resolved * resolved);
  vec2 miss = needed - slope;
  float chance = exp(-dot(miss, miss) / (2.0 * variance)) / (TAU * variance);

  float facing = clamp(dot(-h, tilt), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
  return uLampLight * clear * fresnel * chance / (4.0 * max(-h.z, 0.01) * pow(tilt.z, 4.0));
}

// A calm lake or fjord mirrors the sky. The view ray meets the surface and reflects off
// the local wave slope; the reflected ray picks up the diffuse sky, the aurora, the star
// buffer and the far shore.
vec3 waterSurface(vec3 h, float azimuth, float pixel, float ground[3], vec3 mistColor, int waterLayer) {
  float depression = max(-h.z, 1e-4);
  vec2 range = h.xy / max(length(h.xy), 1e-4);
  vec2 surface = h.xy / depression;
  // One pixel's footprint on the water, stretched along the line of sight.
  vec2 footprint = vec2(pixel / (depression * depression), pixel / depression);

  float hidden;
  vec2 slope = waveSlope(surface, range, footprint, hidden);
  vec3 normal = normalize(vec3(-slope, 1.0));
  vec3 reflected = reflect(h, normal);
  reflected = normalize(vec3(reflected.xy, max(reflected.z, 0.002)));
  float facing = clamp(dot(-h, normal), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0);

  vec3 transmission;
  vec3 light = skyLight(reflected, transmission);

  // The unresolved slopes smear the mirror image up and down. Taps along that smear read
  // the star buffer from a mip level as wide as the gap between them, so it stays
  // continuous. Over a few degrees the projection is close to linear, so the taps are
  // spaced evenly on screen between the projected ends of the smear.
  float spread = 2.0 * sqrt(hidden);
  float reflectedAltitude = asin(reflected.z);
  float reflectedAzimuth = atan(reflected.x, reflected.y);
  mat3 horizontalToView = transpose(uViewToHorizontal);
  float low = max(reflectedAltitude - spread, 0.001);
  float high = reflectedAltitude + spread;
  bool visibleLow;
  bool visibleHigh;
  vec2 from = projectView(horizontalToView * horizontalDirection(low, reflectedAzimuth), uCenter, uScale, uAlpha, visibleLow);
  vec2 to = projectView(horizontalToView * horizontalDirection(high, reflectedAzimuth), uCenter, uScale, uAlpha, visibleHigh);

  if (visibleLow && visibleHigh) {
    vec2 centre = (from + to) * 0.5 / uResolution;
    float inside = screenEdgeFade(centre);
    if (uAuroraOn > 0.5) light += texture(uAurora, centre).rgb * sqrt(transmission) * uExposure * inside;

    float gap = distance(from, to) / float(WATER_TAPS);
    float lod = log2(max(gap, 1.0));
    vec3 starLight = vec3(0.0);
    for (int i = 0; i < WATER_TAPS; i++) {
      vec2 uv = mix(from, to, (float(i) + 0.5) / float(WATER_TAPS)) / uResolution;
      // Back from the tone-mapped star buffer to light, so the mirror dims it correctly.
      starLight -= log(1.0 - min(textureLod(uStars, uv, lod).rgb, vec3(0.996))) * screenEdgeFade(uv);
    }
    light += starLight / float(WATER_TAPS);
  }

  // Seen from above the water, the mirror image of the far shore sits a little lower than
  // the stars' (by twice the shoreline's depression), and softens with the smear.
  vec3 image = toneMap(light * fresnel);
  image = drawLayers(image, ground, 0, waterLayer, azimuth, reflectedAltitude + 2.0 * uWater.y, pixel + spread,
                     mistColor, uFade * fresnel);
  if (uLampLight.r > 0.0) {
    image = 1.0 - (1.0 - image) * exp(-glade(h, surface, range, footprint, slope, hidden, waterLayer));
  }
  return image + uWaterColor * (1.0 - fresnel) * uFade;
}

// ── Main ────────────────────────────────────────────────────────────────────

void main() {
  // Debug views: 1 = all-sky galactic map of the baked Milky Way, 2 = star buffer only.
  if (uDebug == 1) {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float l = (0.5 - uv.x) * TAU;
    float b = (uv.y - 0.5) * PI;
    vec3 galactic = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
    vec4 baked = texture(uMilkyWay, uGalacticToEquatorial * galactic);
    vec3 shown = uv.y < 0.0 ? vec3(baked.a) : toneMap(baked.rgb * 2.0 * uExposure);
    outColor = vec4(linearToSrgb(shown), 1.0);
    return;
  }
  if (uDebug == 2) {
    outColor = vec4(linearToSrgb(texture(uStars, gl_FragCoord.xy / uResolution).rgb), 1.0);
    return;
  }
  if (uDebug == 3) {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float l = (0.5 - uv.x) * TAU;
    float b = (uv.y - 0.5) * PI;
    vec3 galactic = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
    outColor = vec4(vec3(texture(uMilkyWay, uGalacticToEquatorial * galactic).a), 1.0);
    return;
  }

  vec2 offset = gl_FragCoord.xy - uCenter;
  vec3 view = unprojectView(offset, uScale, uAlpha);
  vec3 h = uViewToHorizontal * view;
  float sinAlt = h.z;
  float altitude = asin(clamp(sinAlt, -1.0, 1.0));
  float azimuth = atan(h.x, h.y);
  float pixel = pixelAngle(length(offset), uScale, uAlpha);
  vec2 screen = gl_FragCoord.xy / uResolution;

  // Below the lowest skyline (or the water) the ground covers the sky completely.
  vec3 color = vec3(0.0);
  if (uLandscapeOn < 0.5 || altitude > uLandscapeFloor - pixel) {
    vec3 transmission;
    vec3 sky = skyLight(h, transmission) + sunlight(h) * uFade;
    if (uAuroraOn > 0.5) {
      sky += auroraLight(screen) * sqrt(transmission) * uExposure;
    }

    color = toneMap(sky);
    vec3 stars = texture(uStars, screen).rgb;
    color = 1.0 - (1.0 - color) * (1.0 - stars);
  }

  // The ground: layered silhouettes with valley mist lit by the horizon glow, and water
  // between the far layers and the near ones.
  if (uLandscapeOn > 0.5) {
    if (altitude < uLandscapeTop) {
      vec3 mist = toneMap((lightDomes(azimuth, 0.02) * 0.5 + skyBackground(0.05) * 0.6) * uExposure +
                          twilight(vec3(sin(azimuth), cos(azimuth), 0.03)) * 0.085 * uFade);
      float ground[3];
      for (int layer = 0; layer < 3; layer++) ground[layer] = ridgeAltitude(layer, azimuth);
      int waterLayer = uWater.x > -0.5 ? int(uWater.x + 0.5) : 3;

      color = drawLayers(color, ground, 0, waterLayer, azimuth, altitude, pixel, mist, uFade);
      if (waterLayer < 3 && altitude < uWater.y + pixel) {
        float cover = clamp((uWater.y - altitude) / pixel + 0.5, 0.0, 1.0);
        color = mix(color, waterSurface(h, azimuth, pixel, ground, mist, waterLayer), cover);
      }
      color = drawLayers(color, ground, waterLayer, 3, azimuth, altitude, pixel, mist, uFade);
    }
  } else {
    float ground = smoothstep(pixel, -pixel, altitude);
    color = mix(color, vec3(0.0018, 0.002, 0.0028) * uFade, ground);
  }

  // Gentle lens vignette.
  vec2 uv = gl_FragCoord.xy / uResolution - 0.5;
  float aspect = uResolution.x / uResolution.y;
  float vignette = 1.0 - uVignette * smoothstep(0.25, 0.95, length(uv * vec2(aspect, 1.0)) / sqrt(aspect * aspect + 1.0) * 2.0);
  color *= vignette;

  // Triangular dither hides banding in the long dark gradients.
  vec2 noise = hash22(gl_FragCoord.xy + fract(uTime * 7.13) * 512.0);
  vec3 srgb = linearToSrgb(color) + (noise.x + noise.y - 1.0) / 255.0;
  outColor = vec4(srgb, 1.0);
}
