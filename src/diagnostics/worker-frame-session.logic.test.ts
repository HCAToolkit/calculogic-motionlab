import { describe, expect, it, vi } from "vitest";
import { flush, ManualSessionTimer } from "../testSupport/fakes";
import type { ProbeVideoFrame } from "./frame-stream-reader.logic";
import type { CreateTrackProcessor } from "./track-frame-probe.logic";
import type { WorkerToPage } from "./worker-delivery-protocol.contracts";
import { WorkerFrameSession } from "./worker-frame-session.logic";

/** A stream whose frames the test enqueues by hand. */
function fakeStream() {
  let controller!: ReadableStreamDefaultController<ProbeVideoFrame>;
  const cancel = vi.fn();
  const readable = new ReadableStream<ProbeVideoFrame>({ start: (c) => void (controller = c), cancel });
  const frame = (timestamp: number | null) => {
    const f = { timestamp, close: vi.fn() };
    controller.enqueue(f);
    return f;
  };
  return { readable, frame, cancel, end: () => controller.close(), fail: (e: unknown) => controller.error(e) };
}

const fakeTrack = () => ({ stop: vi.fn() }) as unknown as MediaStreamTrack & { stop: ReturnType<typeof vi.fn> };

function setup(options: { processorInWorker?: boolean; counters?: boolean } = {}) {
  const timer = new ManualSessionTimer();
  const posted: WorkerToPage[] = [];
  const stream = fakeStream();
  const counters = { discardedFrames: 2, totalFrames: 10 };
  const createTrackProcessor: CreateTrackProcessor = () => ({ readable: stream.readable, ...(options.counters ? counters : {}) });
  const session = new WorkerFrameSession({
    post: (m) => posted.push(m),
    timer,
    timeOriginMs: 1_700_000_000_000,
    createTrackProcessor: options.processorInWorker === false ? null : createTrackProcessor,
    videoFrameInWorker: true,
  });
  const of = <T extends WorkerToPage["type"]>(type: T) => posted.filter((m): m is Extract<WorkerToPage, { type: T }> => m.type === type);
  const finish = () => {
    session.receive({ type: "finish" });
    return of("record").at(-1)!.record;
  };
  return { timer, posted, stream, session, counters, of, finish };
}

