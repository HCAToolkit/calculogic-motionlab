import { describe, expect, it, vi } from "vitest";
import { flush } from "../testSupport/fakes";
import { FrameStreamReader, type ProbeVideoFrame } from "./frame-stream-reader.logic";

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

describe("FrameStreamReader", () => {
  it("closes every frame and reports its arrival and source time in ms", async () => {
    const s = fakeStream();
    let clock = 10;
    const reader = new FrameStreamReader(s.readable, () => clock);
    const arrivals: unknown[] = [];
    const run = reader.run((a) => arrivals.push(a));
    const first = s.frame(66_000);
    await flush();
    clock = 43;
    const second = s.frame(null);
    await flush();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(arrivals).toEqual([
      { arrivalMs: 10, sourceMs: 66 },
      { arrivalMs: 43, sourceMs: null },
    ]);
    s.end();
    await expect(run).resolves.toBeUndefined();
  });

  it("stop cancels the stream and ends a pending read", async () => {
    const s = fakeStream();
    const reader = new FrameStreamReader(s.readable, () => 0);
    const run = reader.run(() => undefined);
    await flush();
    reader.stop();
    await expect(run).resolves.toBeUndefined();
    expect(s.cancel).toHaveBeenCalledTimes(1);
  });

  it("stopped before running, never locks the stream", async () => {
    const s = fakeStream();
    const reader = new FrameStreamReader(s.readable, () => 0);
    reader.stop();
    await reader.run(() => undefined);
    expect(s.readable.locked).toBe(false);
  });

  it("rejects when the stream fails", async () => {
    const s = fakeStream();
    const run = new FrameStreamReader(s.readable, () => 0).run(() => undefined);
    s.fail(new Error("boom"));
    await expect(run).rejects.toThrow("boom");
  });
});
