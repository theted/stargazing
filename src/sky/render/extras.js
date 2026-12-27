// Occasional passes drawn into the star buffer: the Moon and the Winter Hexagon.

import moonVert from "./shaders/moon.vert?raw";
import moonFrag from "./shaders/moon.frag?raw";
import figureVert from "./shaders/figure.vert?raw";
import figureFrag from "./shaders/figure.frag?raw";
import { createProgram, createStaticBuffer } from "./gl.js";
import { HEXAGON } from "../hexagon.js";

const SEGMENTS = 48;

export const createExtras = (gl) => {
  const moonProgram = createProgram(gl, moonVert, moonFrag);
  const figureProgram = createProgram(gl, figureVert, figureFrag);
  const emptyVao = gl.createVertexArray();

  const strip = new Float32Array((SEGMENTS + 1) * 4);
  for (let column = 0; column <= SEGMENTS; column += 1) strip.set([column, -1, column, 1], column * 4);
  const stripBuffer = createStaticBuffer(gl, strip);
  const stripVao = gl.createVertexArray();
  gl.bindVertexArray(stripVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, stripBuffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // Expects the star pass's blending.
  const drawHexagon = (frame) => {
    if (!(frame.hexagon > 0.002)) return;
    const u = figureProgram.uniforms;
    gl.useProgram(figureProgram.program);
    gl.uniformMatrix3fv(u.uEquatorialToView, false, frame.equatorialToView);
    gl.uniform3fv(u.uZenith, frame.zenith);
    gl.uniform2f(u.uResolution, frame.width, frame.height);
    gl.uniform2f(u.uCenter, frame.cx, frame.cy);
    gl.uniform1f(u.uScale, frame.scale);
    gl.uniform1f(u.uAlpha, frame.alpha);
    gl.uniform1f(u.uSigma, frame.sigma * 1.1);
    gl.uniform1f(u.uSegments, SEGMENTS);
    gl.uniform1f(u.uOpacity, frame.hexagon);
    gl.bindVertexArray(stripVao);
    for (let side = 0; side < HEXAGON.length; side += 1) {
      gl.uniform3fv(u.uStart, HEXAGON[side]);
      gl.uniform3fv(u.uEnd, HEXAGON[(side + 1) % HEXAGON.length]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2);
    }
  };

  // Drawn after the stars: it has its own blending, so the disc hides what is behind it.
  const drawMoon = (frame) => {
    const moon = frame.moon;
    if (!moon) return;
    const u = moonProgram.uniforms;
    gl.useProgram(moonProgram.program);
    gl.uniform2f(u.uResolution, frame.width, frame.height);
    gl.uniform2f(u.uCentre, moon.x, moon.y);
    gl.uniform1f(u.uRadius, moon.radius);
    gl.uniform2fv(u.uUp, moon.up);
    gl.uniform3fv(u.uLight, moon.light);
    gl.uniform1f(u.uLit, moon.illumination);
    gl.uniform3fv(u.uTint, moon.tint);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const dispose = () => {
    gl.deleteProgram(moonProgram.program);
    gl.deleteProgram(figureProgram.program);
    gl.deleteBuffer(stripBuffer);
    gl.deleteVertexArray(stripVao);
    gl.deleteVertexArray(emptyVao);
  };

  return { drawHexagon, drawMoon, dispose };
};
