import { useState } from "react";
import { ControlBar } from "./ControlBar";
import { InspectorPanel } from "./InspectorPanel";
import { LandmarkViewer } from "./LandmarkViewer";
import { StatusLine } from "./StatusLine";

export function App() {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showFace, setShowFace] = useState(true);
  const [frozen, setFrozen] = useState(false);

  return (
    <div className="app">
      <ControlBar />
      <StatusLine />
      <main>
        <section className="viewer-column">
          <LandmarkViewer showFace={showFace} selectedKey={selectedKey} />
          <div className="viewer-options">
            <label><input type="checkbox" checked={showFace} onChange={(e) => setShowFace(e.target.checked)} /> Face mesh</label>
            <label><input type="checkbox" checked={frozen} onChange={(e) => setFrozen(e.target.checked)} /> Freeze inspector</label>
            <span className="legend">Faded = low model visibility · Hollow = calculated off-image</span>
          </div>
        </section>
        <InspectorPanel selectedKey={selectedKey} onSelect={setSelectedKey} frozen={frozen} />
      </main>
    </div>
  );
}
