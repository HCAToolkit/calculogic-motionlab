import { describe, expect, it } from "vitest";
import { FakeDirectoryHandle, type FakeFileHandle } from "../testSupport/fakeFileSystem";
import {
  BENCHMARK_ROOT_FOLDER,
  chunkFileName,
  frameFileName,
  randomPayload,
  runStorageBenchmark,
  runStorageStrategy,
  strategyFolderName,
  type BenchmarkDirectory,
  type ChunkIndexEntry,
  type StorageStrategy,
} from "./storage-benchmark.logic";

const asBenchmark = (dir: FakeDirectoryHandle) => dir as unknown as BenchmarkDirectory;
const payload = (bytes: number) => (index: number) => new Blob([new Uint8Array(bytes).fill(index % 256)]);
const options = { frames: 7, payloadBytes: 10 };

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
      getDirectoryHandle: async (name, opts) => {
        if (!opts?.create) throw new DOMException(`${name} not found`, "NotFoundError");
        return dir;
      },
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

  it("refuses a strategy folder that already exists and leaves it untouched", async () => {
    const root = new FakeDirectoryHandle("root");
    const existing = await root.getDirectoryHandle(strategyFolderName(strategy), { create: true });
    await existing.getFileHandle("kept.bin", { create: true });
    await expect(runStorageStrategy(asBenchmark(root), strategy, options, payload(1))).rejects.toThrow(/already exists/);
    expect([...existing.entries.keys()]).toEqual(["kept.bin"]);
  });

  it("rejects counts that are not positive integers", async () => {
    const root = asBenchmark(new FakeDirectoryHandle("root"));
    await expect(runStorageStrategy(root, strategy, { ...options, frames: 0 }, payload(1))).rejects.toThrow(RangeError);
    await expect(runStorageStrategy(root, { ...strategy, concurrency: 0 }, options, payload(1))).rejects.toThrow(RangeError);
    await expect(runStorageStrategy(root, { kind: "chunked", framesPerChunk: 1.5 }, options, payload(1))).rejects.toThrow(RangeError);
  });
});

/** A directory whose files can fail and whose closes take a little time, counting open streams. */
function slowDirectory(failOn: { file: string; stage: "write" | "close" }) {
  const state = { open: 0, peak: 0, started: [] as string[], committed: [] as string[], aborted: [] as string[] };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
  const dir: BenchmarkDirectory = {
    getDirectoryHandle: async (name, opts) => {
      if (!opts?.create) throw new DOMException(`${name} not found`, "NotFoundError");
      return dir;
    },
    removeEntry: async () => {},
    getFileHandle: async (name) => ({
      createWritable: async () => {
        state.open++;
        state.peak = Math.max(state.peak, state.open);
        state.started.push(name);
        const settle = () => state.open--;
        return {
          write: async () => {
            await tick();
            if (failOn.file === name && failOn.stage === "write") throw new Error(`write failed: ${name}`);
          },
          close: async () => {
            await tick();
            if (failOn.file === name && failOn.stage === "close") throw new Error(`close failed: ${name}`);
            state.committed.push(name);
            settle();
          },
          abort: async () => {
            state.aborted.push(name);
            settle();
          },
        };
      },
    }),
  };
  return { dir, state };
}

describe("runStorageStrategy, failures", () => {
  it("stops starting frames after a concurrent failure, and settles every started write before rejecting", async () => {
    const { dir, state } = slowDirectory({ file: frameFileName(2, "jpg"), stage: "write" });
    const strategy: StorageStrategy = { kind: "per-file", extension: "jpg", concurrency: 3 };
    await expect(runStorageStrategy(dir, strategy, { frames: 20, payloadBytes: 1 }, payload(1))).rejects.toThrow("write failed: 000002.jpg");
    expect(state.open).toBe(0);
    expect(state.aborted).toEqual(["000002.jpg"]);
    // Frames 0-2 start together; after frame 2 fails, workers finish what they hold and start nothing new.
    expect(state.started.length).toBeLessThan(20);
    expect(state.started.length).toBeLessThanOrEqual(3 + 2);
  });

  it("aborts a chunk whose close fails", async () => {
    const { dir, state } = slowDirectory({ file: chunkFileName(1), stage: "close" });
    await expect(runStorageStrategy(dir, { kind: "chunked", framesPerChunk: 2 }, { frames: 6, payloadBytes: 1 }, payload(1))).rejects.toThrow(
      "close failed",
    );
    expect(state.aborted).toEqual([chunkFileName(1)]);
    expect(state.started).not.toContain(chunkFileName(2));
    expect(state.open).toBe(0);
  });
});

