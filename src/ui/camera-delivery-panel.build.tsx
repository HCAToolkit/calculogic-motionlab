import { useEffect, useRef, useState } from "react";
import { CameraFrameSource } from "../capture/cameraFrameSource";
import { frameInfoOf } from "../capture/capturedFrame";
import { BenchmarkSession, browserSessionTimer, LIVE_SESSION_PLAN, SessionDeadline } from "../diagnostics/perception-benchmark.logic";
import { perceptionBenchmarkReport, sessionOutcome, type RunConfiguration } from "../diagnostics/perception-benchmark.results";

/**
 * Benchmark case A0 (issue #15): the camera source on its own, with a consumer
 * that only counts. No model is loaded and nothing is previewed or recorded,
 * so the session measures source delivery without the perception workload.
 * Same session plan and report as the main app's live benchmark.
 */
export function CameraDeliveryPanel() {
  const [label, setLabel] = useState("A0");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("Not run yet.");
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const last = useRef<{ session: BenchmarkSession; camera: CameraFrameSource } | null>(null);

  useEffect(() => {
    const report = () => last.current?.session.noteVisibility(document.hidden);
    document.addEventListener("visibilitychange", report);
    return () => document.removeEventListener("visibilitychange", report);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const session = last.current?.session;
      if (!session) return;
      if (session.phase === "waiting") setStatus("Waiting for the first camera frame: the 60 s, warm-up included, starts then.");
      else setStatus(`${session.phase}: ${Math.floor(session.elapsedMs / 1000)} s, ${session.framesInWindow} frames in the window`);
    }, 500);
    return () => clearInterval(id);
  }, [running]);

  const run = async () => {
    const camera = new CameraFrameSource();
    const session = new BenchmarkSession(LIVE_SESSION_PLAN);
    // The planned duration ends the session even if the camera stops delivering.
    const deadline = new SessionDeadline(session, browserSessionTimer, () => camera.stop());
    session.noteVisibility(document.hidden);
    last.current = { session, camera };
    setCopied(false);
    setRunning(true);
    setStatus("Starting the camera…");
    try {
      await camera.run((frame) => {
        session.addFrame({ frame: frameInfoOf(frame), recorder: null });
        if (session.phase === "complete") camera.stop();
        else deadline.update();
      });
      session.end("source-ended");
      setStatus(`Ended (${sessionOutcome(session.record)}): ${session.framesInWindow} frames in the window.`);
    } catch (error) {
      session.end("source-failed");
      setStatus(`Camera failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      deadline.cancel();
      setRunning(false);
    }
  };

  const copyReport = async () => {
    const current = last.current;
    if (!current) return;
    const run: RunConfiguration = {
      source: "camera-delivery-only",
      sourceConditions: current.camera.conditions(),
      delegate: null,
      faceBlendshapes: null,
      recording: false,
      vmcOutput: "off",
      viewer: null,
      responsibilities: [],
      provider: null,
    };
    const report = perceptionBenchmarkReport(current.session.record, {
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      annotation: { label, note },
      run,
    });
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
  };

  return (
    <div style={{ padding: 16, maxWidth: 1100 }}>
      <h2>Camera delivery (benchmark case A0)</h2>
      <p className="note">
        Runs the camera for 60 s from its first frame and counts delivered frames, excluding the first 5 s. No model runs and no frame is kept, shown or
        saved. Close the main app's tab first, so only this page uses the camera.
      </p>
      <div className="control-bar">
        <label>
          Case <input value={label} disabled={running} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label>
          Note <input value={note} disabled={running} placeholder="changed conditions" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button disabled={running} onClick={() => void run()}>Run 60 s</button>
        <button disabled={!running} onClick={() => last.current?.camera.stop()}>Stop</button>
        <button disabled={running || !last.current} onClick={() => void copyReport()}>{copied ? "Copied" : "Copy report"}</button>
      </div>
      <p>{status}</p>
    </div>
  );
}