describe("WorkerFrameSession", () => {
  it("announces what the worker has and its clock's origin", () => {
    const s = setup({ processorInWorker: false });
    s.session.announce();
    expect(s.posted).toEqual([{ type: "ready", processorInWorker: false, videoFrameInWorker: true, timeOriginMs: 1_700_000_000_000 }]);
  });

  it("O2a without a processor in the worker: unavailable, and the transferred track is stopped", () => {
    const s = setup({ processorInWorker: false });
    const track = fakeTrack();
    s.session.receive({ type: "start-o2a", track });
    expect(s.of("status")).toEqual([{ type: "status", status: "unavailable", reason: "no-processor-in-worker", atMs: 0 }]);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(s.timer.pending).toBe(0);
    expect(s.finish()).toMatchObject({ end: "unavailable", readStartedMs: null, arrivals: [] });
  });

  it("O2a reads the track: closes every frame, buffers arrivals, samples counters with each heartbeat, and stops the track on finish", async () => {
    const s = setup({ counters: true });
    const track = fakeTrack();
    s.session.receive({ type: "start-o2a", track });
    expect(s.of("status")).toEqual([{ type: "status", status: "reading", atMs: 0 }]);
    s.timer.advance(400);
    const frame = s.stream.frame(33_000);
    await flush();
    expect(frame.close).toHaveBeenCalledTimes(1);
    // Nothing is sent per frame.
    expect(s.posted.filter((m) => m.type !== "status")).toEqual([]);
    s.timer.advance(1000);
    expect(s.of("progress")).toEqual([{ type: "progress", frames: 1, heartbeats: 1 }]);
    s.timer.advance(2000);
    s.timer.advance(2100);
    const record = s.finish();
    expect(record).toMatchObject({
      readStartedMs: 0,
      readEndedMs: 2100,
      end: "finished",
      arrivals: [{ arrivalMs: 400, sourceMs: 33 }],
      heartbeats: [1000, 2000],
      counters: [
        { atMs: 1000, ...s.counters },
        { atMs: 2000, ...s.counters },
      ],
    });
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(s.stream.cancel).toHaveBeenCalledTimes(1);
    expect(s.timer.pending).toBe(0);
  });

  it("O2b reads the transferred stream, with no counters in the worker", async () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    s.stream.frame(null);
    await flush();
    s.timer.advance(1000);
    expect(s.finish()).toMatchObject({ arrivals: [{ arrivalMs: 0, sourceMs: null }], heartbeats: [1000], counters: [] });
    expect(s.stream.cancel).toHaveBeenCalledTimes(1);
  });

  it("the heartbeat is chained: a late beat leaves a gap and the next beat follows it by one interval", () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    s.timer.advance(60_000); // A throttled timer runs late, once.
    s.timer.advance(61_000);
    expect(s.finish().heartbeats).toEqual([60_000, 61_000]);
  });

  it("a stream that ends by itself is reported once and stops the heartbeat; finish still sends the record", async () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    s.timer.advance(1500);
    s.stream.end();
    await flush();
    expect(s.of("status").at(-1)).toEqual({ type: "status", status: "stream-ended", atMs: 1500 });
    expect(s.timer.pending).toBe(0);
    expect(s.finish()).toMatchObject({ end: "stream-ended", readEndedMs: 1500 });
  });

  it("a failed read is reported with its message", async () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    s.stream.fail(new Error("decoder lost"));
    await flush();
    expect(s.of("status").at(-1)).toEqual({ type: "status", status: "failed", error: "decoder lost", atMs: 0 });
    expect(s.finish()).toMatchObject({ end: "failed", error: "decoder lost" });
  });

  it("finish stops reading at once: a frame already queued is closed and not recorded, and no stream end is reported", async () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    await flush();
    s.finish();
    await flush();
    expect(s.of("status").map((m) => m.status)).toEqual(["reading"]);
    expect(s.of("record")).toHaveLength(1);
    s.session.receive({ type: "finish" });
    expect(s.of("record")).toHaveLength(1);
  });

  it("answers clock checks with its own time, also after finish", () => {
    const s = setup();
    s.timer.advance(250);
    s.session.receive({ type: "clock", id: 7 });
    s.finish();
    s.session.receive({ type: "clock", id: 8 });
    expect(s.of("clock")).toEqual([
      { type: "clock", id: 7, workerMs: 250 },
      { type: "clock", id: 8, workerMs: 250 },
    ]);
  });

  it("starts once: a second start, or a start after finish, is refused and its track or stream released", () => {
    const s = setup();
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    const second = fakeTrack();
    s.session.receive({ type: "start-o2a", track: second });
    expect(second.stop).toHaveBeenCalledTimes(1);
    s.finish();
    const other = fakeStream();
    s.session.receive({ type: "start-o2b", readable: other.readable });
    expect(other.cancel).toHaveBeenCalledTimes(1);
    expect(s.of("status").map((m) => m.status)).toEqual(["reading"]);
  });

  it("ignores messages that aren't the page's", () => {
    const s = setup();
    s.session.receive({ type: "nonsense" });
    s.session.receive(null);
    expect(s.posted).toEqual([]);
  });

  it("O2a: a processor that can't be constructed is a startup failure, not a read failure, and nothing was reported reading", async () => {
    const timer = new ManualSessionTimer();
    const posted: WorkerToPage[] = [];
    const session = new WorkerFrameSession({
      post: (m) => posted.push(m),
      timer,
      timeOriginMs: 0,
      createTrackProcessor: () => {
        throw new Error("bad track");
      },
      videoFrameInWorker: true,
    });
    const track = fakeTrack();
    session.receive({ type: "start-o2a", track });
    await flush();
    expect(posted).toEqual([{ type: "status", status: "unavailable", reason: "processor-construction-failed", error: "bad track", atMs: 0 }]);
    expect(track.stop).toHaveBeenCalled();
    expect(timer.pending).toBe(0);
  });

  it("O2b: a stream that can't be read is reader-start-failed", async () => {
    const s = setup();
    s.stream.readable.getReader(); // Locked elsewhere: getReader throws in the worker.
    s.session.receive({ type: "start-o2b", readable: s.stream.readable });
    await flush();
    expect(s.of("status")).toMatchObject([{ status: "unavailable", reason: "reader-start-failed" }]);
    expect(s.finish()).toMatchObject({ end: "unavailable", readStartedMs: null });
  });
});
