import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { AppState } from "../application/appState";
import type { PerceptionApp } from "../application/perceptionApp";

export const AppContext = createContext<PerceptionApp | null>(null);

export function usePerceptionApp(): PerceptionApp {
  const app = useContext(AppContext);
  if (!app) throw new Error("usePerceptionApp must be used inside AppContext");
  return app;
}

export function useAppState(): AppState {
  const app = usePerceptionApp();
  return useSyncExternalStore(app.state.subscribe, app.state.getState);
}

/** Samples a per-frame value at a fixed rate so inference never drives re-renders. */
export function useSampled<T>(read: () => T, hz: number): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const id = setInterval(() => setValue(read()), 1000 / hz);
    return () => clearInterval(id);
  }, [read, hz]);
  return value;
}
