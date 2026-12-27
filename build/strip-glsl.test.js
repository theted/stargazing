import { describe, expect, it } from "vitest";

import { stripGlsl } from "./strip-glsl.js";

describe("shader stripping", () => {
  it("drops comments and padding but keeps each directive on its own line", () => {
    const source = '#version 300 es\n\n// why\n#include "common.glsl"\nvoid main() {\n  float a = 1.0; // one\n}\n';
    expect(stripGlsl(source)).toBe('#version 300 es\n#include "common.glsl"\nvoid main() {\nfloat a = 1.0;\n}');
  });
});
