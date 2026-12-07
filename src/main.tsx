import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PerceptionApp } from "./application/perceptionApp";
import { App } from "./ui/App";
import { AppContext } from "./ui/appContext";
import "./ui/styles.css";

const app = new PerceptionApp();
void app.initialize();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <StrictMode>
    <AppContext.Provider value={app}>
      <App />
    </AppContext.Provider>
  </StrictMode>,
);
