import { describe, expect, it, vi } from "vitest";
import { flush } from "../testSupport/fakes";
import { browserTrackProcessorFactory, TrackFrameProbe, type ProbeTrackProcessor, type ProbeVideoFrame } from "./track-frame-probe.logic";

function fakeTrack() {
  return { stop: vi.fn() } as unknown as MediaStreamTrack & { stop: ReturnType<typeof vi.fn> };
}

/** A processor whose frames the test enqueues by hand. */
function fakeProcessor(counters?: { discardedFrames: number; totalFrames: number }) {
  let controller!: ReadableStreamDefaultController<ProbeVideoFrame>;
  const cancel = vi.fn();
  const readable = new ReadableStream<ProbeVideoFrame>({
    start: (c) => {
      controller = c;
    },
    cancel,
  });
  const processor: ProbeTrackProcessor = { readable, ...counters };
  const frame = (timestamp: number | null) => {
    const f = { timestamp, close: vi.fn() };
    controller.enqueue(f);
    return f;
  };
  return { processor, frame, cancel, fail: (e: unknown) => controller.error(e), end: () => controller.close() };
}

describe("TrackFrameProbe", () => {
  it("closes every frame and reports its arrival and source time in ms", async () => {
    const track = fakeTrack();
    const p = fakeProcessor();
    let clock = 100;
    const probe = new TrackFrameProbe(track, () => p.processor, () => clock);
    const arrivals: { arrivalMs: number; sourceMs: number | null }[] = [];
    const run = probe.run((a) => arrivals.push(a));
    const first = p.frame(33_000);
    await flush();
    clock = 133;
    const second = p.frame(null);
    await flush();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(arrivals).toEqual([
      { arrivalMs: 100, sourceMs: 33 },
      { arrivalMs: 133, sourceMs: null },
    ]);
    probe.stop();
    await run;
  });

  it("stop ends a pending read, cancels the stream and stops the track", async () => {
    const track = fakeTrack();
    const p = fakeProcessor();
    const probe = new TrackFrameProbe(track, () => p.processor, () => 0);
    const run = probe.run(() => undefined);
    await flush();
    probe.stop();
    await expect(run).resolves.toBeUndefined();
    expect(p.cancel).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("stop before run creates no processor and stops the track", async () => {
    const track = fakeTrack();
    const create = vi.fn();
    const probe = new TrackFrameProbe(track, create, () => 0);
    probe.stop();
    await probe.run(() => undefined);
    expect(create).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("rejects on a read error and still releases the track", async () => {
    const track = fakeTrack();
    const p = fakeProcessor();
    const probe = new TrackFrameProbe(track, () => p.processor, () => 0);
    const run = probe.run(() => undefined);
    p.fail(new Error("track failed"));
    await expect(run).rejects.toThrow("track failed");
    expect(track.stop).toHaveBeenCalled();
  });

  it("resolves when the track ends, and closes a frame even if the consumer throws", async () => {
    const track = fakeTrack();
    const p = fakeProcessor();
    const probe = new TrackFrameProbe(track, () => p.processor, () => 0);
    const ended = probe.run(() => undefined);
    p.end();
    await expect(ended).resolves.toBeUndefined();

    const q = fakeProcessor();
    const failing = new TrackFrameProbe(fakeTrack(), () => q.processor, () => 0);
    const run = failing.run(() => {
      throw new Error("consumer");
    });
    const frame = q.frame(0);
    await expect(run).rejects.toThrow("consumer");
    expect(frame.close).toHaveBeenCalled();
  });

  it("reports the processor's counters only where the browser has them", async () => {
    const withCounters = fakeProcessor({ discardedFrames: 2, totalFrames: 90 });
    const probe = new TrackFrameProbe(fakeTrack(), () => withCounters.processor, () => 0);
    expect(probe.counters()).toBeNull();
    const run = probe.run(() => undefined);
    await flush();
    expect(probe.counters()).toEqual({ discardedFrames: 2, totalFrames: 90 });
    probe.stop();
    await run;

    const without = fakeProcessor();
    const plain = new TrackFrameProbe(fakeTrack(), () => without.processor, () => 0);
    const plainRun = plain.run(() => undefined);
    await flush();
    expect(plain.counters()).toBeNull();
    plain.stop();
    await plainRun;
  });
});

describe("browserTrackProcessorFactory", () => {
  it("is null where the scope has no MediaStreamTrackProcessor", () => {
    expect(browserTrackProcessorFactory({})).toBeNull();
  });

  it("creates the scope's processor for a track, with no buffer size requested", () => {
    const constructed = vi.fn();
    class FakeProcessor {
      readable = new ReadableStream();
      constructor(init: unknown) {
        constructed(init);
      }
    }
    const create = browserTrackProcessorFactory({ MediaStreamTrackProcessor: FakeProcessor });
    const track = fakeTrack();
    expect(create?.(track)).toBeInstanceOf(FakeProcessor);
    expect(constructed).toHaveBeenCalledWith({ track });
  });
});
