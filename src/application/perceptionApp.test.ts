import { describe, expect, it, vi } from "vitest";
import type { FrameSource } from "../capture/capturedFrame";
import { FakeDirectoryHandle } from "../testSupport/fakeFileSystem";
import { FakeProvider, FakeVmcBridge, ManualSessionTimer, ManualReplaySource, ManualSource, deferred, flush, makeFrame } from "../testSupport/fakes";
import { POSES, SYNTHETIC_MOTION_SCRIPT, curledBy, SYNTHETIC_RECORDING_PROVIDER, handObservation, syntheticClip, syntheticHolisticOutput, type SyntheticClipFrame } from "../testSupport/syntheticHand";
import { normalizeHolisticOutput } from "../perception/providers/mediapipe/holistic/normalizeHolisticOutput";
import { analyzeRecordedClip, prepareRecordedClip } from "./offline-motion-quality.logic";
import type { RecorderResult } from "../recording/clipRecorder";
import { handPoseMessage } from "../integrations/vmc/handPoseMessage";
import { HAND_FILTER_SHORTLIST } from "./hand-filter-shortlist.knowledge";
import { currentSelection } from "./effective-hand-output.logic";
import { DEFAULT_VMC_BRIDGE_URL, PerceptionApp, type ClipRecorderLike, type PerceptionAppDependencies } from "./perceptionApp";

function fakeRecorder(onFinish: () => void = () => {}, finishResult: Pick<RecorderResult, "status" | "failure"> = { status: "complete" }): ClipRecorderLike & { captured: number; aborted: boolean } {
  const recorder = {
    clipName: "clip-test",
    captured: 0,
    aborted: false,
    get progress() {
      return { clipName: "clip-test", framesCaptured: recorder.captured, pendingWrites: 0, framesSkipped: 0 };
    },
    capture() {
      recorder.captured++;
    },
    async finish() {
      onFinish();
      return { ...recorder.progress, ...finishResult };
    },
    async abort() {
      recorder.aborted = true;
    },
  };
  return recorder;
}

function setup(overrides: Partial<PerceptionAppDependencies> = {}) {
  const provider = new FakeProvider();
  const cameras: ManualSource[] = [];
  const bridges: FakeVmcBridge[] = [];
  const deps: PerceptionAppDependencies = {
    createProvider: () => provider,
    createCamera: () => {
      const camera = new ManualSource();
      cameras.push(camera);
      return camera;
    },
    pickDirectory: async () => new FakeDirectoryHandle("picked").asHandle(),
    openReplay: async () => ({ source: new ManualSource() as FrameSource, clipName: "clip", frameCount: 1 }),
    createRecorder: async () => fakeRecorder(),
    createVmcBridge: (url, onStatus) => {
      const bridge = new FakeVmcBridge(url, onStatus);
      bridges.push(bridge);
      return bridge;
    },
    clipStorageSupported: true,
    sessionTimer: new ManualSessionTimer(),
    ...overrides,
  };
  const app = new PerceptionApp(deps);
  return { app, provider, cameras, deps, bridges, timer: deps.sessionTimer as ManualSessionTimer };
}

async function startCamera(app: PerceptionApp, cameras: ManualSource[]) {
  await app.initialize();
  await app.startCamera();
  await flush();
  await cameras[0]!.push(makeFrame(0));
  expect(app.state.getState().source).toEqual({ status: "running", kind: "camera" });
  return cameras[0]!;
}

