/**
 * Recording storage benchmark: writes synthetic frame payloads with one
 * storage strategy and measures how long each file operation takes.
 *
 * It exists to choose a recording storage strategy from evidence. It writes
 * only synthetic bytes, never camera frames, and it does not touch the
 * recorder: each strategy mirrors one way the recorder could store frames.
 */

/** The subset of the File System Access directory API the benchmark uses. */
export interface BenchmarkDirectory {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<BenchmarkDirectory>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<BenchmarkFile>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

export interface BenchmarkFile {
  createWritable(): Promise<BenchmarkWritable>;
}

export interface BenchmarkWritable {
  write(data: Blob | string): Promise<void>;
  close(): Promise<void>;
  /** Discards a stream after a failed write or close, so no partial file is committed. */
  abort?(): Promise<void>;
}

/**
 * - `per-file`: one file per frame, as the recorder stores frames today,
 *   with up to `concurrency` files in flight.
 * - `chunked`: frames appended to a chunk file that is closed every
 *   `framesPerChunk` frames, plus one index file of offsets and lengths.
 */
export type StorageStrategy =
  | { readonly kind: "per-file"; readonly extension: "jpg" | "bin"; readonly concurrency: number }
  | { readonly kind: "chunked"; readonly framesPerChunk: number };

export interface BenchmarkOptions {
  readonly frames: number;
  readonly payloadBytes: number;
}

/** Elapsed time of each operation, in milliseconds. */
export interface OperationTiming {
  readonly openMs: number;
  readonly writeMs: number;
  readonly closeMs: number;
}

export interface StrategyRun {
  readonly strategy: StorageStrategy;
  readonly label: string;
  readonly frames: number;
  readonly payloadBytes: number;
  /** Wall time from the first open to the last close, including the chunked index. */
  readonly elapsedMs: number;
  /** One entry per file: per frame for `per-file`, per chunk for `chunked`. */
  readonly files: readonly OperationTiming[];
  /** Per-frame append time inside a chunk (`chunked` only). */
  readonly appendMs: readonly number[];
  /** Timing of the index file (`chunked` only). */
  readonly index: OperationTiming | null;
}

/** One frame's place in a chunk file. */
export interface ChunkIndexEntry {
  readonly frameIndex: number;
  readonly chunk: string;
  readonly offset: number;
  readonly length: number;
}

export function strategyLabel(strategy: StorageStrategy): string {
  return strategy.kind === "per-file"
    ? `one file per frame (.${strategy.extension}), ${strategy.concurrency} in flight`
    : `chunked, ${strategy.framesPerChunk} frames per chunk`;
}

export function strategyFolderName(strategy: StorageStrategy): string {
  return strategy.kind === "per-file"
    ? `per-file-${strategy.extension}-x${strategy.concurrency}`
    : `chunked-${strategy.framesPerChunk}`;
}

export const frameFileName = (index: number, extension: string) => `${String(index).padStart(6, "0")}.${extension}`;
export const chunkFileName = (chunk: number) => `chunk-${String(chunk).padStart(4, "0")}.bin`;

/**
 * Measures one strategy in a new folder inside `root`. It never removes
 * anything: a folder that already exists is refused, not replaced, because
 * this run does not own it. Cleanup belongs to `runStorageBenchmark`.
 */
export async function runStorageStrategy(
  root: BenchmarkDirectory,
  strategy: StorageStrategy,
  options: BenchmarkOptions,
  payload: (frameIndex: number) => Blob,
  clock: () => number = () => performance.now(),
): Promise<StrategyRun> {
  validate(strategy, options);
  const folder = strategyFolderName(strategy);
  if (await exists(root, folder)) throw new Error(`${folder} already exists; the benchmark only writes into folders it creates.`);
  const dir = await root.getDirectoryHandle(folder, { create: true });

  const started = clock();
  const result =
    strategy.kind === "per-file"
      ? { files: await writePerFile(dir, strategy, options.frames, payload, clock), appendMs: [], index: null }
      : await writeChunked(dir, strategy, options.frames, payload, clock);
  const elapsedMs = clock() - started;
  return { strategy, label: strategyLabel(strategy), frames: options.frames, payloadBytes: options.payloadBytes, elapsedMs, ...result };
}

async function exists(dir: BenchmarkDirectory, name: string): Promise<boolean> {
  try {
    await dir.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

export interface BenchmarkRunOptions extends BenchmarkOptions {
  /** Removes this run's folder when the run settles, whether it completed or failed. */
  readonly removeAfter: boolean;
}

export interface BenchmarkRunHooks {
  readonly clock?: () => number;
  /** Unique part of the run folder's name; a name that already exists is never reused. */
  readonly runId?: () => string;
  /** Called before each strategy starts. */
  readonly onStrategyStart?: (strategy: StorageStrategy, position: number) => void;
  /** Called after each strategy completes. */
  readonly onStrategyDone?: (run: StrategyRun) => void;
}

export interface BenchmarkRun {
  /** The folder this run created inside the benchmark root. */
  readonly runFolder: string;
  readonly runs: readonly StrategyRun[];
  readonly removed: boolean;
}

export const BENCHMARK_ROOT_FOLDER = "motionlab-storage-benchmark";

const defaultRunId = () => `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Runs the strategies one after another in a run folder of its own,
 * `motionlab-storage-benchmark/run-<id>/`, inside `parent`. Earlier runs and
 * anything else in the benchmark root are left alone; with `removeAfter`
 * only this run's folder is removed, once every write has settled.
 */
export async function runStorageBenchmark(
  parent: BenchmarkDirectory,
  strategies: readonly StorageStrategy[],
  options: BenchmarkRunOptions,
  payload: (frameIndex: number) => Blob,
  hooks: BenchmarkRunHooks = {},
): Promise<BenchmarkRun> {
  for (const strategy of strategies) validate(strategy, options);
  const root = await parent.getDirectoryHandle(BENCHMARK_ROOT_FOLDER, { create: true });
  const runFolder = await claimRunFolder(root, hooks.runId ?? defaultRunId);
  const dir = await root.getDirectoryHandle(runFolder, { create: true });

  const runs: StrategyRun[] = [];
  try {
    for (const [position, strategy] of strategies.entries()) {
      hooks.onStrategyStart?.(strategy, position);
      const run = await runStorageStrategy(dir, strategy, options, payload, hooks.clock);
      runs.push(run);
      hooks.onStrategyDone?.(run);
    }
  } catch (error) {
    if (options.removeAfter) await root.removeEntry(runFolder, { recursive: true }).catch(() => {});
    throw error;
  }
  if (options.removeAfter) await root.removeEntry(runFolder, { recursive: true });
  return { runFolder, runs, removed: options.removeAfter };
}

async function claimRunFolder(root: BenchmarkDirectory, runId: () => string): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const name = `run-${runId()}`;
    if (!(await exists(root, name))) return name;
  }
  throw new Error("Could not find an unused run folder name.");
}

function validate(strategy: StorageStrategy, options: BenchmarkOptions): void {
  const positive = (value: number) => Number.isInteger(value) && value > 0;
  if (!positive(options.frames)) throw new RangeError("frames must be a positive integer");
  if (!positive(options.payloadBytes)) throw new RangeError("payloadBytes must be a positive integer");
  if (strategy.kind === "per-file" && !positive(strategy.concurrency)) throw new RangeError("concurrency must be a positive integer");
  if (strategy.kind === "chunked" && !positive(strategy.framesPerChunk)) throw new RangeError("framesPerChunk must be a positive integer");
}

async function timedFile(
  dir: BenchmarkDirectory,
  name: string,
  data: Blob | string,
  clock: () => number,
): Promise<OperationTiming> {
  let mark = clock();
  const since = () => {
    const now = clock();
    const elapsed = now - mark;
    mark = now;
    return elapsed;
  };
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  const openMs = since();
  try {
    await writable.write(data);
  } catch (error) {
    await abortQuietly(writable);
    throw error;
  }
  const writeMs = since();
  try {
    await writable.close();
  } catch (error) {
    await abortQuietly(writable);
    throw error;
  }
  return { openMs, writeMs, closeMs: since() };
}

async function abortQuietly(writable: BenchmarkWritable): Promise<void> {
  await writable.abort?.().catch(() => {});
}

async function writePerFile(
  dir: BenchmarkDirectory,
  strategy: Extract<StorageStrategy, { kind: "per-file" }>,
  frames: number,
  payload: (frameIndex: number) => Blob,
  clock: () => number,
): Promise<OperationTiming[]> {
  const timings: OperationTiming[] = new Array(frames);
  let next = 0;
  let failure: { error: unknown } | null = null;
  // Each worker takes the next frame until none is left, so at most `concurrency` files are open at once.
  // After the first failure no worker starts another frame; frames already started are left to settle.
  const worker = async () => {
    while (next < frames && !failure) {
      const index = next++;
      try {
        timings[index] = await timedFile(dir, frameFileName(index, strategy.extension), payload(index), clock);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.min(strategy.concurrency, frames) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
  return timings;
}

async function writeChunked(
  dir: BenchmarkDirectory,
  strategy: Extract<StorageStrategy, { kind: "chunked" }>,
  frames: number,
  payload: (frameIndex: number) => Blob,
  clock: () => number,
): Promise<Pick<StrategyRun, "files" | "appendMs" | "index">> {
  const files: OperationTiming[] = [];
  const appendMs: number[] = [];
  const entries: ChunkIndexEntry[] = [];

  for (let first = 0, chunk = 0; first < frames; first += strategy.framesPerChunk, chunk++) {
    const name = chunkFileName(chunk);
    const openStart = clock();
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    const openMs = clock() - openStart;
    let offset = 0;
    let writeMs = 0;
    let closeMs: number;
    try {
      for (let index = first; index < Math.min(first + strategy.framesPerChunk, frames); index++) {
        const data = payload(index);
        const start = clock();
        await writable.write(data);
        const elapsed = clock() - start;
        appendMs.push(elapsed);
        writeMs += elapsed;
        entries.push({ frameIndex: index, chunk: name, offset, length: data.size });
        offset += data.size;
      }
      const closeStart = clock();
      await writable.close();
      closeMs = clock() - closeStart;
    } catch (error) {
      await abortQuietly(writable);
      throw error;
    }
    files.push({ openMs, writeMs, closeMs });
  }

  const index = await timedFile(dir, "index.json", JSON.stringify(entries), clock);
  return { files, appendMs, index };
}

/** Synthetic, incompressible payloads: random bytes, so no camera data is ever written. */
export function randomPayload(bytes: number, random: (buffer: Uint8Array<ArrayBuffer>) => void = (b) => fillRandom(b)): (frameIndex: number) => Blob {
  const data = new Uint8Array(bytes);
  random(data);
  const blob = new Blob([data]);
  return () => blob;
}

function fillRandom(buffer: Uint8Array<ArrayBuffer>): void {
  // getRandomValues fills at most 65536 bytes per call.
  for (let at = 0; at < buffer.length; at += 65536) crypto.getRandomValues(buffer.subarray(at, at + 65536));
}

/** The default suite: today's layout, the variables that could explain its cost, and chunked storage. */
export const DEFAULT_STRATEGIES: readonly StorageStrategy[] = [
  { kind: "per-file", extension: "jpg", concurrency: 1 },
  { kind: "per-file", extension: "bin", concurrency: 1 },
  { kind: "per-file", extension: "jpg", concurrency: 4 },
  { kind: "chunked", framesPerChunk: 30 },
  { kind: "chunked", framesPerChunk: 150 },
];
