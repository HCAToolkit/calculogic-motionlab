import type { HandMotionSnapshot } from "../application/handMotionStage";
import { inspectHands, type HandInspection } from "../diagnostics/handInspection";

const angle = (v: number | null) => (v === null ? "–" : `${v.toFixed(0)}°`);

export function HandMotionView({ snapshot }: { snapshot: HandMotionSnapshot | null }) {
  if (!snapshot) return <p>No hand motion yet.</p>;
  return (
    <div className="hands">
      <p className="note">
        Solved from world landmarks. Assumes zero twist and a straight-finger rest pose; see docs/ARCHITECTURE.md.
      </p>
      {inspectHands(snapshot).map((hand) => (
        <HandView key={hand.side} hand={hand} />
      ))}
    </div>
  );
}

function HandView({ hand }: { hand: HandInspection }) {
  return (
    <div className="section">
      <h3>
        {hand.side} hand: <span className={`state ${hand.evaluation}`}>{hand.evaluation}</span> → output{" "}
        <span className={`state ${hand.output}`}>{hand.output}</span>
      </h3>
      {hand.detail && <p className="note">{hand.detail}</p>}
      {hand.joints.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Finger</th>
              <th>Joint</th>
              <th>Bend</th>
              <th>Flexion</th>
              <th>Abduction</th>
              <th title="Sideways bend a hinge joint cannot express; large values mean a poor fit">Hinge residual</th>
            </tr>
          </thead>
          <tbody>
            {hand.joints.map((j) => (
              <tr key={`${j.finger}-${j.joint}`}>
                <td>{j.finger}</td>
                <td>{j.joint}</td>
                <td>{angle(j.bend)}</td>
                <td>{angle(j.flexion)}</td>
                <td>{angle(j.abduction)}</td>
                <td>{angle(j.hingeResidual)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