describe("PerceptionApp commands", () => {
  it("refuses a second source while one is active, without relying on the UI", async () => {
    const { app, cameras } = setup();
    await startCamera(app, cameras);
    await app.startCamera();
    await app.replayClip();
    expect(cameras).toHaveLength(1);
    expect(app.state.getState().lastError).toMatch(/already active/);
  });

  it("does not start a replay that was stopped while its folder picker was open", async () => {
    const picker = deferred<FileSystemDirectoryHandle>();
    const openReplay = vi.fn();
    const { app } = setup({ pickDirectory: () => picker.promise, openReplay });
    await app.initialize();
    const replay = app.replayClip();
    expect(app.state.getState().source).toEqual({ status: "selecting", kind: "replay" });
    await app.stopSource();
    expect(app.state.getState().source).toEqual({ status: "idle" });
    picker.resolve(new FakeDirectoryHandle("clip").asHandle());
    await replay;
    expect(openReplay).not.toHaveBeenCalled();
    expect(app.state.getState().source).toEqual({ status: "idle" });
  });

  it("creates no recorder when the camera stopped while the folder picker was open", async () => {
    const picker = deferred<FileSystemDirectoryHandle>();
    const createRecorder = vi.fn(async () => fakeRecorder());
    const { app, cameras } = setup({ pickDirectory: () => picker.promise, createRecorder });
    await startCamera(app, cameras);

    const recording = app.startRecording();
    expect(app.state.getState().recording).toEqual({ status: "preparing" });
    await app.stopSource();
    picker.resolve(new FakeDirectoryHandle("out").asHandle());
    await recording;
    await flush();

    expect(createRecorder).not.toHaveBeenCalled();
    expect(app.state.getState().recording).toEqual({ status: "idle" });
    expect(app.state.getState().lastError).toMatch(/camera stopped before recording began/);
  });

  it("discards a recorder whose camera stopped while it was being created", async () => {
    const creating = deferred<ClipRecorderLike>();
    const recorder = fakeRecorder();
    const { app, cameras } = setup({ createRecorder: () => creating.promise });
    await startCamera(app, cameras);

    const recording = app.startRecording();
    await flush();
    await app.stopSource();
    creating.resolve(recorder);
    await recording;

    expect(recorder.aborted).toBe(true);
    expect(app.state.getState().recording).toEqual({ status: "idle" });
    expect(app.state.getState().lastError).toMatch(/camera stopped before recording began/);
  });

  it("stops frames before finishing the recording", async () => {
    let cameraStoppedAtFinish: boolean | null = null;
    const { app, cameras } = setup({ createRecorder: async () => recorder });
    const recorder = fakeRecorder(() => {
      cameraStoppedAtFinish = cameras[0]!.stopped;
    });
    const camera = await startCamera(app, cameras);
    await app.startRecording();
    await camera.push(makeFrame(1));
    expect(recorder.captured).toBe(1);

    await app.stopSource();
    await flush();
    expect(cameraStoppedAtFinish).toBe(true);
    expect(app.state.getState().recording).toMatchObject({ status: "saved", frameCount: 1 });
    expect(app.state.getState().source).toEqual({ status: "idle" });
  });

  it("stops recording on a write failure, keeps the camera running and reports the partial clip", async () => {
    const failure = { operation: "close-image", frameIndex: 1, name: "InvalidStateError", message: "changed on disk" } as const;
    const recorder = fakeRecorder(() => {}, { status: "partial", failure });
    recorder.capture = () => {
      recorder.captured++;
      if (recorder.captured > 1) throw new Error("close-image (frame 1) failed: InvalidStateError: changed on disk");
    };
    const { app, cameras } = setup({ createRecorder: async () => recorder });
    const camera = await startCamera(app, cameras);
    await app.startRecording();
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2));
    await flush();

    expect(app.state.getState().lastError).toMatch(/^Recording stopped: close-image \(frame 1\)/);
    expect(app.state.getState().recording).toEqual({
      status: "saved",
      clipName: "clip-test",
      frameCount: 2,
      framesSkipped: 0,
      partial: { failure: "close-image (frame 1): InvalidStateError: changed on disk" },
    });
    expect(app.state.getState().source).toEqual({ status: "running", kind: "camera" });
    await camera.push(makeFrame(3));
    expect(recorder.captured).toBe(2);
  });

  it("returns to idle and reports the error when the camera fails", async () => {
    const { app, cameras } = setup();
    const camera = await startCamera(app, cameras);
    camera.fail(new Error("device lost"));
    await flush();
    await flush();
    expect(app.state.getState().source).toEqual({ status: "idle" });
    expect(app.state.getState().lastError).toMatch(/Camera stopped: device lost/);
  });

  it("refuses to change the delegate while the model is loading or a source is active", async () => {
    const { app, provider, cameras } = setup();
    provider.openGate = new Promise(() => {}); // never finishes loading
    void app.initialize();
    await app.setDelegate("CPU");
    expect(app.state.getState().lastError).toMatch(/still loading/);

    const ready = setup();
    await startCamera(ready.app, ready.cameras);
    await ready.app.setDelegate("CPU");
    expect(ready.app.state.getState().lastError).toMatch(/Stop the current source/);
    expect(cameras).toHaveLength(0);
  });

  it("returns to idle when stopped while the replay is still opening", async () => {
    const opening = deferred<{ source: FrameSource; clipName: string; frameCount: number }>();
    const { app } = setup({ openReplay: () => opening.promise });
    await app.initialize();
    const replay = app.replayClip();
    await flush();
    expect(app.state.getState().source).toEqual({ status: "starting", kind: "replay" });
    await app.stopSource();
    const source = new ManualSource();
    opening.resolve({ source, clipName: "clip", frameCount: 1 });
    await replay;
    expect(app.state.getState().source).toEqual({ status: "idle" });
    expect(source.stopped).toBe(true);
    await app.startCamera(); // the app is usable again
    expect(app.state.getState().source).toEqual({ status: "starting", kind: "camera" });
  });

  it("returns to idle when a stopped replay then fails to open", async () => {
    const opening = deferred<{ source: FrameSource; clipName: string; frameCount: number }>();
    const { app } = setup({ openReplay: () => opening.promise });
    await app.initialize();
    const replay = app.replayClip();
    await flush();
    await app.stopSource();
    opening.reject(new Error("bad manifest"));
    await replay;
    expect(app.state.getState().source).toEqual({ status: "idle" });
    expect(app.state.getState().lastError).toBeNull();
  });

  it("never lets a cancelled recording start clobber a newer one", async () => {
    const pickers = [deferred<FileSystemDirectoryHandle>(), deferred<FileSystemDirectoryHandle>()];
    let pick = 0;
    const createRecorder = vi.fn(async () => fakeRecorder());
    const { app, cameras } = setup({ pickDirectory: () => pickers[pick++]!.promise, createRecorder });
    await startCamera(app, cameras);

    const first = app.startRecording(); // operation 1 waits in its picker
    await app.stopRecording(); // cancels operation 1
    expect(app.state.getState().recording).toEqual({ status: "idle" });
    const second = app.startRecording(); // operation 2 waits in its picker
    expect(app.state.getState().recording).toEqual({ status: "preparing" });

    pickers[0]!.resolve(new FakeDirectoryHandle("one").asHandle());
    await first;
    expect(app.state.getState().recording).toEqual({ status: "preparing" }); // still operation 2's
    expect(app.state.getState().lastError).toBeNull();

    pickers[1]!.resolve(new FakeDirectoryHandle("two").asHandle());
    await second;
    expect(createRecorder).toHaveBeenCalledTimes(1);
    expect(app.state.getState().recording).toEqual({ status: "recording", clipName: "clip-test" });
  });
});

