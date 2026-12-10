import { describe, expect, it, vi } from "vitest";
import { FakeProvider, ManualSource, makeFrame } from "../testSupport/fakes";
import { PerceptionPipeline } from "./perceptionPipeline";

describe("PerceptionPipeline", () => {
  it("delivers the image to listeners but retains only image-free snapshots", async () => {
    const pipeline = new PerceptionPipeline(new FakeProvider());
    const source = new ManualSource();
    const seen: unknown[] = [];
    pipeline.subscribe(({ frame }) => seen.push(frame.image));
    const run = pipeline.run(source);
    await Promise.resolve();
    await source.push(makeFrame(0, { missedSincePrevious: 3 }));

    expect(seen).toHaveLength(1);
    expect(pipeline.latest).not.toBeNull();
    expect("image" in pipeline.latest!.frame).toBe(false);
    expect(pipeline.stats).toMatchObject({ framesProcessed: 1, framesMissed: 3 });
    source.stop();
    await run;
  });

  it("reports listener errors without stopping perception", async () => {
    const onListenerError = vi.fn();
    const pipeline = new PerceptionPipeline(new FakeProvider(), onListenerError);
    pipeline.subscribe(() => {
      throw new Error("listener broke");
    });
    const second = vi.fn();
    pipeline.subscribe(second);
    const source = new ManualSource();
    const run = pipeline.run(source);
    await Promise.resolve();
    await source.push(makeFrame(0));
    expect(onListenerError).toHaveBeenCalledWith(expect.objectContaining({ message: "listener broke" }));
    expect(second).toHaveBeenCalled();
    source.stop();
    await run;
  });

  it("fails the delivery when the provider throws", async () => {
    const provider = new FakeProvider();
    provider.processError = new Error("model crashed");
    const pipeline = new PerceptionPipeline(provider);
    const source = new ManualSource();
    const run = pipeline.run(source);
    await Promise.resolve();
    await expect(source.push(makeFrame(0))).rejects.toThrow("model crashed");
    source.stop();
    await run;
    expect(pipeline.isRunning).toBe(false);
  });

  it("tells run observers when a run starts and ends, around its frames, even when the run fails", async () => {
    const provider = new FakeProvider();
    const pipeline = new PerceptionPipeline(provider);
    const events: string[] = [];
    pipeline.observeRuns({ runStarted: () => events.push("started"), runEnded: () => events.push("ended") });
    pipeline.subscribe(() => events.push("frame"));

    const source = new ManualSource();
    const run = pipeline.run(source);
    expect(events).toEqual(["started"]);
    await Promise.resolve();
    await source.push(makeFrame(0));
    source.stop();
    await run;
    expect(events).toEqual(["started", "frame", "ended"]);

    provider.processError = new Error("model crashed");
    const failing = new ManualSource();
    const second = pipeline.run(failing);
    await Promise.resolve();
    await expect(failing.push(makeFrame(0))).rejects.toThrow("model crashed");
    failing.stop();
    await second;
    expect(events.slice(3)).toEqual(["started", "ended"]);
  });

  it("refuses to swap providers or start a second run while running", async () => {
    const pipeline = new PerceptionPipeline(new FakeProvider());
    const source = new ManualSource();
    const run = pipeline.run(source);
    expect(() => pipeline.replaceProvider(new FakeProvider())).toThrow(/Stop the current source/);
    await expect(pipeline.run(new ManualSource())).rejects.toThrow(/already running/);
    source.stop();
    await run;
  });
});
