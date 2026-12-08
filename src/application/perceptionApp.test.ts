import { describe, expect, it, vi } from "vitest";
import type { FrameSource } from "../capture/capturedFrame";
import { FakeDirectoryHandle } from "../testSupport/fakeFileSystem";
import { FakeProvider, FakeVmcBridge, ManualSource, deferred, flush, makeFrame } from "../testSupport/fakes";
import { POSES, handObservation } from "../testSupport/syntheticHand";
import type { RecorderResult } from "../recording/clipRecorder";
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
    ...overrides,
  };
  const app = new PerceptionApp(deps);
  return { app, provider, cameras, deps, bridges };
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
