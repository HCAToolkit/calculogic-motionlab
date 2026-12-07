import { useCallback, useMemo, useState } from "react";
import { inspectSnapshot, summarizeSourceOutput, type ObservationSection } from "../diagnostics/landmarkInspection";
import { usePerceptionApp, useSampled } from "./appContext";
import { HandMotionView } from "./HandMotionView";

interface Props {
  readonly selectedKey: string | null;
  readonly onSelect: (key: string | null) => void;
  readonly frozen: boolean;
}

const fmt = (v: number | undefined | null, digits = 3) => (v === undefined || v === null ? "–" : v.toFixed(digits));

export function InspectorPanel({ selectedKey, onSelect, frozen }: Props) {
  const app = usePerceptionApp();
  const [tab, setTab] = useState<"landmarks" | "hands" | "raw">("landmarks");
  // Sample perception and hand motion together so a frozen view stays consistent.
  const sampled = useSampled(useCallback(() => ({ perception: app.pipeline.latest, hands: app.handMotion.latest }), [app]), 5);
  const [frozenSample, setFrozenSample] = useState(sampled);
  if (!frozen && frozenSample !== sampled) setFrozenSample(sampled);
  const { perception: result, hands } = frozen ? frozenSample : sampled;

  const sections = useMemo(() => (result ? inspectSnapshot(result) : []), [result]);
  const selected = sections.find((s) => s.key === selectedKey) ?? sections[0] ?? null;

  if (!result) return <aside className="inspector empty">No observations yet. Start the camera or replay a clip.</aside>;

  return (
    <aside className="inspector">
      <header>
        <span>Frame {result.perception.frameIndex} @ {result.perception.timestampMs.toFixed(1)} ms</span>
        <span>{result.perception.provider.id}</span>
      </header>

      <nav className="tabs">
        <button className={tab === "landmarks" ? "active" : ""} onClick={() => setTab("landmarks")}>Landmarks</button>
        <button className={tab === "hands" ? "active" : ""} onClick={() => setTab("hands")}>Hands (solved)</button>
        <button className={tab === "raw" ? "active" : ""} onClick={() => setTab("raw")}>Raw model output</button>
      </nav>

      {tab === "raw" ? (
        <RawOutput format={result.perception.source.format} output={result.perception.source.output} />
      ) : tab === "hands" ? (
        <HandMotionView snapshot={hands} />
      ) : (
        <>
          <nav className="tabs">
            {sections.map((s) => (
              <button key={s.key} className={selected?.key === s.key ? "active" : ""} onClick={() => onSelect(s.key)}>
                {s.title}
              </button>
            ))}
            {selectedKey && <button onClick={() => onSelect(null)}>Show all</button>}
          </nav>
          {sections.length === 0 && <p>Nothing detected in this frame.</p>}
          {selected && <SectionView section={selected} />}
        </>
      )}
    </aside>
  );
}

function SectionView({ section }: { section: ObservationSection }) {
  const { observation, calculated, modelSignals } = section;
  const isFace = observation.kind === "face";
  return (
    <div className="section">
      <dl className="summary">
        <dt>Schema</dt>
        <dd>{observation.image.schema}</dd>
        <dt>World landmarks</dt>
        <dd>{observation.world ? `yes (${observation.world.reference.space === "world-metric" ? observation.world.reference.origin : ""})` : "no"}</dd>
        {observation.kind === "hand" && (
          <>
            <dt>Side</dt>
            <dd>{observation.side} ({observation.sideAssignment})</dd>
          </>
        )}
        <dt><span className="badge model">model</span> signals</dt>
        <dd>{modelSignals.length ? modelSignals.join(", ") : "none reported by this provider"}</dd>
        <dt><span className="badge calc">calc</span> in frame</dt>
        <dd>{calculated ? `${(calculated.inFrameRatio * 100).toFixed(0)}%` : "–"}</dd>
        <dt><span className="badge calc">calc</span> mean movement</dt>
        <dd>{fmt(calculated?.meanDisplacement, 4)}</dd>
      </dl>

      {observation.kind === "face" && observation.blendshapes && (
        <table className="landmarks">
          <thead><tr><th>Blendshape (top 10)</th><th><span className="badge model">model</span> score</th></tr></thead>
          <tbody>
            {[...observation.blendshapes].sort((a, b) => b.score - a.score).slice(0, 10).map((b) => (
              <tr key={b.name}><td>{b.name}</td><td>{fmt(b.score)}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      {!isFace && (
        <table className="landmarks">
          <thead>
            <tr>
              <th>#</th><th>Landmark</th><th>x</th><th>y</th><th>z</th>
              <th><span className="badge model">model</span> visibility</th>
              <th><span className="badge model">model</span> presence</th>
              <th><span className="badge calc">calc</span> in frame</th>
              <th><span className="badge calc">calc</span> movement</th>
            </tr>
          </thead>
          <tbody>
            {section.rows.map((row) => (
              <tr key={row.index} className={row.calculated?.inFrame === false ? "off-frame" : ""}>
                <td>{row.index}</td>
                <td>{row.name}</td>
                <td>{fmt(row.x)}</td>
                <td>{fmt(row.y)}</td>
                <td>{fmt(row.z)}</td>
                <td>{row.model.visibility === undefined ? "not reported" : fmt(row.model.visibility)}</td>
                <td>{row.model.presence === undefined ? "not reported" : fmt(row.model.presence)}</td>
                <td>{row.calculated ? (row.calculated.inFrame ? "yes" : "no") : "–"}</td>
                <td>{fmt(row.calculated?.displacement, 4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RawOutput({ format, output }: { format: string; output: unknown }) {
  const text = useMemo(() => summarizeSourceOutput(output), [output]);
  const copyFull = () => void navigator.clipboard.writeText(JSON.stringify(output, null, 2));
  return (
    <div className="section">
      <p>
        Format: <code>{format}</code>. Long landmark lists are shortened here.{" "}
        <button onClick={copyFull}>Copy full frame JSON</button>
      </p>
      <pre className="raw">{text}</pre>
    </div>
  );
}
