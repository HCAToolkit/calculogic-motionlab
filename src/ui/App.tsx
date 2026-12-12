import { useState } from "react";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import { useAppState, usePerceptionApp } from "./appContext";
import { ControlBar } from "./ControlBar";
import { InspectorPanel } from "./InspectorPanel";
import { LandmarkViewer } from "./LandmarkViewer";
import { MotionQualityPanel } from "./motion-quality-panel.build";
import { PerceptionBenchmarkPanel } from "./perception-benchmark-panel.build";
import { StatusLine } from "./StatusLine";

export function App() {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [frozen, setFrozen] = useState(false);
  // Viewer options live in the app state, so a benchmark records them.
  const app = usePerceptionApp();
  const { privacyMode, overlays } = useAppState().viewer;

  return (
    <div className="app">
      <ControlBar />
      <StatusLine />
      <PerceptionBenchmarkPanel />
      <MotionQualityPanel />
      <main>
        <section className="viewer-column">
          <LandmarkViewer overlays={overlays} selectedKey={selectedKey} privacyMode={privacyMode} />
          <div className="viewer-options">
            <label title="What this view shows of the camera image, for streaming. Recordings are not changed.">
              Camera image{" "}
              <select value={privacyMode} onChange={(e) => app.setViewerOptions({ privacyMode: e.target.value as ViewerPrivacyMode })}>
                <option value="landmarks-only">Hidden (landmarks only)</option>
                <option value="face-cover">Face covered (best effort)</option>
                <option value="off">Shown</option>
              </select>
            </label>
            <label title="Draws the facial landmarks, in any camera image mode. Never draws camera pixels; the mesh outlines facial features.">
              <input type="checkbox" checked={overlays.faceMesh} onChange={(e) => app.setViewerOptions({ overlays: { faceMesh: e.target.checked } })} /> Face mesh
            </label>
            <label><input type="checkbox" checked={frozen} onChange={(e) => setFrozen(e.target.checked)} /> Freeze inspector</label>
            <span className="legend">Faded = low model visibility · Hollow = calculated off-image</span>
          </div>
        </section>
        <InspectorPanel selectedKey={selectedKey} onSelect={setSelectedKey} frozen={frozen} />
      </main>
    </div>
  );
}