describe("PerceptionApp VMC finger output", () => {
  const withHands = (provider: FakeProvider, sides: () => ("left" | "right")[]) => {
    provider.observationsFor = (frame) =>
      sides().map((side) => handObservation(side, POSES.fist, {}, { frameIndex: frame.index, timestampMs: frame.timestampMs }));
  };

  it("sends finger bones for observed hands once the bridge is connected, and nothing before", async () => {
    const { app, cameras, provider, bridges } = setup();
    withHands(provider, () => ["left", "right"]);
    const camera = await startCamera(app, cameras);

    app.enableVmcOutput();
    expect(app.state.getState().vmcOutput).toEqual({ status: "connecting", url: DEFAULT_VMC_BRIDGE_URL });
    await camera.push(makeFrame(1));
    expect(bridges[0]!.sent).toHaveLength(0);

    bridges[0]!.report({ status: "connected" });
    await camera.push(makeFrame(2));
    expect(bridges[0]!.sent).toHaveLength(1);
    const names = bridges[0]!.sent[0]!.bones.map((b) => b.name);
    expect(names).toHaveLength(30);
    expect(names.every((n) => /^(Left|Right)(Thumb|Index|Middle|Ring|Little)(Proximal|Intermediate|Distal)$/.test(n))).toBe(true);
    expect(app.handMotion.latest?.hands.left.output.status).toBe("solved");
  });

  it("holds a briefly lost hand, then stops sending it", async () => {
    const { app, cameras, provider, bridges } = setup();
    let sides: ("left" | "right")[] = ["left"];
    withHands(provider, () => sides);
    const camera = await startCamera(app, cameras);
    app.enableVmcOutput();
    bridges[0]!.report({ status: "connected" });

    sides = [];
    await camera.push(makeFrame(3)); // 99 ms: held
    expect(app.handMotion.latest?.hands.left.output).toMatchObject({ status: "held", cause: "missing" });
    expect(bridges[0]!.sent).toHaveLength(1);
    await camera.push(makeFrame(30)); // 990 ms: released
    expect(app.handMotion.latest?.hands.left.output).toMatchObject({ status: "released" });
    expect(bridges[0]!.sent).toHaveLength(1);
  });

  it("stops sending when disabled and ignores the old connection's late status", async () => {
    const { app, cameras, provider, bridges } = setup();
    withHands(provider, () => ["left"]);
    const camera = await startCamera(app, cameras);
    app.enableVmcOutput();
    bridges[0]!.report({ status: "connected" });
    app.disableVmcOutput();
    expect(bridges[0]!.disconnects).toBe(1);
    bridges[0]!.report({ status: "connected" });
    expect(app.state.getState().vmcOutput).toEqual({ status: "off" });
    await camera.push(makeFrame(1));
    expect(bridges[0]!.sent).toHaveLength(0);
  });

  it("reports a failed connection and allows a retry", async () => {
    const { app, bridges } = setup();
    app.enableVmcOutput("ws://127.0.0.1:1");
    app.enableVmcOutput("ws://127.0.0.1:1"); // ignored while connecting
    expect(bridges).toHaveLength(1);
    bridges[0]!.report({ status: "closed", error: "Could not reach the VMC bridge." });
    expect(app.state.getState().vmcOutput).toEqual({ status: "error", url: "ws://127.0.0.1:1", error: "Could not reach the VMC bridge." });
    app.enableVmcOutput();
    expect(bridges).toHaveLength(2);
  });

  it("clears hand state when the source stops, so nothing looks current without frames", async () => {
    const { app, cameras, provider, bridges } = setup();
    withHands(provider, () => ["left"]);
    const camera = await startCamera(app, cameras);
    app.enableVmcOutput();
    bridges[0]!.report({ status: "connected" });
    await camera.push(makeFrame(1));
    expect(app.vmcOutputActivity).toEqual({ sent: 1, dropped: 0 });
    expect(app.handMotion.latest?.hands.left.output.status).toBe("solved");

    await app.stopSource();
    camera.stop();
    await flush();
    expect(app.state.getState().source).toEqual({ status: "idle" });
    expect(app.handMotion.latest).toBeNull();
    expect(app.state.getState().vmcOutput.status).toBe("connected");
    app.disableVmcOutput();
    expect(app.vmcOutputActivity).toBeNull();
  });

  it("does not carry a held hand from one source into the next", async () => {
    const { app, cameras, provider } = setup();
    let sides: ("left" | "right")[] = ["left"];
    withHands(provider, () => sides);
    const camera = await startCamera(app, cameras);
    await camera.push(makeFrame(1));
    await app.stopSource();
    camera.stop();
    await flush();

    sides = [];
    await app.startCamera();
    await flush();
    await cameras[1]!.push(makeFrame(2)); // within holdMs of the old solve's timestamp
    expect(app.handMotion.latest?.hands.left.output).toMatchObject({ status: "released" });
  });
});

