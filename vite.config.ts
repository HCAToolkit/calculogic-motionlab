import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type UserConfig } from "vite";

const tasksVisionVersion: string = JSON.parse(
  readFileSync(new URL("./node_modules/@mediapipe/tasks-vision/package.json", import.meta.url), "utf8"),
).version;

/**
 * Experiment X5's isolated serving mode (docs/ARCHITECTURE.md, "X5 experiment
 * page"), selected with `--mode x5`: a static build of background-timer.html
 * alone, served by `vite preview`. A built page loads no development client,
 * so it opens no development WebSocket: the only WebSocket the page can open
 * is the experiment's own. Every other mode (`npm run dev`, the production
 * build) is unchanged.
 *
 *   npm run x5:serve   # builds to dist-x5/ and serves http://localhost:4173/background-timer.html
 */
const X5_MODE = "x5";
const X5_SERVE_PORT = 4173;

const x5Serving: UserConfig = {
  // The page uses nothing from public/ (the MediaPipe runtime), so none of it is copied.
  publicDir: false,
  build: {
    outDir: "dist-x5",
    emptyOutDir: true,
    rollupOptions: { input: { "background-timer": fileURLToPath(new URL("./background-timer.html", import.meta.url)) } },
  },
  preview: { port: X5_SERVE_PORT, strictPort: true },
};

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __MEDIAPIPE_TASKS_VISION_VERSION__: JSON.stringify(tasksVisionVersion),
  },
  server: { port: 5173 },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "bridge/**/*.test.ts", "scripts/**/*.test.ts"],
  },
  ...(mode === X5_MODE ? x5Serving : {}),
}));
