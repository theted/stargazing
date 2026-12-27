#version 300 es
precision highp float;

uniform float uSigma;
uniform float uOpacity;

in float vCross;
in float vShade;

out vec4 outColor;

void main() {
  float line = exp(-0.5 * vCross * vCross / (uSigma * uSigma));
  vec3 light = vec3(0.34, 0.50, 0.82) * 0.075 * line * vShade * uOpacity;
  outColor = vec4(1.0 - exp(-light), 0.0);
}