describe("PerceptionApp run options and benchmark sessions", () => {
  /** A frame arriving at `arrivalMs` on the session's timeline. */
  const at = (index: number, arrivalMs: number) =>
    makeFrame(index, { timestampMs: arrivalMs, timing: { basis: "callback-arrival", arrivalMs } });

  it("creates providers with the chosen delegate and face blendshapes, only while no source is active", async () => {
    const created: unknown[] = [];
    const { app, cameras } = setup({
      createProvider: (options) => {
        created.push(options);
        return new FakeProvider();
      },
    });
    await app.initialize();
    await app.setFaceBlendshapes(false);
    await app.setDelegate("CPU");
    expect(created).toEqual([
      { delegate: "GPU", faceBlendshapes: true },
      { delegate: "GPU", faceBlendshapes: false },
      { delegate: "CPU", faceBlendshapes: false },
    ]);
    expect(app.state.getState()).toMatchObject({ delegate: "CPU", faceBlendshapes: false });

    await app.startCamera();
    await flush();
    await cameras[0]!.push(makeFrame(0));
    await app.setFaceBlendshapes(true);
    expect(app.state.getState().lastError).toMatch(/Stop the current source before changing face blendshapes/);
    expect(created).toHaveLength(3);
  });

  const context = (label: string) => ({ createdAt: "now", userAgent: "test", annotation: { label, note: "" } });

  it("measures a live session, stops the camera at its end and reports the recording's finish outside the window", async () => {
    const recorder = fakeRecorder();
    const { app, cameras } = setup({ createRecorder: async () => recorder });
    const camera = await startCamera(app, cameras);
    await app.startRecording();
    await flush();

    app.startBenchmark("live");
    expect(app.state.getState().benchmark).toEqual({ status: "active", plan: "live" });
    await camera.push(at(1, 10_000)); // starts the session: warm-up until 15 000
    await camera.push(at(2, 14_000));
    await camera.push(at(3, 20_000));
    await camera.push(at(4, 40_000));
    expect(app.benchmark?.phase).toBe("measuring");
    await camera.push(at(5, 70_000)); // past the 60 s session: excluded, ends it
    await flush();
    await flush();

    expect(camera.stopped).toBe(true);
    expect(app.state.getState().benchmark).toEqual({ status: "complete", plan: "live", endedBy: "duration", awaitingFinalization: false });
    expect(app.state.getState().recording.status).toBe("saved");

    const report = app.benchmarkReport(context("B"))!;
    expect(report.status).toBe("final");
    expect(report.window).toMatchObject({ outcome: "completed", endedBy: "duration", warmUpFrames: 2, measuredDurationMs: 55_000 });
    expect(report.frames).toMatchObject({ delivered: 2, processed: 2, missed: 0 });
    expect(report.run).toMatchObject({
      source: "camera",
      delegate: "GPU",
      faceBlendshapes: true,
      recording: true,
      viewer: { privacyMode: "landmarks-only", faceMesh: false },
    });
    expect(report.configurationChanges).toEqual([]);
    expect(report.run.responsibilities).toEqual(["motion-output", "source-start", "recorder-submission"]);
    expect(Object.keys(report.timings.responsibilitiesMs)).toEqual(["motion-output", "source-start", "recorder-submission"]);
    expect(report.recorder).toEqual({
      coverage: "whole-window",
      clipName: "clip-test",
      submitted: 2,
      accepted: 2,
      skipped: 0,
      reconciled: true,
      recorderPendingAfterWindow: 0,
    });
    expect(report.recordingFinalizations).toEqual([
      expect.objectContaining({
        state: "finished",
        clipName: "clip-test",
        status: "complete",
        framesCommitted: 5,
        framesSkipped: 0,
        framesAbandoned: 0,
      }),
    ]);
  });

  it("ends a live session at its deadline when the camera stops delivering, and stops the camera", async () => {
    const { app, cameras, timer } = setup();
    const camera = await startCamera(app, cameras);
    app.startBenchmark("live");
    timer.advance(1000);
    await camera.push(at(1, 1000));
    timer.advance(7000);
    await camera.push(at(2, 7000));
    // No more frames.
    timer.advance(60_999);
    expect(app.state.getState().benchmark.status).toBe("active");
    timer.advance(61_000);
    await flush();
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "duration", awaitingFinalization: false });
    expect(camera.stopped).toBe(true);
    const report = app.benchmarkReport(context("A"))!;
    expect(report.window).toMatchObject({ outcome: "completed", measuredDurationMs: 55_000 });
    expect(report.frames.delivered).toBe(1);
  });

  it("marks the report preliminary while the window's clip finishes, and records a failed finish apart from a pending one", async () => {
    const finishing = deferred();
    const recorder = fakeRecorder();
    const finish = recorder.finish.bind(recorder);
    recorder.finish = async () => {
      await finishing.promise;
      return finish();
    };
    const { app, cameras } = setup({ createRecorder: async () => recorder });
    const camera = await startCamera(app, cameras);
    await app.startRecording();
    await flush();
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    await camera.push(at(2, 7000));
    await camera.push(at(3, 70_000));
    await flush();

    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", awaitingFinalization: true });
    const preliminary = app.benchmarkReport(context("B"))!;
    expect(preliminary.status).toBe("preliminary");
    expect(preliminary.recordingFinalizations).toEqual([{ state: "pending", clipName: "clip-test" }]);

    finishing.reject(new Error("disk full"));
    await flush();
    await flush();
    expect(app.state.getState().benchmark).toMatchObject({ awaitingFinalization: false });
    const report = app.benchmarkReport(context("B"))!;
    expect(report.status).toBe("final");
    expect(report.recordingFinalizations).toEqual([expect.objectContaining({ state: "failed", clipName: "clip-test", error: "disk full" })]);
  });

  it("keeps a recording's result that arrives before the session completes", async () => {
    const { app, cameras } = setup();
    const camera = await startCamera(app, cameras);
    await app.startRecording();
    await flush();
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    await camera.push(at(2, 7000));
    await app.stopRecording(); // finished mid-window
    expect(app.state.getState().recording.status).toBe("saved");
    await camera.push(at(3, 8000));
    await camera.push(at(4, 70_000));
    await flush();
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "duration", awaitingFinalization: false });
    const report = app.benchmarkReport(context("B"))!;
    expect(report.status).toBe("final");
    expect(report.recorder).toEqual({ coverage: "partial" });
    expect(report.recordingFinalizations).toEqual([expect.objectContaining({ state: "finished", clipName: "clip-test" })]);
  });

  it("ends a session when its source ends, without claiming the planned duration", async () => {
    const { app, cameras } = setup();
    const camera = await startCamera(app, cameras);
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    await camera.push(at(2, 7000));
    await app.stopSource();
    await flush();
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "source-ended" });
    const report = app.benchmarkReport(context("A"))!;
    expect(report.window.outcome).toBe("ended-early");
    expect(report.frames.delivered).toBe(1);
    expect(report.recorder).toEqual({ coverage: "not-recording" });
    expect(report.recordingFinalizations).toEqual([]);
  });

  it("records a source failure apart from a normal end", async () => {
    const { app, cameras } = setup();
    const camera = await startCamera(app, cameras);
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    camera.fail(new Error("device lost"));
    await flush();
    await flush();
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "source-failed" });
    expect(app.benchmarkReport(context("A"))!.window.outcome).toBe("source-failed");
  });

  it("refuses to measure a source that doesn't match the plan", async () => {
    const { app, cameras } = setup();
    await app.initialize();
    app.startBenchmark("replay"); // armed for a replay
    await app.startCamera(); // but the camera starts
    await flush();
    await cameras[0]!.push(at(0, 1000));
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "source-mismatch" });
    const report = app.benchmarkReport(context("D"))!;
    expect(report.window.outcome).toBe("source-mismatch");
    expect(report.frames.delivered).toBe(0);
  });

  it("records viewer and other run-setting changes during the session as comparison limitations", async () => {
    const { app, cameras } = setup();
    app.setViewerOptions({ privacyMode: "face-cover" }); // before the session: part of its configuration
    const camera = await startCamera(app, cameras);
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    expect(app.benchmarkReport(context("A"))!.run.viewer).toEqual({ privacyMode: "face-cover", faceMesh: false });
    app.setViewerOptions({ privacyMode: "off" });
    await camera.push(at(2, 7000));
    app.setViewerOptions({ overlays: { faceMesh: true } });
    app.cancelBenchmark();
    app.setViewerOptions({ privacyMode: "landmarks-only" }); // after the session: not recorded
    const report = app.benchmarkReport(context("A"))!;
    expect(report.configurationChanges).toEqual([
      { setting: "viewerPrivacyMode", phase: "warm-up" },
      { setting: "viewerFaceMesh", phase: "measuring" },
    ]);
    expect(report.run.viewer).toEqual({ privacyMode: "face-cover", faceMesh: false });
  });

  it("defaults to the camera image hidden with the face mesh off, and keeps the two choices independent", () => {
    const { app } = setup();
    expect(app.state.getState().viewer).toEqual({ privacyMode: "landmarks-only", overlays: { faceMesh: false } });
    app.setViewerOptions({ overlays: { faceMesh: true } });
    expect(app.state.getState().viewer).toEqual({ privacyMode: "landmarks-only", overlays: { faceMesh: true } });
    for (const privacyMode of ["face-cover", "off", "landmarks-only"] as const) {
      app.setViewerOptions({ privacyMode });
      expect(app.state.getState().viewer).toEqual({ privacyMode, overlays: { faceMesh: true } });
    }
    app.setViewerOptions({ overlays: { faceMesh: false } });
    expect(app.state.getState().viewer).toEqual({ privacyMode: "landmarks-only", overlays: { faceMesh: false } });
  });

  it("cancels a session without stopping the source", async () => {
    const { app, cameras } = setup();
    const camera = await startCamera(app, cameras);
    app.startBenchmark("live");
    await camera.push(at(1, 1000));
    app.cancelBenchmark();
    expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "cancelled" });
    expect(camera.stopped).toBe(false);
    await camera.push(at(2, 9000)); // no longer counted
    const report = app.benchmarkReport(context(""))!;
    expect(report.frames.delivered).toBe(0);
    expect(report.window.outcome).toBe("cancelled");
  });

  describe("replay sessions", () => {
    async function replaySession(frameCount: number) {
      const source = new ManualReplaySource(frameCount);
      const { app } = setup({ openReplay: async () => ({ source, clipName: "clip", frameCount }) });
      await app.initialize();
      app.startBenchmark("replay");
      await app.replayClip();
      await flush();
      return { app, source };
    }

    it("completes when the replay delivers its whole clip", async () => {
      const { app, source } = await replaySession(40);
      for (let i = 0; i < 40; i++) await source.push(at(i, i * 64));
      source.stop(); // the replay ran out
      await flush();
      await flush();
      const report = app.benchmarkReport(context("D"))!;
      expect(report.window).toMatchObject({ outcome: "completed", sourceFramesSeen: 40, expectedSourceFrames: 40, warmUpFrames: 30 });
      expect(report.frames.delivered).toBe(10);
    });

    it("reports a replay stopped by the user before its end as ended early", async () => {
      const { app, source } = await replaySession(40);
      for (let i = 0; i < 35; i++) await source.push(at(i, i * 64));
      await app.stopSource();
      await flush();
      expect(app.state.getState().benchmark).toMatchObject({ status: "complete", endedBy: "source-ended" });
      expect(app.benchmarkReport(context("D"))!.window).toMatchObject({ outcome: "ended-early", sourceFramesSeen: 35, expectedSourceFrames: 40 });
    });

    it("reports a clip with no frame after warm-up as an insufficient measurement", async () => {
      const { app, source } = await replaySession(20);
      for (let i = 0; i < 20; i++) await source.push(at(i, i * 64));
      source.stop();
      await flush();
      await flush();
      const report = app.benchmarkReport(context("D"))!;
      expect(report.window.outcome).toBe("insufficient-measurement");
      expect(report.frames.delivered).toBe(0);
    });

    it("reports a replay that fails as source-failed", async () => {
      const { app, source } = await replaySession(40);
      for (let i = 0; i < 35; i++) await source.push(at(i, i * 64));
      source.fail(new Error("read failed"));
      await flush();
      await flush();
      expect(app.benchmarkReport(context("D"))!.window.outcome).toBe("source-failed");
    });
  });

  it("starts a replay session only before the replay, so every case excludes the same first frames", async () => {
    const { app, cameras } = setup();
    await startCamera(app, cameras);
    app.startBenchmark("replay");
    expect(app.state.getState().lastError).toMatch(/before the replay/);
    expect(app.state.getState().benchmark).toEqual({ status: "idle" });
    app.startBenchmark("live");
    app.startBenchmark("live");
    expect(app.state.getState().lastError).toMatch(/already running/);
  });
});

