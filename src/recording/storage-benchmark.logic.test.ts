import { describe, expect, it } from "vitest";
import { FakeDirectoryHandle, type FakeFileHandle } from "../testSupport/fakeFileSystem";
import {
  chunkFileName,
  frameFileName,
  randomPayload,
  runStorageStrategy,
  strategyFolderName,
  type BenchmarkDirectory,
  type ChunkIndexEntry,
  type StorageStrategy,
} from "./storage-benchmark.logic";

const asBenchmark = (dir: FakeDirectoryHandle) => dir as unknown as BenchmarkDirectory;
const payload = (bytes: number) => (index: number) => new Blob([new Uint8Array(bytes).fill(index % 256)]);
const options = { frames: 7, payloadBytes: 10, removeAfter: false };

async function folderOf(root: FakeDirectoryHandle, strategy: StorageStrategy) {
  return root.getDirectoryHandle(strategyFolderName(strategy));
}

describe("runStorageStrategy, one file per frame", () => {
  const strategy: StorageStrategy = { kind: "per-file", extension: "jpg", concurrency: 1 };

  it("writes every frame to its own file and times each file", async () => {
    const root = new FakeDirectoryHandle("root");
    const run = await runStorageStrategy(asBenchmark(root), strategy, options, payload(10));
    const dir = await folderOf(root, strategy);
    expect([...dir.entries.keys()]).toEqual(Array.from({ length: 7 }, (_, i) => frameFileName(i, "jpg")));
    expect(((await dir.getFileHandle("000003.jpg")) as FakeFileHandle).contents.size).toBe(10);
    expect(run.files).toHaveLength(7);
    expect(run.appendMs).toEqual([]);
    expect(run.index).toBeNull();
  });

  it("keeps at most `concurrency` files open at once", async () => {
    let open = 0;
    let peak = 0;
    const files = new Set<string>();
    const dir: BenchmarkDirectory = {
      getDirectoryHandle: async () => dir,
      removeEntry: async () => {},
      getFileHandle: async (name) => ({
        createWritable: async () => {
          open++;
          peak = Math.max(peak, open);
          return {
            write: async () => {},
            close: async () => {
              await new Promise((resolve) => setTimeout(resolve, 1));
              files.add(name);
              open--;
            },
          };
        },
      }),
    };
    await runStorageStrategy(dir, { kind: "per-file", extension: "bin", concurrency: 3 }, { ...options, frames: 10 }, payload(1));
    expect(peak).toBe(3);
    expect(files.size).toBe(10);
  });

  it("measures each operation with the given clock", async () => {
    let now = 0;
    const clock = () => (now += 5);
    const run = await runStorageStrategy(asBenchmark(new FakeDirectoryHandle("root")), strategy, { ...options, frames: 1 }, payload(1), clock);
    expect(run.files[0]).toEqual({ openMs: 5, writeMs: 5, closeMs: 5 });
  });
});

describe("runStorageStrategy, chunked", () => {
  const strategy: StorageStrategy = { kind: "chunked", framesPerChunk: 3 };

  it("appends frames to chunks and indexes each frame's offset and length", async () => {
    const root = new FakeDirectoryHandle("root");
    const run = await runStorageStrategy(asBenchmark(root), strategy, options, payload(10));
    const dir = await folderOf(root, strategy);
    expect([...dir.entries.keys()].sort()).toEqual([chunkFileName(0), chunkFileName(1), chunkFileName(2), "index.json"]);
    expect(((await dir.getFileHandle(chunkFileName(2))) as FakeFileHandle).contents.size).toBe(10);

    const index = JSON.parse(await root.readText(`${strategyFolderName(strategy)}/index.json`)) as ChunkIndexEntry[];
    expect(index.map((e) => [e.frameIndex, e.chunk, e.offset, e.length])).toEqual([
      [0, chunkFileName(0), 0, 10],
      [1, chunkFileName(0), 10, 10],
      [2, chunkFileName(0), 20, 10],
      [3, chunkFileName(1), 0, 10],
      [4, chunkFileName(1), 10, 10],
      [5, chunkFileName(1), 20, 10],
      [6, chunkFileName(2), 0, 10],
    ]);
    expect(run.files).toHaveLength(3);
    expect(run.appendMs).toHaveLength(7);
    expect(run.index).not.toBeNull();
  });

  it("stores each frame's bytes where the index says", async () => {
    const root = new FakeDirectoryHandle("root");
    await runStorageStrategy(asBenchmark(root), strategy, options, payload(4));
    const dir = await folderOf(root, strategy);
    const chunk = new Uint8Array(await ((await dir.getFileHandle(chunkFileName(1))) as FakeFileHandle).contents.arrayBuffer());
    expect([...chunk.subarray(4, 8)]).toEqual([4, 4, 4, 4]);
  });
});

describe("runStorageStrategy, folders and validation", () => {
  const strategy: StorageStrategy = { kind: "per-file", extension: "bin", concurrency: 2 };

  it("replaces a leftover folder and can delete its files afterwards", async () => {
    const root = new FakeDirectoryHandle("root");
    const leftover = await root.getDirectoryHandle(strategyFolderName(strategy), { create: true });
    await leftover.getFileHandle("stale.bin", { create: true });
    await runStorageStrategy(asBenchmark(root), strategy, options, payload(1));
    expect((await folderOf(root, strategy)).entries.has("stale.bin")).toBe(false);

    await runStorageStrategy(asBenchmark(root), strategy, { ...options, removeAfter: true }, payload(1));
    expect(root.entries.has(strategyFolderName(strategy))).toBe(false);
  });

  it("rejects counts that are not positive integers", async () => {
    const root = asBenchmark(new FakeDirectoryHandle("root"));
    await expect(runStorageStrategy(root, strategy, { ...options, frames: 0 }, payload(1))).rejects.toThrow(RangeError);
    await expect(runStorageStrategy(root, { ...strategy, concurrency: 0 }, options, payload(1))).rejects.toThrow(RangeError);
    await expect(runStorageStrategy(root, { kind: "chunked", framesPerChunk: 1.5 }, options, payload(1))).rejects.toThrow(RangeError);
  });
});

describe("randomPayload", () => {
  it("returns a payload of the requested size, filled by the random source", async () => {
    const blob = randomPayload(70_000, (buffer) => buffer.fill(7))(0);
    expect(blob.size).toBe(70_000);
    expect(new Uint8Array(await blob.arrayBuffer())[69_999]).toBe(7);
  });
});