describe("runStorageBenchmark", () => {
  const strategies: StorageStrategy[] = [
    { kind: "per-file", extension: "jpg", concurrency: 1 },
    { kind: "chunked", framesPerChunk: 2 },
  ];
  const runOptions = { frames: 3, payloadBytes: 1, removeAfter: false };

  it("writes each run into its own folder and keeps earlier runs and other files", async () => {
    const parent = new FakeDirectoryHandle("parent");
    const root = await parent.getDirectoryHandle(BENCHMARK_ROOT_FOLDER, { create: true });
    await root.getFileHandle("notes.txt", { create: true });
    const ids = ["a", "b"];
    const runId = () => ids.shift()!;

    const first = await runStorageBenchmark(asBenchmark(parent), strategies, runOptions, payload(1), { runId });
    const second = await runStorageBenchmark(asBenchmark(parent), strategies, runOptions, payload(1), { runId });
    expect([first.runFolder, second.runFolder]).toEqual(["run-a", "run-b"]);
    expect([...root.entries.keys()].sort()).toEqual(["notes.txt", "run-a", "run-b"]);
    expect([...(await root.getDirectoryHandle("run-a")).entries.keys()].sort()).toEqual(strategies.map(strategyFolderName).sort());
    expect(first.runs).toHaveLength(2);
  });

  it("never reuses an existing run folder name", async () => {
    const parent = new FakeDirectoryHandle("parent");
    const root = await parent.getDirectoryHandle(BENCHMARK_ROOT_FOLDER, { create: true });
    const old = await root.getDirectoryHandle("run-x", { create: true });
    await old.getFileHandle("result.json", { create: true });
    const ids = ["x", "y"];
    const run = await runStorageBenchmark(asBenchmark(parent), strategies, runOptions, payload(1), { runId: () => ids.shift()! });
    expect(run.runFolder).toBe("run-y");
    expect([...old.entries.keys()]).toEqual(["result.json"]);
  });

  it("removes only its own run folder afterwards", async () => {
    const parent = new FakeDirectoryHandle("parent");
    const root = await parent.getDirectoryHandle(BENCHMARK_ROOT_FOLDER, { create: true });
    await root.getDirectoryHandle("run-earlier", { create: true });
    const run = await runStorageBenchmark(asBenchmark(parent), strategies, { ...runOptions, removeAfter: true }, payload(1), { runId: () => "now" });
    expect(run.removed).toBe(true);
    expect([...root.entries.keys()]).toEqual(["run-earlier"]);
    expect(parent.entries.has(BENCHMARK_ROOT_FOLDER)).toBe(true);
  });

  it("applies the cleanup policy to a failed run", async () => {
    for (const removeAfter of [true, false]) {
      const parent = new FakeDirectoryHandle("parent");
      parent.injectFault(frameFileName(1, "jpg"), "close");
      await expect(
        runStorageBenchmark(asBenchmark(parent), strategies, { ...runOptions, removeAfter }, payload(1), { runId: () => "failed" }),
      ).rejects.toThrow();
      const root = await parent.getDirectoryHandle(BENCHMARK_ROOT_FOLDER);
      expect(root.entries.has("run-failed")).toBe(!removeAfter);
    }
  });

  it("validates every strategy before creating anything", async () => {
    const parent = new FakeDirectoryHandle("parent");
    await expect(
      runStorageBenchmark(asBenchmark(parent), [...strategies, { kind: "chunked", framesPerChunk: 0 }], runOptions, payload(1)),
    ).rejects.toThrow(RangeError);
    expect(parent.entries.size).toBe(0);
  });
});

describe("randomPayload", () => {
  it("returns a payload of the requested size, filled by the random source", async () => {
    const blob = randomPayload(70_000, (buffer) => buffer.fill(7))(0);
    expect(blob.size).toBe(70_000);
    expect(new Uint8Array(await blob.arrayBuffer())[69_999]).toBe(7);
  });
});
