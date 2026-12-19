import { useEffect, useRef, useState } from "react";
import {
  browserMonitorConnection,
  browserMonitorRecords,
  BackgroundTimerRun,
  X5_TRIAL_PLAN,
  type BackgroundTimerMedia,
} from "../diagnostics/background-timer-run.logic";
import { TIMER_CONDITIONS, x5MonitorRecordsUrl, x5MonitorUrl, type MonitorRecords, type TimerCondition } from "../diagnostics/background-timer-protocol.contracts";
import type { TimerTrialRecord } from "../diagnostics/background-timer-trial.logic";
import { conditionHiddenMs, trialReport, x5Report, type X5ServingMode } from "../diagnostics/background-timer-trial.results";
import { browserSessionTimer } from "../diagnostics/perception-benchmark.logic";

/**
 * Experiment X5 (docs/ARCHITECTURE.md, "X5 experiment page"): controls,
 * prompts, the restore time and the copyable report. The trial lifecycle
 * (socket, tick chain, phases, release) belongs to BackgroundTimerRun; this
 * panel starts and stops runs, forwards visibility and lifecycle events, and
 * keeps finished records in memory until the page is closed. Nothing is saved.
 * Copy report reads the monitor's records over HTTP, apart from any trial's
 * WebSocket, and matches them to trials by id.
 *
 * The progress display refreshes only while the page is visible, so while it
 * is hidden the trial's tick chain is the page's only repeating timer.
 */

const CONDITION_LABELS: Record<TimerCondition, string> = {
  "no-socket": "No WebSocket",
  "socket-idle": "WebSocket, idle",
  "socket-messages": "WebSocket, sending messages",
};

/** Time for the operator to read the prompt and minimize before the planned hidden span starts. */
const MINIMIZE_LEAD_MS = 10_000;

/** How long Copy report waits for the monitor's records. */
const RECORDS_TIMEOUT_MS = 3_000;

/**
 * The isolated X5 build (npm run x5:serve) has no development client; under
 * npm run dev the page also holds Vite's development WebSocket.
 */
const SERVING: X5ServingMode = import.meta.env.DEV ? "development-server" : "static-build";

/** Random, page-local: tells this page's trials apart in the monitor's records and identifies nothing else. */
const PAGE_ID = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");

function browserMedia(): BackgroundTimerMedia {
  return {
    timer: browserSessionTimer,
    visibility: () => (document.visibilityState === "hidden" ? "hidden" : "visible"),
    connect: browserMonitorConnection,
  };
}

const pageVisible = () => document.visibilityState !== "hidden";
const ms = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${Math.round(value)} ms`);
const minutes = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${(value / 60_000).toFixed(2)} min`);