describe("PerceptionApp motion-quality session", () => {
  const withLeftFist = (provider: FakeProvider) => {
    provider.observationsFor = (frame) => [handObservation("left", POSES.fist, {}, { frameIndex: frame.index, timestampMs: frame.timestampMs })];
  };
  const report = (app: PerceptionApp) => app.motionQualityReport({ createdAt: "t", annotation: { label: "", note: "" } });

  it("collects from the next processed frame until stopped, as its own pipeline responsibility", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    const camera = await startCamera(app, cameras);
    expect(report(app)).toBeNull();
    expect(app.pipeline.responsibilities).not.toContain("motion-quality");

    app.startMotionQuality();
    expect(app.state.getState().motionQuality).toEqual({ status: "active" });
    expect(app.pipeline.responsibilities).toEqual(expect.arrayContaining(["motion-output", "motion-quality"]));
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2, { missedSincePrevious: 3 }));
    expect(report(app)).toMatchObject({ status: "in-progress", frames: { processed: 2, sourceMissed: 3, recorderSkipped: 0 } });

    app.stopMotionQuality();
    expect(app.pipeline.responsibilities).not.toContain("motion-quality");
    await camera.push(makeFrame(3));
    expect(app.state.getState().motionQuality).toEqual({ status: "complete", endedBy: "stopped" });
    expect(report(app)).toMatchObject({
      status: "complete",
      endedBy: "stopped",
      frames: { processed: 2, timestampBases: { "source-capture": 2 } },
      hands: { left: { tracking: { evaluations: { solved: 2 } } } },
    });
    await app.stopSource();
  });

  it("keeps the provenance captured during the session after the configuration changes", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    // The provider's original description, recorded once in the report: no field copied out of it, none duplicated.
    const provenance = SYNTHETIC_RECORDING_PROVIDER.provenance!;
    provider.ref = { id: "fake", model: "fake model", provenance };
    const camera = await startCamera(app, cameras);
    app.startMotionQuality();
    await camera.push(makeFrame(1));
    app.stopMotionQuality();
    await app.stopSource();
    await flush();
    await app.setDelegate("CPU");
    provider.ref = { id: "fake", model: "fake model" };
    expect(app.state.getState().delegate).toBe("CPU");
    expect(report(app)!.provenance).toEqual({
      source: { kind: "camera", conditions: null },
      inference: { provider: { id: "fake", model: "fake model" }, provenance },
    });
    // In-app analysis says so, with the hold it used; it records no revision it doesn't know.
    expect(report(app)!.analysis).toEqual({ mode: "in-app", revision: null, handHold: { holdMs: 400 } });
    expect(report(app)!.version).toBe(2);
  });

  it("ends when its source ends, so it never spans two sources", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    const first = await startCamera(app, cameras);
    app.startMotionQuality();
    await first.push(makeFrame(1));
    await app.stopSource();
    await flush();
    expect(app.state.getState().motionQuality).toEqual({ status: "complete", endedBy: "source-ended" });

    await app.startCamera();
    await flush();
    await cameras[1]!.push(makeFrame(0));
    expect(app.motionQuality!.frames).toHaveLength(1);
  });

  it("says when its source failed", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    const camera = await startCamera(app, cameras);
    app.startMotionQuality();
    await camera.push(makeFrame(1));
    camera.fail(new Error("camera unplugged"));
    await flush();
    await flush();
    expect(app.state.getState().motionQuality).toEqual({ status: "complete", endedBy: "source-failed" });
  });

  it("stays armed across a source that delivered no frame", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    await app.initialize();
    app.startMotionQuality();
    await app.startCamera();
    await flush();
    await app.stopSource();
    await flush();
    expect(app.state.getState().motionQuality).toEqual({ status: "active" });
    expect(report(app)).toMatchObject({ status: "in-progress", provenance: null, frames: { processed: 0 } });

    await app.startCamera();
    await flush();
    await cameras[1]!.push(makeFrame(0));
    expect(report(app)!.frames.processed).toBe(1);
  });

  it("ends at its collection limit and keeps nothing past it", async () => {
    const { app, cameras, provider } = setup();
    withLeftFist(provider);
    const camera = await startCamera(app, cameras);
    app.startMotionQuality({ maxFrames: 2 });
    for (const index of [1, 2, 3]) await camera.push(makeFrame(index));
    expect(app.state.getState().motionQuality).toEqual({ status: "complete", endedBy: "frame-limit" });
    expect(report(app)).toMatchObject({ frames: { processed: 2 }, limit: { maxFrames: 2, reached: true } });
    expect(app.pipeline.responsibilities).not.toContain("motion-quality");
  });

  it("refuses an invalid collection limit as a command error, without starting", () => {
    const { app } = setup();
    app.startMotionQuality({ maxFrames: Number.POSITIVE_INFINITY });
    expect(app.state.getState().lastError).toMatch(/not started: maxFrames must be a whole number/);
    expect(app.state.getState().motionQuality).toEqual({ status: "idle" });
    expect(app.pipeline.responsibilities).not.toContain("motion-quality");
  });

  it("refuses a second session while one runs", async () => {
    const { app } = setup();
    app.startMotionQuality();
    app.startMotionQuality();
    expect(app.state.getState().lastError).toMatch(/already running/);
  });

  it("gives the same measurements as offline analysis of the same observations: one path, no second interpretation", async () => {
    const script = SYNTHETIC_MOTION_SCRIPT;
    const { app, cameras, provider } = setup();
    // Frame 0 starts the camera with no hand, so the hand stage starts empty, as offline.
    provider.observationsFor = (frame) =>
      frame.index === 0 ? [] : normalizeHolisticOutput(syntheticHolisticOutput(script[frame.index - 1]!), provider.ref, frame.index, frame.timestampMs);
    const camera = await startCamera(app, cameras);
    app.startMotionQuality();
    for (const [i, frame] of script.entries()) {
      await camera.push(makeFrame(i + 1, { timestampMs: frame.timestampMs, missedSincePrevious: frame.sourceMissedBefore ?? 0 }));
    }
    app.stopMotionQuality();
    const inApp = report(app)!;

    const clip = syntheticClip(script);
    const prepared = prepareRecordedClip("clip", clip.manifestText);
    if (!prepared.ok) throw new Error(prepared.error);
    const offline = analyzeRecordedClip(prepared.clip, clip.observationsText, { createdAt: "t", revision: null, sha256: () => "" });
    if (!offline.ok) throw new Error(offline.error);
    expect(offline.report.hands).toEqual(inApp.hands);
    expect(offline.report.settings).toEqual(inApp.settings);
    expect(offline.report.analysis.handHold).toEqual(inApp.analysis.handHold);
    const { timestampBases: _offlineBases, ...offlineFrames } = offline.report.frames;
    const { timestampBases: _inAppBases, ...inAppFrames } = inApp.frames;
    expect(offlineFrames).toEqual(inAppFrames);
    // Only how the frames were timed and analysed differs.
    expect([inApp.frames.timestampBases, offline.report.frames.timestampBases]).toEqual([{ "source-capture": 40 }, { recorded: 40 }]);
    expect([inApp.analysis.mode, offline.report.analysis.mode]).toEqual(["in-app", "offline"]);
    expect(inApp.hands.left.tracking.reacquisitions).toBeGreaterThan(0);
  });

  it("matches offline analysis only from the same initial hand state: a session can start with a hold already present", async () => {
    // The hand is seen just before the session starts, then lost. The live
    // stage carries that hold into the session; offline analysis of the
    // session's frames starts fresh. Equivalence holds only when the session
    // also starts without hold state (the test above).
    const session: SyntheticClipFrame[] = [{ timestampMs: 66 }, { timestampMs: 132 }, { timestampMs: 198, left: POSES.flat }];
    const { app, cameras, provider } = setup();
    const before: SyntheticClipFrame = { timestampMs: 0, left: POSES.fist };
    provider.observationsFor = (frame) => {
      const scripted = frame.index === 0 ? before : session[frame.index - 1]!;
      return normalizeHolisticOutput(syntheticHolisticOutput(scripted), provider.ref, frame.index, frame.timestampMs);
    };
    // startCamera delivers frame 0: the hand is seen before the session starts.
    const camera = await startCamera(app, cameras);
    app.startMotionQuality();
    for (const [i, frame] of session.entries()) await camera.push(makeFrame(i + 1, { timestampMs: frame.timestampMs }));
    app.stopMotionQuality();
    const inApp = report(app)!;

    const prepared = prepareRecordedClip("clip", syntheticClip(session).manifestText);
    if (!prepared.ok) throw new Error(prepared.error);
    const offline = analyzeRecordedClip(prepared.clip, syntheticClip(session).observationsText, { createdAt: "t", revision: null, sha256: () => "" });
    if (!offline.ok) throw new Error(offline.error);
    expect(inApp.hands.left.tracking.outputs).toMatchObject({ held: 2 });
    expect(offline.report.hands.left.tracking.outputs.held ?? 0).toBe(0);
    expect(offline.report.hands).not.toEqual(inApp.hands);
  });

  it("does not change motion output values (timing is measured separately, by the benchmark's per-responsibility times)", async () => {
    const run = async (measure: boolean) => {
      const { app, cameras, provider, bridges } = setup();
      withLeftFist(provider);
      const camera = await startCamera(app, cameras);
      app.enableVmcOutput();
      bridges[0]!.report({ status: "connected" });
      if (measure) app.startMotionQuality();
      for (const index of [1, 2, 3]) await camera.push(makeFrame(index));
      provider.observationsFor = () => [];
      await camera.push(makeFrame(4)); // held
      return { sent: bridges[0]!.sent, latest: app.handMotion.latest };
    };
    const plain = await run(false);
    const measured = await run(true);
    expect(measured.sent).toEqual(plain.sent);
    expect(measured.latest).toEqual(plain.latest);
  });
});

