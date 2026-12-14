import { useCallback } from "react";
import { describeHandFilter } from "../diagnostics/hand-filter-status.results";
import { describeVmcOutput } from "../diagnostics/vmcOutputStatus";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

function ms(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1)} ms`;
}

export function StatusLine() {
  const app = usePerceptionApp();
  const { source, provider, recording, vmcOutput, handFilter, lastError } = useAppState();
  const stats = useSampled(useCallback(() => app.pipeline.stats, [app]), 4);
  const progress = useSampled(useCallback(() => app.recorderProgress, [app]), 4);
  const vmcActivity = useSampled(useCallback(() => app.vmcOutputActivity, [app]), 2);
  const vmcStatus = describeVmcOutput(vmcOutput, source, vmcActivity);
  const selection = useSampled(useCallback(() => app.handOutputSelection, [app]), 4);
  // The epoch is read at render, beside the state it belongs to; a sample from an earlier epoch is not shown.
  const handFilterStatus = describeHandFilter(handFilter, selection, app.handOutputSelectionEpoch, vmcOutput);

  const sourceText = (() => {
    switch (source.status) {
      case "running":
        return source.kind === "camera" ? "Camera" : `Replay: ${source.clipName} (${source.frameCount} frames)`;
      case "selecting":
        return "Choosing a clip…";
      case "starting":
        return `Starting ${source.kind}…`;
      case "stopping":
        return `Stopping ${source.kind}…`;
      case "idle":
        return "No source";
    }
  })();

  return (
    <div className="status-line">
      <span>Model: {provider.description} — {provider.status}</span>
      {provider.status === "ready" && provider.modelVerification === "custom-unverified" && (
        <span className="error">Custom model (unverified): results are not comparable with standard recordings.</span>
      )}
      <span>{sourceText}</span>
      <span>Frames: {stats.framesProcessed}</span>
      <span title="Frames the camera presented that perception never saw">Missed: {stats.framesMissed}</span>
      <span>Inference: {ms(stats.lastInferenceMs)} (avg {ms(stats.meanInferenceMs)})</span>
      {recording.status === "recording" && progress && (
        <span className="recording">
          ● {progress.clipName}: {progress.framesCaptured} frames, {progress.pendingWrites} writing
          {progress.framesSkipped > 0 && `, ${progress.framesSkipped} skipped (disk can't keep up)`}
        </span>
      )}
      {recording.status === "finishing" && <span>Saving {recording.clipName}…</span>}
      {recording.status === "preparing" && <span>Choosing where to save…</span>}
      {recording.status === "saved" && (
        <span>
          Saved {recording.clipName} ({recording.frameCount} frames
          {recording.framesSkipped > 0 ? `, ${recording.framesSkipped} skipped` : ""})
          {recording.partial && (
            <span className="error" title={recording.partial.failure}>
              {" "}partial: a write failed, frames saved before it still replay
            </span>
          )}
        </span>
      )}
      {vmcStatus && <span className={vmcStatus.isError ? "error" : undefined}>{vmcStatus.text}</span>}
      {handFilterStatus && <span>{handFilterStatus}</span>}
      {provider.status === "error" && <span className="error">Model failed to load: {provider.error}</span>}
      {lastError && (
        <span className="error">
          {lastError} <button onClick={() => app.dismissError()}>Dismiss</button>
        </span>
      )}
    </div>
  );
}