/** The wall-clock time to restore the window, shown on screen only; the report has no wall-clock times. */
function restoreTime(conditionStartMs: number): string {
  const at = Date.now() - (performance.now() - conditionStartMs) + MINIMIZE_LEAD_MS + X5_TRIAL_PLAN.plannedHiddenMs;
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function BackgroundTimerPanel() {
  const [condition, setCondition] = useState<TimerCondition>("no-socket");
  const [note, setNote] = useState("");
  const [records, setRecords] = useState<TimerTrialRecord[]>([]);
  const [status, setStatus] = useState("No trial yet.");
  const [, setRender] = useState(0);
  const [visible, setVisible] = useState(pageVisible());
  const [copied, setCopied] = useState<string | null>(null);
  const [monitorRecords, setMonitorRecords] = useState<MonitorRecords | null | undefined>(undefined);
  const current = useRef<BackgroundTimerRun | null>(null);
  const trialCount = useRef(0);

  // Visibility and lifecycle events go to the running trial; closing the page ends it.
  useEffect(() => {
    const onVisibility = () => {
      setVisible(pageVisible());
      current.current?.noteVisibility(pageVisible() ? "visible" : "hidden");
    };
    const onFreeze = () => current.current?.noteLifecycle("freeze");
    const onResume = () => current.current?.noteLifecycle("resume");
    const onPageHide = () => current.current?.stop();
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("freeze", onFreeze);
    document.addEventListener("resume", onResume);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("freeze", onFreeze);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("pagehide", onPageHide);
      current.current?.stop();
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
    trialCount.current += 1;
    const trialId = `x5-${PAGE_ID}-${trialCount.current}`;
    const run = new BackgroundTimerRun(trialId, condition, browserMedia(), X5_TRIAL_PLAN, () => setRender((n) => n + 1));
    current.current = run;
    setCopied(null);
    setStatus("Starting…");
    const record = await run.run();
    current.current = null;
    setRecords((previous) => [...previous, record]);
    setStatus(`${CONDITION_LABELS[record.condition]}: ended (${record.endedBy}${record.error ? `: ${record.error}` : ""}).`);
  };

  const copyReport = async () => {
    const read = await browserMonitorRecords(x5MonitorRecordsUrl(), RECORDS_TIMEOUT_MS);
    setMonitorRecords(read);
    const report = x5Report(records, X5_TRIAL_PLAN, read, {
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      note,
      serving: SERVING,
      monitorRecordsUrl: x5MonitorRecordsUrl(),
    });
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(read === null ? "Copied, without the monitor's records (monitor not reachable)" : "Copied, with the monitor's records");
  };

  const run = current.current;
  const phase = run?.trial.phase ?? null;
  const conditionStart = run?.trial.record.phases.find((p) => p.name === "condition")?.startMs;
  const prompt =
    run === null
      ? null
      : phase === "connecting"
        ? "Connecting to the monitor…"
        : phase === null || phase === "warm-up" || phase === "before"
          ? "Keep this page visible until it says Now."
          : phase === "condition" && conditionStart !== undefined
            ? `Now: minimize this window straight away. Restore it at ${restoreTime(conditionStart)} (taskbar clock), then press I'm back.`
            : "Keep this page visible. The trial ends by itself in 30 s.";

  return (
    <div style={{ padding: 16, maxWidth: 1100 }}>
      <h2>Experiment X5: background timers</h2>
      {SERVING === "development-server" && (
        <p className="note" style={{ color: "#b00" }}>
          This page is served by the development server, which keeps its own WebSocket open: the No WebSocket condition isn't measured here. Use npm
          run x5:serve.
        </p>
      )}
      <p className="note">
        Runs a 250 ms timer while the window is minimized, with no WebSocket, an idle WebSocket, or a WebSocket sending messages to the X5 monitor
        ({x5MonitorUrl()}, started with npm run x5:monitor). Copy report also reads the monitor's records from {x5MonitorRecordsUrl()}: keep the
        monitor running until the report is copied. No camera, no model, nothing sent to VMC, nothing saved. Steps: README, "Experiment X5".
      </p>
      <div className="control-bar">
        <label>
          Condition{" "}
          <select value={condition} disabled={running} onChange={(e) => setCondition(e.target.value as TimerCondition)}>
            {TIMER_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Note <input value={note} size={40} placeholder="revision, running applications" onChange={(e) => setNote(e.target.value)} />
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
            {CONDITION_LABELS[run.condition]}, phase {phase ?? "starting"}: {run.trial.tickCount} ticks.
          </p>
        </>
      ) : (
        <p>{status}</p>
      )}
      {copied && <p>{copied}.</p>}
      {records.length > 0 && <TrialTable records={records} monitorRecords={monitorRecords} />}
    </div>
  );
}

/** A glance at the finished trials; the report holds the full measurements. */
/** `monitorRecords`: undefined until Copy report has read them, null when it couldn't. */
function TrialTable({ records, monitorRecords }: { records: readonly TimerTrialRecord[]; monitorRecords: MonitorRecords | null | undefined }) {
  const headings = [
    "Condition",
    "Ended",
    "Hidden",
    "Before: ticks/s",
    "Hidden ≤ 5 min: longest gap",
    "Hidden > 5 min: longest gap",
    "After: ticks/s",
    "Recovery",
    "Connection",
    "Monitor",
  ];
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
        {records.map((record, i) => {
          const report = trialReport(record, X5_TRIAL_PLAN, monitorRecords ?? null);
          const phase = (name: string) => report.phases.find((p) => p.name === name);
          const span = report.hiddenSpans.reduce<(typeof report.hiddenSpans)[number] | null>(
            (longest, s) => (longest === null || s.durationMs > longest.durationMs ? s : longest),
            null,
          );
          const cells = [
            CONDITION_LABELS[record.condition],
            report.endedBy ?? "–",
            minutes(conditionHiddenMs(report)),
            phase("before")?.ticks.ratePerS ?? "–",
            ms(span?.firstFiveMinutes.ticks.longestSilenceMs),
            ms(span?.afterFiveMinutes?.ticks.longestSilenceMs),
            phase("after")?.ticks.ratePerS ?? "–",
            report.recovery.basis === "none" ? "–" : ms(report.recovery.tickMs),
            report.connection === null ? "none" : report.connection.openThroughMeasuredSpan ? "open throughout" : "interrupted",
            report.monitor === null ? "–" : monitorRecords === undefined ? "read on Copy report" : report.monitor.status,
          ];
          return (
            <tr key={i}>
              {cells.map((cell, j) => (
                <td key={j} style={{ padding: "2px 10px" }}>
                  {cell}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
