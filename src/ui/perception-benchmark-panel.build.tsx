import { useCallback, useEffect, useState } from "react";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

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
      return session ? { phase: session.phase, elapsedS: Math.floor(session.elapsedMs / 1000), frames: session.framesInWindow } : null;
    }, [app]),
    2,
  );
  const active = benchmark.status === "active";

  useEffect(() => {
    if (!active) return;
    const report = () => app.notePageVisibility(document.hidden);
    report();
    document.addEventListener("visibilitychange", report);
    return () => document.removeEventListener("visibilitychange", report);
  }, [app, active]);

  const copyReport = async () => {
    const report = app.benchmarkReport({ createdAt: new Date().toISOString(), userAgent: navigator.userAgent, label, note });
    if (!report) return;
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
  };

  const status = (() => {
    if (!progress) return "No session yet.";
    switch (progress.phase) {
      case "waiting":
        return "Waiting for the first frame…";
      case "warm-up":
        return `Warm-up (${progress.elapsedS} s)…`;
      case "measuring":
        return `Measuring: ${progress.elapsedS} s, ${progress.frames} frames in the window`;
      case "complete":
        return `Complete (${benchmark.status === "complete" ? benchmark.endedBy : "ended"}): ${progress.frames} frames in the window.`;
    }
  })();

  return (
    <div className="control-bar benchmark">
      <strong>Benchmark</strong>
      <label>
        Plan
        <select value={plan} disabled={active} onChange={(e) => setPlan(e.target.value as "live" | "replay")}>
          <option value="live">Live: 60 s, first 5 s excluded</option>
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
      <button disabled={!progress || active} onClick={() => void copyReport()}>
        {copied ? "Copied" : "Copy report"}
      </button>
      <span>{status}</span>
    </div>
  );
}
