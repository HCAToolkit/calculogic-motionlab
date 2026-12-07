import { describe, expect, it, vi } from "vitest";
import type { FrameSource } from "../capture/capturedFrame";
import { FakeDirectoryHandle } from "../testSupport/fakeFileSystem";
import { FakeProvider, ManualSource, deferred, flush, makeFrame } from "../testSupport/fakes";
import { PerceptionApp, type ClipRecorderLike, type PerceptionAppDependencies } from "./perceptionApp";

function fakeRecorder(onFinish: () => void = () => {}): ClipRecorderLike & { captured: number; aborted: boolean } {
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
      return recorder.progress;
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
    clipStorageSupported: true,
    ...overrides,
  };
  const app = new PerceptionApp(deps);
  return { app, provider, cameras, deps };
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
