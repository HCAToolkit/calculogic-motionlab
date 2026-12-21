import { useEffect, useRef, useState } from "react";
import { browserSessionTimer } from "../diagnostics/perception-benchmark.logic";
import { browserTrackProcessorFactory } from "../diagnostics/track-frame-probe.logic";
import type { PageToWorker, WorkerPath } from "../diagnostics/worker-delivery-protocol.contracts";
import { WorkerDeliveryRun, X2_TRIAL_PLAN, type WorkerDeliveryMedia } from "../diagnostics/worker-delivery-run.logic";
import {
  PATH_SELECTIONS,
  pathsOf,
  WORKER_TRIAL_CONDITIONS,
  type PathSelection,
  type WorkerTrialCondition,
  type WorkerTrialRecord,
} from "../diagnostics/worker-delivery-trial.logic";
import { trialReport, x2Report, type X2ServingMode } from "../diagnostics/worker-delivery-trial.results";
import { WORKER_HEARTBEAT_MS } from "../diagnostics/worker-frame-session.logic";

/**
 * Experiment X2 (docs/ARCHITECTURE.md, "X2 experiment page"): controls,
 * prompts, the restore time and the copyable report. The trial lifecycle
 * (camera, workers, detection, phases, release) belongs to WorkerDeliveryRun;
 * this panel creates the browser services, starts and stops runs, forwards
 * visibility and lifecycle events, and keeps finished records in memory until
 * the page is closed. Nothing is saved: a closed, reloaded or discarded page
 * loses every trial it held, so the operator copies the report after each.
 *
 * The progress display refreshes only while the page is visible.
 */

const CONDITION_LABELS: Record<WorkerTrialCondition, string> = {
  visible: "Visible",
  minimized: "Minimized",
};

const SELECTION_LABELS: Record<PathSelection, string> = {
  both: "Both (O2a and O2b)",
  "o2a-only": "O2a only (control)",
  "o2b-only": "O2b only (control)",
};

const PATH_LABELS: Record<WorkerPath, string> = { o2a: "O2a", o2b: "O2b" };

/** Time for the operator to read the prompt and minimize before the planned hidden span starts. */
const MINIMIZE_LEAD_MS = 10_000;

/** The isolated X2 build (npm run x2:serve) has no development client. */
const SERVING: X2ServingMode = import.meta.env.DEV ? "development-server" : "static-build";

