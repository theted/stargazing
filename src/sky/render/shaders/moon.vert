#version 300 es
precision highp float;

// The Moon as a single quad in the star buffer, so the landscape hides it like anything
// else in the sky.

uniform vec2 uResolution;
uniform vec2 uCentre;
uniform float uRadius;

out vec2 vDisc; // in Moon radii from the centre

const float REACH = 9.0;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vDisc = corner * REACH;
  gl_Position = vec4((uCentre + vDisc * uRadius) / uResolution * 2.0 - 1.0, 0.0, 1.0);
}
