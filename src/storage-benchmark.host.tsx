import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StorageBenchmarkPanel } from "./ui/storage-benchmark-panel.build";
import "./ui/styles.css";

// Development-only page, served by `npm run dev` at /storage-benchmark.html. Not part of the production build.
const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <StorageBenchmarkPanel />
  </StrictMode>,
);
