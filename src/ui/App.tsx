import { useState } from "react";
import { DEFAULT_PRIVACY_MODE, type ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import { ControlBar } from "./ControlBar";
import { InspectorPanel } from "./InspectorPanel";
import { LandmarkViewer } from "./LandmarkViewer";
import { PerceptionBenchmarkPanel } from "./perception-benchmark-panel.build";
import { StatusLine } from "./StatusLine";

export function App() {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showFace, setShowFace] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [privacyMode, setPrivacyMode] = useState<ViewerPrivacyMode>(DEFAULT_PRIVACY_MODE);

  return (
    <div className="app">
      <ControlBar />
      <StatusLine />
      <PerceptionBenchmarkPanel />
      <main>
        <section className="viewer-column">
          <LandmarkViewer showFace={showFace} selectedKey={selectedKey} privacyMode={privacyMode} />
          <div className="viewer-options">
            <label title="What this view shows of the camera image, for streaming. Recordings are not changed.">
              Camera image{" "}
              <select value={privacyMode} onChange={(e) => setPrivacyMode(e.target.value as ViewerPrivacyMode)}>
                <option value="landmarks-only">Hidden (landmarks only)</option>
                <option value="face-cover">Face covered (best effort)</option>
                <option value="off">Shown</option>
              </select>
            </label>
            <label><input type="checkbox" checked={showFace} disabled={privacyMode !== "off"} onChange={(e) => setShowFace(e.target.checked)} /> Face mesh</label>
            <label><input type="checkbox" checked={frozen} onChange={(e) => setFrozen(e.target.checked)} /> Freeze inspector</label>
            <span className="legend">Faded = low model visibility · Hollow = calculated off-image</span>
          </div>
        </section>
        <InspectorPanel selectedKey={selectedKey} onSelect={setSelectedKey} frozen={frozen} />
      </main>
    </div>
  );
}
