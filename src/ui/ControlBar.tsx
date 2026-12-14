import { HAND_FILTER_SHORTLIST } from "../application/hand-filter-shortlist.knowledge";
import { oneEuroParameterSetId } from "../motion/hand/filters/filtered-hand-pose.contracts";
import type { InferenceDelegate } from "../perception/providers/mediapipe/visionRuntime";
import type { ReplayPacing } from "../recording/clipReplaySource";
import { useAppState, usePerceptionApp } from "./appContext";

/** The shortlist only (D2): no free numeric entry. */
const FILTER_CHOICES = HAND_FILTER_SHORTLIST.map((c) => ({ ...c, id: oneEuroParameterSetId(c.parameters) }));

export function ControlBar() {
  const app = usePerceptionApp();
  const { source, provider, delegate, faceBlendshapes, recording, replayPacing, clipStorageSupported, vmcOutput, handFilter } = useAppState();
  const vmcActive = vmcOutput.status === "connecting" || vmcOutput.status === "connected";
  const idle = source.status === "idle";
  const ready = provider.status === "ready";
  const cameraRunning = source.status === "running" && source.kind === "camera";
  const isRecording = recording.status === "recording";
  const recordingBusy = recording.status === "preparing" || recording.status === "finishing";
  const stoppable = source.status !== "idle" && source.status !== "stopping";

  return (
    <div className="control-bar">
      <div className="group">
        <button disabled={!idle || !ready} onClick={() => void app.startCamera()}>Start camera</button>
        <button disabled={!idle || !ready || !clipStorageSupported} onClick={() => void app.replayClip()}>Replay clip…</button>
        <button disabled={!stoppable} onClick={() => void app.stopSource()}>Stop</button>
      </div>

      <div className="group">
        {isRecording ? (
          <button className="danger" onClick={() => void app.stopRecording()}>Stop recording</button>
        ) : (
          <button
            disabled={!cameraRunning || !clipStorageSupported || recordingBusy}
            onClick={() => void app.startRecording()}
          >
            Record clip…
          </button>
        )}
      </div>

      <div className="group">
        <label title="Sends finger rotations only, through the local bridge (npm run bridge), to Warudo or another VMC receiver.">
          <input
            type="checkbox"
            checked={vmcActive}
            onChange={(e) => (e.target.checked ? app.enableVmcOutput() : app.disableVmcOutput())}
          />
          VMC fingers
        </label>
        <label title="Experimental One Euro filtering of the finger pose sent to VMC, against the unfiltered reference. Not a default; viewers and diagnostics stay unfiltered.">
          Finger filter
          <select
            value={handFilter.status === "on" ? handFilter.parameterSetId : "off"}
            onChange={(e) => app.setHandFilter(FILTER_CHOICES.find((c) => c.id === e.target.value)?.parameters ?? null)}
          >
            <option value="off">Off (unfiltered)</option>
            {FILTER_CHOICES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label} ({c.id})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="group">
        <label>
          Delegate
          <select
            value={delegate}
            disabled={!idle}
            onChange={(e) => void app.setDelegate(e.target.value as InferenceDelegate)}
          >
            <option value="GPU">GPU</option>
            <option value="CPU">CPU (more repeatable)</option>
          </select>
        </label>
        <label title="Changing it reloads the model.">
          <input
            type="checkbox"
            checked={faceBlendshapes}
            disabled={!idle}
            onChange={(e) => void app.setFaceBlendshapes(e.target.checked)}
          />
          Face blendshapes
        </label>
        <label>
          Replay pacing
          <select
            value={replayPacing}
            disabled={!idle}
            onChange={(e) => app.setReplayPacing(e.target.value as ReplayPacing)}
          >
            <option value="realtime">Real time</option>
            <option value="as-fast-as-possible">As fast as possible</option>
          </select>
        </label>
      </div>

      {!clipStorageSupported && <span className="note">Recording and replay need Chrome or Edge.</span>}
    </div>
  );
}
