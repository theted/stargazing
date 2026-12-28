#version 300 es
precision highp float;
precision highp int;

// Bakes a place's skylines once: each ridge layer's altitude all the way around the
// horizon, so the composite reads two texels instead of evaluating 8-octave noise per
// pixel. Layout (see ridgeAltitude in sky.frag): 16384 samples per layer from azimuth −π,
// in RIDGE_ROWS rows of RIDGE_WIDTH texels; each altitude is 16-bit fixed point in .rg.

#include "common.glsl"

uniform vec4 uRidge[3];
uniform vec3 uRidgeSeed;
uniform vec4 uCone[2];

out vec4 outColor;

const int RIDGE_WIDTH = 2048;
const int RIDGE_ROWS = 8;
const float RIDGE_SAMPLES = 16384.0;
const float RIDGE_RANGE = 1.0;

float wrapAngle(float angle) {
  return angle - TAU * floor((angle + PI) / TAU);
}

float ridgeAltitude(int layer, float azimuth) {
  vec4 ridge = uRidge[layer];
  float seed = layer == 0 ? uRidgeSeed.x : layer == 1 ? uRidgeSeed.y : uRidgeSeed.z;
  vec2 circle = vec2(cos(azimuth), sin(azimuth)) * ridge.z + seed * 3.71;
  float n = fbm2(circle, 8, ridge.w) * 0.5 + 0.5;
  float height = ridge.x + ridge.y * n * n * 1.4;

  for (int i = 0; i < 2; i++) {
    vec4 cone = uCone[i];
    if (int(cone.w + 0.5) != layer || cone.y <= 0.0) continue;
    float distance = abs(wrapAngle(azimuth - cone.x)) / cone.z;
    float profile = pow(max(1.0 - distance, 0.0), 1.25);
    float summit = min(profile, 0.93) + 0.05 * n * profile;
    height = max(height, ridge.x + cone.y * summit);
  }

  return height;
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  int layer = texel.y / RIDGE_ROWS;
  int index = texel.x + (texel.y % RIDGE_ROWS) * RIDGE_WIDTH;
  float azimuth = float(index) / RIDGE_SAMPLES * TAU - PI;
  float encoded = floor(clamp(ridgeAltitude(layer, azimuth) / RIDGE_RANGE * 0.5 + 0.5, 0.0, 1.0) * 65535.0 + 0.5);
  float high = floor(encoded / 256.0);
  outColor = vec4(high / 255.0, (encoded - high * 256.0) / 255.0, 0.0, 1.0);
}
