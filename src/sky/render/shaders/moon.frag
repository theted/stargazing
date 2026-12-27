#version 300 es
precision highp float;
precision highp int;

// A lit sphere with the near side's dark maria, earthshine on the night side and a soft
// halo. Written premultiplied (ONE, ONE_MINUS_SRC_ALPHA): the disc covers the stars
// behind it, the halo only adds light.

#include "common.glsl"

uniform float uRadius;
uniform vec2 uUp;    // screen direction of the Moon's north
uniform vec3 uLight; // toward the Sun: (right, up, toward the observer)
uniform float uLit;  // illuminated fraction
uniform vec3 uTint;  // extinction and intro fade

in vec2 vDisc;
out vec4 outColor;

// centre x, centre y, radius, depth
const vec4 MARIA[9] = vec4[9](
  vec4(-0.25, 0.50, 0.30, 0.80), vec4(0.22, 0.46, 0.19, 0.75), vec4(0.38, 0.14, 0.22, 0.85),
  vec4(0.74, 0.30, 0.12, 0.90), vec4(0.66, -0.08, 0.17, 0.70), vec4(0.46, -0.28, 0.12, 0.55),
  vec4(-0.20, -0.34, 0.23, 0.55), vec4(-0.62, 0.12, 0.38, 0.65), vec4(-0.52, -0.40, 0.13, 0.65)
);

void main() {
  // Disc coordinates with y toward lunar north and x toward the sky's west.
  vec2 p = vec2(dot(vDisc, vec2(uUp.y, -uUp.x)), dot(vDisc, uUp));
  float r = length(p);
  float pixel = 1.0 / uRadius;
  float cover = 1.0 - smoothstep(1.0 - pixel, 1.0 + pixel, r);

  vec3 halo = vec3(0.62, 0.70, 0.86) * uLit * uLit *
    (0.16 * exp(-max(r - 1.0, 0.0) * 1.6) + 0.035 * exp(-max(r - 1.0, 0.0) * 0.45)) *
    (1.0 - smoothstep(6.0, 9.0, r));

  vec3 disc = vec3(0.0);
  if (cover > 0.0) {
    vec2 q = p / max(r, 1.0);
    vec3 normal = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0)));
    float ragged = fbm3(normal * 4.0, 4, 0.55);
    float albedo = 1.0 + 0.2 * fbm3(normal * 11.0 + 3.0, 4, 0.6);
    for (int i = 0; i < 9; i++) {
      float d = length(q - MARIA[i].xy) / MARIA[i].z + ragged * 0.55;
      albedo *= 1.0 - 0.36 * MARIA[i].w * (1.0 - smoothstep(0.6, 1.15, d));
    }
    albedo += 0.3 * exp(-dot(q - vec2(-0.12, -0.70), q - vec2(-0.12, -0.70)) / 0.004);

    // Lunar dust scatters back toward its source, so the lit limb does not darken.
    float incidence = dot(normal, uLight);
    float sunlit = smoothstep(-0.03, 0.12, incidence) * mix(1.0, max(incidence, 0.0), 0.3);
    vec3 day = vec3(1.0, 0.955, 0.87) * albedo * sunlit * 1.7;
    vec3 earthshine = vec3(0.10, 0.14, 0.22) * albedo * 0.07 * (1.0 - uLit);
    disc = day + earthshine;
  }

  vec3 light = toneMap((disc * cover + halo * (1.0 - cover)) * uTint);
  outColor = vec4(light, cover * step(0.001, uTint.g));
}