describe("PerceptionApp live hand filter", () => {
  const shortlisted = (role: string) => HAND_FILTER_SHORTLIST.find((c) => c.role === role)!.parameters;
  const STRONGER = shortlisted("stronger");
  const MIDDLE = shortlisted("middle");
  /** A hand that keeps moving, so a filtered pose differs from the unfiltered one. */
  const withMovingHands = (provider: FakeProvider, sides: () => ("left" | "right")[]) => {
    provider.observationsFor = (frame) =>
      sides().map((side) =>
        handObservation(side, curledBy(0.5 + 0.4 * Math.sin(frame.index / 2)), {}, { frameIndex: frame.index, timestampMs: frame.timestampMs }),
      );
  };
  const connected = async (sides: () => ("left" | "right")[] = () => ["left"]) => {
    const { app, cameras, provider, bridges } = setup();
    withMovingHands(provider, sides);
    app.enableVmcOutput();
    bridges[0]!.report({ status: "connected" });
    const camera = await startCamera(app, cameras);
    return { app, camera, bridge: bridges[0]!, cameras };
  };
  const lastSent = (bridge: FakeVmcBridge) => bridge.sent.at(-1)!.bones;
  const unfilteredMessage = (app: PerceptionApp) => {
    const output = app.handMotion.latest!.hands.left.output;
    return handPoseMessage([output.status === "released" ? null : output.pose])!.bones;
  };
  /** A passed-through pose is the solver's rotation renormalized: equal up to rounding. */
  const expectPassedThrough = (sent: readonly { name: string; rotation: readonly number[] }[], unfiltered: typeof sent) => {
    expect(sent.map((b) => b.name)).toEqual(unfiltered.map((b) => b.name));
    sent.forEach((b, i) => b.rotation.forEach((c, j) => expect(c).toBeCloseTo(unfiltered[i]!.rotation[j]!, 12)));
  };
  const filteredMessage = (app: PerceptionApp) => {
    const filtered = app.handMotion.latest!.hands.left.filtered!;
    if (filtered.status === "released" || !filtered.pose) throw new Error("no filtered pose");
    return handPoseMessage([filtered.pose])!.bones;
  };

  it("is off on load and sends exactly the unfiltered output; turning it on and off again changes nothing", async () => {
    const plain = await connected();
    const toggled = await connected();
    expect(plain.app.state.getState().handFilter).toEqual({ status: "off" });
    toggled.app.setHandFilter(MIDDLE);
    toggled.app.setHandFilter(null);
    for (let i = 1; i <= 6; i++) {
      await plain.camera.push(makeFrame(i));
      await toggled.camera.push(makeFrame(i));
      expect(lastSent(plain.bridge)).toEqual(unfilteredMessage(plain.app));
      expect(plain.app.handMotion.latest!.hands.left.filtered).toBeNull();
    }
    expect(toggled.bridge.sent).toEqual(plain.bridge.sent);
    expect(plain.app.handOutputSelection).toMatchObject({ left: "unfiltered", right: "none" });
  });

  it("on: the first fresh pose passes through, then the filtered pose is sent, not the unfiltered one", async () => {
    const { app, camera, bridge } = await connected();
    app.setHandFilter(MIDDLE);
    expect(app.state.getState().handFilter).toEqual({ status: "on", parameterSetId: "one-euro-mc1-b0.05-dc1", parameters: MIDDLE });
    expect(app.handOutputSelection).toBeNull();
    await camera.push(makeFrame(1));
    expectPassedThrough(lastSent(bridge), unfilteredMessage(app));
    expect(app.handOutputSelection).toMatchObject({ left: "filtered", right: "none" });
    await camera.push(makeFrame(2));
    expect(lastSent(bridge)).toEqual(filteredMessage(app));
    expect(lastSent(bridge)).not.toEqual(unfilteredMessage(app));
  });

  it("holds the retained filtered pose, then sends nothing once the hand is released", async () => {
    let sides: ("left" | "right")[] = ["left"];
    const { app, camera, bridge } = await connected(() => sides);
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2));
    const filteredBones = lastSent(bridge);
    sides = [];
    await camera.push(makeFrame(3));
    expect(app.handMotion.latest!.hands.left.output.status).toBe("held");
    expect(app.handOutputSelection!.left).toBe("filtered");
    expect(lastSent(bridge)).toEqual(filteredBones);
    const sentBefore = bridge.sent.length;
    await camera.push(makeFrame(30));
    expect(app.handOutputSelection!.left).toBe("none");
    expect(bridge.sent).toHaveLength(sentBefore);
  });

  it("enabled during a hold: sends the held pose as an unfiltered fallback until the next fresh pose, which passes through", async () => {
    let sides: ("left" | "right")[] = ["left"];
    const { app, camera, bridge } = await connected(() => sides);
    sides = [];
    await camera.push(makeFrame(1));
    const heldUnfiltered = lastSent(bridge);
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(2));
    expect(app.handOutputSelection!.left).toBe("unfiltered-fallback");
    expect(lastSent(bridge)).toEqual(heldUnfiltered);
    sides = ["left"];
    await camera.push(makeFrame(3));
    expect(app.handOutputSelection!.left).toBe("filtered");
    expectPassedThrough(lastSent(bridge), unfilteredMessage(app));
  });

  it("treats identical parameters as no operation, and restarts the filter for different ones", async () => {
    const { app, camera, bridge } = await connected();
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    const state = app.state.getState();
    app.setHandFilter({ ...MIDDLE });
    expect(app.state.getState()).toBe(state);
    expect(app.handOutputSelection).not.toBeNull();
    await camera.push(makeFrame(2));
    expect(app.handMotion.latest!.hands.left.filtered).toMatchObject({ status: "solved", pose: { passedThrough: false } });

    app.setHandFilter(STRONGER);
    expect(app.state.getState().handFilter).toMatchObject({ status: "on", parameterSetId: "one-euro-mc0.5-b0.02-dc1" });
    await camera.push(makeFrame(3));
    expect(app.handMotion.latest!.hands.left.filtered).toMatchObject({ status: "solved", pose: { passedThrough: true } });
    expectPassedThrough(lastSent(bridge), unfilteredMessage(app));
  });

  it("off again: the next frame sends the hold output unfiltered", async () => {
    const { app, camera, bridge } = await connected();
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2));
    app.setHandFilter(null);
    expect(app.state.getState().handFilter).toEqual({ status: "off" });
    await camera.push(makeFrame(3));
    expect(app.handOutputSelection).toMatchObject({ left: "unfiltered", right: "none" });
    expect(lastSent(bridge)).toEqual(unfilteredMessage(app));
  });

  it("keeps the configuration across sources, resetting only the filter's temporal state", async () => {
    const { app, camera, cameras } = await connected();
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2));
    await app.stopSource();
    camera.stop();
    await flush();
    expect(app.handOutputSelection).toBeNull();
    expect(app.state.getState().handFilter).toMatchObject({ status: "on", parameterSetId: "one-euro-mc1-b0.05-dc1" });

    await app.startCamera();
    await flush();
    // A later, valid timestamp: only the reset explains the passthrough, not the timestamp rule.
    await cameras[1]!.push(makeFrame(3));
    expect(app.handMotion.latest!.hands.left.filtered).toMatchObject({ status: "solved", pose: { passedThrough: true } });
  });

  it("switched during a hold: the held pose as an unfiltered fallback, identical parameters change nothing, then a passthrough and normal filtering", async () => {
    let sides: ("left" | "right")[] = ["left"];
    const { app, camera, bridge } = await connected(() => sides);
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    await camera.push(makeFrame(2));
    expect(app.handOutputSelection).toMatchObject({ left: "filtered" });
    const middleFiltered = lastSent(bridge);

    sides = [];
    await camera.push(makeFrame(3)); // held, with Middle's history
    expect(app.handMotion.latest!.hands.left.output.status).toBe("held");
    expect(app.handOutputSelection).toMatchObject({ left: "filtered" });
    expect(lastSent(bridge)).toEqual(middleFiltered);

    app.setHandFilter(STRONGER);
    await camera.push(makeFrame(4)); // still held: Stronger has no history, so the hold policy's held pose is sent
    expect(app.handMotion.latest!.hands.left.output.status).toBe("held");
    expect(app.handOutputSelection).toMatchObject({ left: "unfiltered-fallback" });
    expect(lastSent(bridge)).toEqual(unfilteredMessage(app));
    expect(lastSent(bridge)).not.toEqual(middleFiltered); // the accepted step back to the unfiltered held pose

    const state = app.state.getState();
    const epoch = app.handOutputSelectionEpoch;
    app.setHandFilter({ ...STRONGER }); // identical: no operation
    expect(app.state.getState()).toBe(state);
    expect(app.handOutputSelectionEpoch).toBe(epoch);
    await camera.push(makeFrame(5));
    expect(app.handOutputSelection).toMatchObject({ left: "unfiltered-fallback" });

    sides = ["left"];
    await camera.push(makeFrame(6)); // reacquired: passes through
    expect(app.handOutputSelection).toMatchObject({ left: "filtered" });
    expect(app.handMotion.latest!.hands.left.filtered).toMatchObject({ status: "solved", pose: { passedThrough: true } });
    expectPassedThrough(lastSent(bridge), unfilteredMessage(app));

    app.setHandFilter({ ...STRONGER }); // identical again, now with history: no restart
    await camera.push(makeFrame(7)); // normal filtering
    expect(app.handMotion.latest!.hands.left.filtered).toMatchObject({ status: "solved", pose: { passedThrough: false } });
    expect(lastSent(bridge)).toEqual(filteredMessage(app));
    expect(lastSent(bridge)).not.toEqual(unfilteredMessage(app));
  });

  it("a selection sampled before a configuration change or a source reset is not current afterwards", async () => {
    const { app, camera, cameras } = await connected();
    app.setHandFilter(MIDDLE);
    await camera.push(makeFrame(1));
    const beforeSwitch = app.handOutputSelection;
    expect(currentSelection(beforeSwitch, app.handOutputSelectionEpoch)).toMatchObject({ left: "filtered" });

    app.setHandFilter(STRONGER);
    expect(currentSelection(beforeSwitch, app.handOutputSelectionEpoch)).toBeNull();
    await camera.push(makeFrame(2));
    const afterSwitch = app.handOutputSelection;
    expect(currentSelection(afterSwitch, app.handOutputSelectionEpoch)).toMatchObject({ left: "filtered" });

    await app.stopSource();
    camera.stop();
    await flush();
    expect(currentSelection(afterSwitch, app.handOutputSelectionEpoch)).toBeNull();

    await app.startCamera();
    await flush();
    await cameras[1]!.push(makeFrame(3));
    expect(currentSelection(afterSwitch, app.handOutputSelectionEpoch)).toBeNull(); // the old source's sample stays stale
    expect(currentSelection(app.handOutputSelection, app.handOutputSelectionEpoch)).toMatchObject({ left: "filtered" });
  });

  it("refuses invalid parameters without changing the configuration", async () => {
    const { app } = setup();
    app.setHandFilter(MIDDLE);
    app.setHandFilter({ minCutoffHz: 0, beta: 0, derivativeCutoffHz: 1 });
    expect(app.state.getState().lastError).toMatch(/^Hand filter not changed: minCutoffHz/);
    expect(app.state.getState().handFilter).toMatchObject({ parameterSetId: "one-euro-mc1-b0.05-dc1" });
    expect(app.handMotion.filterParameters).toEqual(MIDDLE);
  });

  it("filters the output only: the viewers' snapshot keeps the unfiltered evaluation and hold output", async () => {
    const plain = await connected();
    const filtered = await connected();
    filtered.app.setHandFilter(STRONGER);
    for (let i = 1; i <= 4; i++) {
      await plain.camera.push(makeFrame(i));
      await filtered.camera.push(makeFrame(i));
      const a = plain.app.handMotion.latest!.hands.left;
      const b = filtered.app.handMotion.latest!.hands.left;
      expect(b.evaluation).toEqual(a.evaluation);
      expect(b.output).toEqual(a.output);
    }
  });
});
