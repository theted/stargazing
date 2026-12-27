import { defineConfig } from "vite";

import { resolveGitHubPagesBase } from "./build/github-pages-base.js";
import { stripGlslPlugin } from "./build/strip-glsl.js";

export default defineConfig(() => ({
  plugins: [stripGlslPlugin()],
  base: resolveGitHubPagesBase({
    repository: process.env.GITHUB_REPOSITORY,
    isGitHubActions: process.env.GITHUB_ACTIONS === "true",
  }),
}));
