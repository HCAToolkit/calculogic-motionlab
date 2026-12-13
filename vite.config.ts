import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const tasksVisionVersion: string = JSON.parse(
  readFileSync(new URL("./node_modules/@mediapipe/tasks-vision/package.json", import.meta.url), "utf8"),
).version;

export default defineConfig({
  plugins: [react()],
  define: {
    __MEDIAPIPE_TASKS_VISION_VERSION__: JSON.stringify(tasksVisionVersion),
  },
  server: { port: 5173 },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "bridge/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
