#version 300 es
precision highp float;

// One side of a sky figure: a hairline ribbon along the great circle between two stars,
// stopping short of each so the stars stay untouched.

#include "common.glsl"

layout(location = 0) in vec2 aStrip;

uniform mat3 uEquatorialToView;
uniform vec3 uZenith;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uScale;
uniform float uAlpha;
uniform float uSigma;
uniform float uSegments;
uniform vec3 uStart;
uniform vec3 uEnd;

out float vCross;
out float vShade;

const float GAP = 0.035; // radians left clear at each end

vec3 along(float angle, float t) {
  return (sin((1.0 - t) * angle) * uStart + sin(t * angle) * uEnd) / sin(angle);
}

void main() {
  float angle = acos(clamp(dot(uStart, uEnd), -1.0, 1.0));
  float u = aStrip.x / uSegments;
  float inset = GAP / angle;
  float t = mix(inset, 1.0 - inset, u);
  vec3 here = along(angle, t);

  bool visible;
  bool visibleNext;
  vec2 p = projectView(uEquatorialToView * here, uCenter, uScale, uAlpha, visible);
  vec2 next = projectView(uEquatorialToView * along(angle, t + 0.01), uCenter, uScale, uAlpha, visibleNext);
  vec2 tangent = dot(next - p, next - p) > 1e-6 ? normalize(next - p) : vec2(1.0, 0.0);

  float halfWidth = uSigma * 3.0;
  vec2 position = p + vec2(-tangent.y, tangent.x) * aStrip.y * halfWidth;
  gl_Position = vec4(position / uResolution * 2.0 - 1.0, 0.0, 1.0);
  vCross = aStrip.y * halfWidth;
  // Softer toward each star, and gone below the horizon.
  vShade = visible && visibleNext
    ? smoothstep(0.0, 0.18, u) * smoothstep(1.0, 0.82, u) * smoothstep(0.0, 0.1, dot(here, uZenith))
    : 0.0;
}
