import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BackgroundTimerPanel } from "./ui/background-timer-panel.build";
import "./ui/styles.css";

// Development-only page for experiment X5, served by `npm run dev` at /background-timer.html. Not part of the production build.
const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <BackgroundTimerPanel />
  </StrictMode>,
);
