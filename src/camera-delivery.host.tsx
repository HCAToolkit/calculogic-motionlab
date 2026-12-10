import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CameraDeliveryPanel } from "./ui/camera-delivery-panel.build";
import "./ui/styles.css";

// Development-only page, served by `npm run dev` at /camera-delivery.html. Not part of the production build.
const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <CameraDeliveryPanel />
  </StrictMode>,
);
