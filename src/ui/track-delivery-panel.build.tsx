import { useEffect, useRef, useState } from "react";
import { browserCameraMedia } from "../capture/cameraFrameSource";
import { browserSessionTimer } from "../diagnostics/perception-benchmark.logic";
import { TrackDeliveryRun, X1_TRIAL_PLAN, type TrackDeliveryMedia } from "../diagnostics/track-delivery-run.logic";
import { TRIAL_CONDITIONS, type TrialCondition, type TrialPaths, type TrialRecord } from "../diagnostics/track-delivery-trial.logic";
import { trialReport, x1Report } from "../diagnostics/track-delivery-trial.results";
import { browserTrackProcessorFactory } from "../diagnostics/track-frame-probe.logic";

/**
 * Experiment X1 (docs/ARCHITECTURE.md, "X1 experiment page"): controls,
 * condition prompts and the copyable report. The trial lifecycle (camera,
 * paths, phases, release) belongs to TrackDeliveryRun; this panel starts and
 * stops runs, forwards visibility changes, and keeps finished records in
 * memory until the page is closed. Nothing is saved.
 */

const CONDITION_LABELS: Record<TrialCondition, string> = {
  visible: "Visible and active",
  "background-tab": "Background tab",
  minimized: "Minimized window",
  covered: "Covered window",
};

const ACTIONS: Record<TrialCondition, string> = {
  visible: "Now: keep this page visible and do nothing. It continues by itself in 40 s.",
  "background-tab": "Now: open a new tab in this window (Ctrl+T) and stay on it about 40 s. Then come back and press I'm back.",
  minimized: "Now: minimize this window for about 40 s. Then restore it and press I'm back.",
  covered: "Now: cover this window completely with another application for about 40 s, without minimizing it. Then bring it to the front and press I'm back.",
};

function browserMedia(): TrackDeliveryMedia {
  return {
    getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    streamOf: (tracks) => new MediaStream(tracks),
    createVideo: browserCameraMedia.createVideo,
    createTrackProcessor: browserTrackProcessorFactory(),
    timer: browserSessionTimer,
    visibility: () => (document.visibilityState === "hidden" ? "hidden" : "visible"),
  };
}

