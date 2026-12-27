// Occasional passes drawn into the star buffer: the Moon.

import moonVert from "./shaders/moon.vert?raw";
import moonFrag from "./shaders/moon.frag?raw";
import { createProgram } from "./gl.js";

export const createExtras = (gl) => {
  const moonProgram = createProgram(gl, moonVert, moonFrag);
  const emptyVao = gl.createVertexArray();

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
    gl.deleteVertexArray(emptyVao);
  };

  return { drawMoon, dispose };
};