function browserWorker(onMessage: (data: unknown) => void, onError: (message: string) => void) {
  const worker = new Worker(new URL("../diagnostics/worker-frame-reader.host.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event) => onMessage(event.data));
  worker.addEventListener("error", (event) => onError(event.message || "worker failed to load"));
  worker.addEventListener("messageerror", () => onError("a message from the worker couldn't be read"));
  return {
    // Throws DataCloneError when the browser can't transfer what is listed.
    post: (message: PageToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer),
    terminate: () => worker.terminate(),
  };
}

function browserMedia(): WorkerDeliveryMedia {
  return {
    getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    createWorker: browserWorker,
    createTrackProcessor: browserTrackProcessorFactory(globalThis),
    timer: browserSessionTimer,
    timeOriginMs: performance.timeOrigin,
    visibility: () => (document.visibilityState === "hidden" ? "hidden" : "visible"),
  };
}

const pageVisible = () => document.visibilityState !== "hidden";
const ms = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${Math.round(value)} ms`);
const minutes = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${(value / 60_000).toFixed(2)} min`);

/** The wall-clock time to restore the window, shown on screen only; the report has no wall-clock times. */
function restoreTime(conditionStartMs: number): string {
  const at = Date.now() - (performance.now() - conditionStartMs) + MINIMIZE_LEAD_MS + X2_TRIAL_PLAN.plannedHiddenMs;
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** What the operator should do now. */
function promptFor(run: WorkerDeliveryRun, conditionStart: number | undefined): string {
  const phase = run.trial.phase;
  if (run.trial.ended) return "Collecting the workers' records…";
  if (phase === null) return "Starting the camera…";
  if (phase === "starting") return "Starting the paths…";
  if (phase === "warm-up" || phase === "before") return run.condition === "minimized" ? "Keep this page visible until it says Now." : "Keep this page visible.";
  if (phase === "condition" && run.condition === "minimized" && conditionStart !== undefined) {
    return `Now: minimize this window straight away. Restore it at ${restoreTime(conditionStart)} (taskbar clock), then press I'm back.`;
  }
  if (phase === "condition") return "Keep this page visible.";
  return "Keep this page visible. The trial ends by itself in 30 s.";
}

export function WorkerDeliveryPanel() {
  const [condition, setCondition] = useState<WorkerTrialCondition>("visible");
  const [selection, setSelection] = useState<PathSelection>("both");
  const [note, setNote] = useState("");
  const [records, setRecords] = useState<WorkerTrialRecord[]>([]);
  const [status, setStatus] = useState("No trial yet.");
  const [, setRender] = useState(0);
  const [visible, setVisible] = useState(pageVisible());
  const [copied, setCopied] = useState(false);
  const current = useRef<WorkerDeliveryRun | null>(null);

  // Visibility and lifecycle events go to the running trial. Leaving the page tears it down at once:
  // asynchronous cleanup may never complete then, and the workers' buffered measurements are lost.
  useEffect(() => {
    const onVisibility = () => {
      setVisible(pageVisible());
      current.current?.noteVisibility(pageVisible() ? "visible" : "hidden");
    };
    const onFreeze = () => current.current?.noteLifecycle("freeze");
    const onResume = () => current.current?.noteLifecycle("resume");
    const onPageHide = () => current.current?.teardown();
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("freeze", onFreeze);
    document.addEventListener("resume", onResume);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("freeze", onFreeze);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("pagehide", onPageHide);
      current.current?.teardown();
    };
  }, []);

  // Progress display only, and only while visible.
  const running = current.current !== null;
  useEffect(() => {
    if (!running || !visible) return;
    const id = setInterval(() => setRender((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running, visible]);

  const start = async () => {
    if (current.current) return;
    const run = new WorkerDeliveryRun(condition, selection, browserMedia(), X2_TRIAL_PLAN, () => setRender((n) => n + 1));
    current.current = run;
    setCopied(false);
    setStatus("Starting…");
    const record = await run.run();
    current.current = null;
    setRecords((previous) => [...previous, record]);
    setStatus(`${CONDITION_LABELS[record.condition]}, ${SELECTION_LABELS[record.selection]}: ended (${record.endedBy}${record.error ? `: ${record.error}` : ""}).`);
  };

  const copyReport = async () => {
    const report = x2Report(records, X2_TRIAL_PLAN, {
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      note,
      serving: SERVING,
      heartbeatMs: WORKER_HEARTBEAT_MS,
    });
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
  };

  const run = current.current;
  const phase = run?.trial.phase ?? null;
  const conditionStart = run?.trial.record.phases.find((p) => p.name === "condition")?.startMs;
  const prompt = run === null ? null : promptFor(run, conditionStart);

  return (
    <div style={{ padding: 16, maxWidth: 1100 }}>
      <h2>Experiment X2: worker acquisition</h2>
      {SERVING === "development-server" && (
        <p className="note" style={{ color: "#b00" }}>
          This page is served by the development server, which adds its own client and WebSocket. Use npm run x2:serve for trials.
        </p>
      )}
      <p className="note">
        Reads camera frames in dedicated workers by two paths: O2a transfers a camera track to a worker, which reads it; O2b reads the track on this
        page and transfers the frame stream to a worker. Each frame is closed at once. No model, nothing drawn, nothing sent to VMC, nothing saved.
        Steps: README, "Experiment X2".
      </p>
      <div className="control-bar">
        <label>
          Condition{" "}
          <select value={condition} disabled={running} onChange={(e) => setCondition(e.target.value as WorkerTrialCondition)}>
            {WORKER_TRIAL_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Paths{" "}
          <select value={selection} disabled={running} onChange={(e) => setSelection(e.target.value as PathSelection)}>
            {PATH_SELECTIONS.map((s) => (
              <option key={s} value={s}>
                {SELECTION_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Note <input value={note} size={40} placeholder="browser, power settings, running applications" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button disabled={running} onClick={() => void start()}>
          Start trial
        </button>
        <button disabled={!run?.awaitingReturn} onClick={() => run?.operatorReturned()}>
          I'm back
        </button>
        <button disabled={!running} onClick={() => run?.stop()}>
          Stop
        </button>
        <button disabled={running || records.length === 0} onClick={() => void copyReport()}>
          {`Copy report (${records.length} trial${records.length === 1 ? "" : "s"})`}
        </button>
      </div>
      {run ? (
        <>
          <p style={{ fontSize: 20 }}>{prompt}</p>
          <p>
            {CONDITION_LABELS[run.condition]}, phase {phase ?? "starting"}.{" "}
            {pathsOf(run.selection)
              .map((path) => {
                const progress = run.progressOf(path);
                return `${PATH_LABELS[path]}: ${progress.status ?? "–"}, ${progress.frames} frames, ${progress.heartbeats} heartbeats`;
              })
              .join("; ")}
          </p>
        </>
      ) : (
        <p>{status}</p>
      )}
      {copied && <p>Copied. Paste it somewhere safe before the next trial: closing or reloading this page discards every trial.</p>}
      {records.length > 0 && <TrialTable records={records} />}
    </div>
  );
}

/** A glance at the finished trials, one row per path; the report holds the full measurements. */
function TrialTable({ records }: { records: readonly WorkerTrialRecord[] }) {
  const headings = ["Condition", "Path", "Ended", "Outcome", "Record", "Hidden", "Before: frames/s", "Hidden: longest silence", "Hidden: heartbeats", "After: frames/s", "Recovery"];
  return (
    <table style={{ borderCollapse: "collapse", marginTop: 12 }}>
      <thead>
        <tr>
          {headings.map((h) => (
            <th key={h} style={{ textAlign: "left", padding: "2px 10px" }}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {records.flatMap((record, i) => {
          const report = trialReport(record);
          const longestSpan = report.hiddenSpans.reduce<number | null>(
            (longest, s, j) => (longest === null || s.durationMs > report.hiddenSpans[longest]!.durationMs ? j : longest),
            null,
          );
          return report.paths.map((path) => {
            const phase = (name: string) => path.phases.find((p) => p.name === name)?.summary;
            const span = longestSpan === null ? undefined : path.hiddenSpans[longestSpan]?.whole;
            const cells = [
              CONDITION_LABELS[record.condition],
              PATH_LABELS[path.path],
              report.endedBy ?? "–",
              path.unavailableReason ? `unavailable: ${path.unavailableReason}` : path.outcome,
              path.record,
              minutes(longestSpan === null ? null : report.hiddenSpans[longestSpan]!.durationMs),
              phase("before")?.frames.ratePerS ?? "–",
              ms(span?.frames.longestSilenceMs),
              span?.heartbeat.beats ?? "–",
              phase("after")?.frames.ratePerS ?? "–",
              report.recovery.basis === "none" ? "–" : ms(path.recovery.framesMs),
            ];
            return (
              <tr key={`${i}-${path.path}`}>
                {cells.map((cell, j) => (
                  <td key={j} style={{ padding: "2px 10px" }}>
                    {cell}
                  </td>
                ))}
              </tr>
            );
          });
        })}
      </tbody>
    </table>
  );
}