const ms = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${Math.round(value)} ms`);

export function TrackDeliveryPanel() {
  const [condition, setCondition] = useState<TrialCondition>("visible");
  const [note, setNote] = useState("");
  const [paths, setPaths] = useState<TrialPaths>("both");
  const [records, setRecords] = useState<TrialRecord[]>([]);
  const [status, setStatus] = useState("No trial yet.");
  const [, setTick] = useState(0);
  const [copied, setCopied] = useState(false);
  const current = useRef<TrackDeliveryRun | null>(null);
  const trackAvailable = browserTrackProcessorFactory() !== null;

  // Visibility changes go to the running trial; closing the page releases the camera.
  useEffect(() => {
    const onVisibility = () => current.current?.noteVisibility(document.visibilityState === "hidden" ? "hidden" : "visible");
    const onPageHide = () => current.current?.stop();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      current.current?.stop();
    };
  }, []);

  // Progress display only; the trial's phases run on the run's own timers.
  const running = current.current !== null;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((t) => t + 1), 500);
    return () => clearInterval(id);
  }, [running]);

  const start = async () => {
    if (current.current) return;
    const run = new TrackDeliveryRun(condition, browserMedia(), X1_TRIAL_PLAN, () => setTick((t) => t + 1), paths);
    current.current = run;
    setCopied(false);
    setStatus("Starting the camera…");
    const record = await run.run();
    current.current = null;
    setRecords((previous) => [...previous, record]);
    setStatus(`${CONDITION_LABELS[record.condition]}: ended (${record.endedBy}${record.error ? `: ${record.error}` : ""}). Camera released.`);
  };

  const copyReport = async () => {
    const report = x1Report(records, X1_TRIAL_PLAN, { createdAt: new Date().toISOString(), userAgent: navigator.userAgent, note });
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
  };

  const run = current.current;
  const phase = run?.trial.phase ?? null;
  const prompt =
    run === null
      ? null
      : phase === null || phase === "warm-up" || phase === "before"
        ? "Keep this page visible until it says Now."
        : phase === "condition"
          ? ACTIONS[run.condition]
          : "Keep this page visible. The trial ends by itself.";

  return (
    <div style={{ padding: 16, maxWidth: 1100 }}>
      <h2>Experiment X1: camera track delivery</h2>
      <p className="note">
        Reads the same camera two ways, through video-presentation callbacks and directly from the camera track, and counts frames. No model runs and no
        frame, image, landmark or clip is kept or saved. Close MotionLab's main page first, so only this page uses the camera. Steps: README, "Experiment X1".
      </p>
      {!trackAvailable && <p className="note">This browser has no MediaStreamTrackProcessor on the page: trials run the presentation path alone.</p>}
      <div className="control-bar">
        <label>
          Condition{" "}
          <select value={condition} disabled={running} onChange={(e) => setCondition(e.target.value as TrialCondition)}>
            {TRIAL_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label title="The control without a track reader. Use it only if the comparison doesn't reproduce the known stall (README).">
          <input type="checkbox" checked={paths === "presentation-only"} disabled={running} onChange={(e) => setPaths(e.target.checked ? "presentation-only" : "both")} />
          Presentation only (control)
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
          {copied ? "Copied" : `Copy report (${records.length} trial${records.length === 1 ? "" : "s"})`}
        </button>
      </div>
      {run ? (
        <>
          <p style={{ fontSize: 20 }}>{prompt}</p>
          <p>
            {CONDITION_LABELS[run.condition]}, phase {phase ?? "starting"}: presentation {run.trial.framesOn("presentation")} frames
            {run.trial.record.trackPath === "available" ? `, track ${run.trial.framesOn("track")} frames` : ""}.
          </p>
        </>
      ) : (
        <p>{status}</p>
      )}
      {records.length > 0 && <TrialTable records={records} />}
    </div>
  );
}

/** A glance at the finished trials; the report holds the full measurements. */
function TrialTable({ records }: { records: readonly TrialRecord[] }) {
  return (
    <table style={{ borderCollapse: "collapse", marginTop: 12 }}>
      <thead>
        <tr>
          {["Condition", "Paths", "Ended", "Path", "Before: fps", "Condition: fps", "Longest silence (continuous)", "After: fps", "Recovery"].map((h) => (
            <th key={h} style={{ textAlign: "left", padding: "2px 10px" }}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {records.flatMap((record, i) => {
          const report = trialReport(record, X1_TRIAL_PLAN);
          const phase = (name: string) => report.phases.find((p) => p.name === name);
          return (["presentation", "track"] as const).map((path) => {
            const summary = (name: string) => (path === "presentation" ? phase(name)?.presentation : phase(name)?.track);
            const recovery = path === "presentation" ? report.recovery.presentationMs : report.recovery.trackMs;
            const unavailable = path === "track" && report.trackPath !== "available";
            return (
              <tr key={`${i}-${path}`}>
                <td style={{ padding: "2px 10px" }}>{path === "presentation" ? CONDITION_LABELS[record.condition] : ""}</td>
                <td style={{ padding: "2px 10px" }}>{path === "presentation" ? report.paths : ""}</td>
                <td style={{ padding: "2px 10px" }}>{path === "presentation" ? report.endedBy : ""}</td>
                <td style={{ padding: "2px 10px" }}>{path}</td>
                {unavailable ? (
                  <td colSpan={5} style={{ padding: "2px 10px" }}>
                    {report.trackPath}
                  </td>
                ) : (
                  <>
                    <td style={{ padding: "2px 10px" }}>{summary("before")?.ratePerS ?? "–"}</td>
                    <td style={{ padding: "2px 10px" }}>{summary("condition")?.ratePerS ?? "–"}</td>
                    <td style={{ padding: "2px 10px" }}>{ms((path === "presentation" ? report.measured?.presentation : report.measured?.track)?.longestSilenceMs)}</td>
                    <td style={{ padding: "2px 10px" }}>{summary("after")?.ratePerS ?? "–"}</td>
                    <td style={{ padding: "2px 10px" }}>{report.recovery.basis === "none" ? "–" : ms(recovery)}</td>
                  </>
                )}
              </tr>
            );
          });
        })}
      </tbody>
    </table>
  );
}
