import { useState } from "react";
import { ControlBar } from "./ControlBar";
import { InspectorPanel } from "./InspectorPanel";
import { LandmarkViewer } from "./LandmarkViewer";
import { StatusLine } from "./StatusLine";

export function App() {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showFace, setShowFace] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [privacyScreen, setPrivacyScreen] = useState(true);

  return (
    <div className="app">
      <ControlBar />
      <StatusLine />
      <main>
        <section className="viewer-column">
          <LandmarkViewer showFace={showFace} selectedKey={selectedKey} privacyScreen={privacyScreen} />
          <div className="viewer-options">
            <label title="Covers the face in this view for streaming. Recordings are not changed.">
              <input type="checkbox" checked={privacyScreen} onChange={(e) => setPrivacyScreen(e.target.checked)} /> Privacy screen
            </label>
            <label><input type="checkbox" checked={showFace} disabled={privacyScreen} onChange={(e) => setShowFace(e.target.checked)} /> Face mesh</label>
            <label><input type="checkbox" checked={frozen} onChange={(e) => setFrozen(e.target.checked)} /> Freeze inspector</label>
            <span className="legend">Faded = low model visibility · Hollow = calculated off-image</span>
          </div>
        </section>
        <InspectorPanel selectedKey={selectedKey} onSelect={setSelectedKey} frozen={frozen} />
      </main>
    </div>
  );
}
