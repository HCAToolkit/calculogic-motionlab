import { useCallback, useState } from "react";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

/**
 * Controls for one motion-quality session (issue #29): start, stop, progress
 * and a report to copy. The report holds derived statistics only; the session
 * belongs to PerceptionApp, this panel only shows it.
 */
export function MotionQualityPanel() {
  const app = usePerceptionApp();
  const { motionQuality } = useAppState();
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const frames = useSampled(useCallback(() => app.motionQuality?.frames.length ?? null, [app]), 2);
  const active = motionQuality.status === "active";

  const copyReport = async () => {
    const report = app.motionQualityReport({ createdAt: new Date().toISOString(), annotation: { label, note } });
    if (!report) return;
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(report.status === "complete");
  };

  const status = (() => {
    switch (motionQuality.status) {
      case "idle":
        return "No session yet.";
      case "active":
        return frames ? `Collecting: ${frames} frames.` : "Armed. Collecting from the next processed frame.";
      case "complete":
        return `Ended (${motionQuality.endedBy === "stopped" ? "stopped" : "the source ended"}): ${frames ?? 0} frames.`;
    }
  })();

  return (
    <div className="control-bar benchmark">
      <strong title="Measures hand tracking and solved joint angles. Diagnostic only: motion output is not changed.">Motion quality</strong>
      <label>
        Case <input value={label} placeholder="e.g. open hand, still" onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        Note <input value={note} placeholder="clip, conditions" onChange={(e) => setNote(e.target.value)} />
      </label>
      {active ? (
        <button onClick={() => app.stopMotionQuality()}>Stop session</button>
      ) : (
        <button
          onClick={() => {
            setCopied(false);
            app.startMotionQuality();
          }}
        >
          Start session
        </button>
      )}
      <button disabled={motionQuality.status === "idle"} onClick={() => void copyReport()}>
        {copied ? "Copied" : active ? "Copy report so far" : "Copy report"}
      </button>
      <span>{status}</span>
    </div>
  );
}
