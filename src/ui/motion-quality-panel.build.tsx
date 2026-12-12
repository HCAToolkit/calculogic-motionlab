import { useCallback, useState } from "react";
import type { MotionQualityEnd } from "../diagnostics/hand-motion-quality.results";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

const END_TEXT: Record<MotionQualityEnd, string> = {
  stopped: "stopped",
  "source-ended": "the source ended",
  "source-failed": "the source failed",
  "frame-limit": "collection limit reached; later frames were not measured",
};

/**
 * Controls for one motion-quality session (issue #29): start, stop, progress
 * and, once the session has ended, a report to copy. The report holds derived statistics only; the session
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
    setCopied(true);
  };

  const status = (() => {
    switch (motionQuality.status) {
      case "idle":
        return "No session yet.";
      case "active":
        return frames
          ? `Collecting: ${frames} of at most ${app.motionQuality?.limit.maxFrames ?? "?"} frames.`
          : "Armed. Collecting from the next processed frame.";
      case "complete":
        return `Ended (${END_TEXT[motionQuality.endedBy]}): ${frames ?? 0} frames.`;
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
      {/* Building the report is synchronous, so it is offered only once the session has ended: never while perception runs for it. */}
      <button
        disabled={motionQuality.status !== "complete"}
        title="Building the report briefly blocks the page. If the camera or a replay is still running, stop it first when uninterrupted output matters."
        onClick={() => void copyReport()}
      >
        {copied ? "Copied" : "Copy report"}
      </button>
      <span>{status}</span>
    </div>
  );
}
