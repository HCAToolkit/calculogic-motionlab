import { useCallback } from "react";
import { useAppState, usePerceptionApp, useSampled } from "./appContext";

function ms(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1)} ms`;
}

export function StatusLine() {
  const app = usePerceptionApp();
  const { source, provider, recording, lastError } = useAppState();
  const stats = useSampled(useCallback(() => app.pipeline.stats, [app]), 4);
  const progress = useSampled(useCallback(() => app.recorderProgress, [app]), 4);

  const sourceText =
    source.status === "running"
      ? source.kind === "camera"
        ? "Camera"
        : `Replay: ${source.clipName} (${source.frameCount} frames)`
      : source.status === "starting"
        ? `Starting ${source.kind}…`
        : "No source";

  return (
    <div className="status-line">
      <span>Model: {provider.description} — {provider.status}</span>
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
      {recording.status === "saved" && <span>Saved {recording.clipName} ({recording.frameCount} frames)</span>}
      {provider.status === "error" && <span className="error">Model failed to load: {provider.error}</span>}
      {lastError && (
        <span className="error">
          {lastError} <button onClick={() => app.dismissError()}>Dismiss</button>
        </span>
      )}
    </div>
  );
}
