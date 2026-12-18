import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TrackDeliveryPanel } from "./ui/track-delivery-panel.build";
import "./ui/styles.css";

// Development-only page for experiment X1, served by `npm run dev` at /track-delivery.html. Not part of the production build.
const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <TrackDeliveryPanel />
  </StrictMode>,
);
