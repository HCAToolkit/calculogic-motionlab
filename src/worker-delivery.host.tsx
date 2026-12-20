import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WorkerDeliveryPanel } from "./ui/worker-delivery-panel.build";
import "./ui/styles.css";

// Development-only page for experiment X2, served by `npm run x2:serve` at /worker-delivery.html. Not part of the production build.
const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <WorkerDeliveryPanel />
  </StrictMode>,
);
