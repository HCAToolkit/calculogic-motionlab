import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type UserConfig } from "vite";

const tasksVisionVersion: string = JSON.parse(
  readFileSync(new URL("./node_modules/@mediapipe/tasks-vision/package.json", import.meta.url), "utf8"),
).version;

/**
 * The isolated serving modes of the background-execution experiments
 * (docs/ARCHITECTURE.md, "X5 experiment page" and "X2 experiment page"),
 * selected with `--mode x5` or `--mode x2`: a static build of one
 * experiment page alone, served by `vite preview`. A built page loads no
 * development client, so it opens no development WebSocket and runs none of
 * its activity. Every other mode (`npm run dev`, the production build) is
 * unchanged.
 *
 *   npm run x5:serve   # builds to dist-x5/ and serves http://localhost:4173/background-timer.html
 *   npm run x2:serve   # builds to dist-x2/ and serves http://localhost:4173/worker-delivery.html
 */
const EXPERIMENT_SERVE_PORT = 4173;

const EXPERIMENT_PAGES: Record<string, { readonly page: string; readonly outDir: string }> = {
  x5: { page: "background-timer", outDir: "dist-x5" },
  x2: { page: "worker-delivery", outDir: "dist-x2" },
};

function experimentServing(mode: string): UserConfig {
  const experiment = EXPERIMENT_PAGES[mode];
  if (!experiment) return {};
  return {
    // The pages use nothing from public/ (the MediaPipe runtime), so none of it is copied.
    publicDir: false,
    build: {
      outDir: experiment.outDir,
      emptyOutDir: true,
      rollupOptions: { input: { [experiment.page]: fileURLToPath(new URL(`./${experiment.page}.html`, import.meta.url)) } },
    },
    preview: { port: EXPERIMENT_SERVE_PORT, strictPort: true },
  };
}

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
  ...experimentServing(mode),
}));
