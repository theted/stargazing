import { readFileSync } from "node:fs";

// Shader sources are imported as strings, which minifiers leave alone. Comments,
// indentation and blank lines are dead weight in a bundle; line structure is kept, so
// preprocessor directives still work.
export const stripGlsl = (source) =>
  source
    .replace(/\/\/.*$/gm, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");

export const stripGlslPlugin = () => ({
  name: "strip-glsl",
  apply: "build",
  enforce: "pre",
  load(id) {
    const match = /^(.*\.(?:glsl|vert|frag))\?raw$/.exec(id);
    return match ? `export default ${JSON.stringify(stripGlsl(readFileSync(match[1], "utf8")))}` : null;
  },
});
