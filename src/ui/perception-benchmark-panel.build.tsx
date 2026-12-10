import { useCallback, useEffect, useState } from "react";
import { sessionOutcome, type SessionOutcome } from "../diagnostics/perception-benchmark.results";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

const OUTCOME_TEXT: Record<SessionOutcome, string> = {
  completed: "completed",
  "ended-early": "ended early: the source stopped before the planned end",
  "insufficient-measurement": "insufficient measurement: no frames after warm-up",
  cancelled: "cancelled",
  "source-failed": "source failed",
  "source-mismatch": "wrong source for the plan",
  "in-progress": "in progress",
};

/**
 * Controls for one perception benchmark session (issue #15): start, cancel,
 * progress and a self-contained report to copy. The session's window and
 * counters belong to the benchmark session; this panel only shows them.
 */
export function PerceptionBenchmarkPanel() {
  const app = usePerceptionApp();
  const { benchmark } = useAppState();
  const [plan, setPlan] = useState<"live" | "replay">("live");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const progress = useSampled(
    useCallback(() => {
      const session = app.benchmark;
      if (!session) return null;
      const progress = { phase: session.phase, elapsedS: Math.floor(session.elapsedMs / 1000), frames: session.framesInWindow };
      if (session.phase !== "complete") return { ...progress, outcome: null, unattributed: false };
      const record = session.record;
      return { ...progress, outcome: sessionOutcome(record), unattributed: record.finalizations.some((f) => f.state === "unavailable") };
    }, [app]),
    2,
  );
  const active = benchmark.status === "active";
  // Until the session ends and its clip is finished, a copied report is marked preliminary.
  const preliminary = active || (benchmark.status === "complete" && benchmark.awaitingFinalization);

  useEffect(() => {
    if (!active) return;
    const report = () => app.notePageVisibility(document.hidden);
    report();
    document.addEventListener("visibilitychange", report);
    return () => document.removeEventListener("visibilitychange", report);
  }, [app, active]);

  const copyReport = async () => {
    const report = app.benchmarkReport({
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      annotation: { label, note },
    });
    if (!report) return;
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(report.status === "final");
  };

  const status = (() => {
    if (!progress) return "No session yet.";
    switch (progress.phase) {
      case "waiting":
        // The live session's clock starts at its first frame, not when it is armed.
        return benchmark.status === "active" && benchmark.plan === "live"
          ? "Armed. Waiting for the first camera frame: the 60 s session, warm-up included, starts then."
          : "Armed. Waiting for the replay's first frame.";
      case "warm-up":
        return `Warm-up (${progress.elapsedS} s)…`;
      case "measuring":
        return `Measuring: ${progress.elapsedS} s, ${progress.frames} frames in the window`;
      case "complete": {
        const waiting = benchmark.status === "complete" && benchmark.awaitingFinalization;
        const outcome = progress.outcome ? OUTCOME_TEXT[progress.outcome] : "ended";
        return [
          `Ended (${outcome}): ${progress.frames} frames in the window.`,
          waiting ? "Waiting for the recording to finish: the report is preliminary until then." : "",
          progress.unattributed ? "A recording's result could not be attributed to this session (see the report)." : "",
        ]
          .filter(Boolean)
          .join(" ");
      }
    }
  })();

  return (
    <div className="control-bar benchmark">
      <strong>Benchmark</strong>
      <label>
        Plan
        <select value={plan} disabled={active} onChange={(e) => setPlan(e.target.value as "live" | "replay")}>
          <option value="live">Live: 60 s from the first frame, first 5 s excluded</option>
          <option value="replay">Replay: whole clip, first 30 frames excluded</option>
        </select>
      </label>
      <label>
        Case <input value={label} placeholder="e.g. A, repetition 1" onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        Note <input value={note} placeholder="changed conditions" onChange={(e) => setNote(e.target.value)} />
      </label>
      {active ? (
        <button onClick={() => app.cancelBenchmark()}>Cancel session</button>
      ) : (
        <button
          onClick={() => {
            setCopied(false);
            app.startBenchmark(plan);
          }}
        >
          Start session
        </button>
      )}
      <button disabled={!progress} onClick={() => void copyReport()}>
        {copied && !preliminary ? "Copied" : preliminary ? "Copy preliminary report" : "Copy report"}
      </button>
      <span>{status}</span>
    </div>
  );
}
