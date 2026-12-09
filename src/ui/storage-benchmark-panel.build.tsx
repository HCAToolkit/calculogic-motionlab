import { useState } from "react";
import { pickDirectory } from "../recording/clipStorage";
import {
  DEFAULT_STRATEGIES,
  randomPayload,
  runStorageStrategy,
  strategyLabel,
  type BenchmarkDirectory,
  type StrategyRun,
} from "../recording/storage-benchmark.logic";
import { storageBenchmarkReport, summarizeRun } from "../recording/storage-benchmark.results";
import { StorageBenchmarkTable } from "./storage-benchmark-table.results";

const BENCHMARK_FOLDER = "motionlab-storage-benchmark";

/**
 * Runs the storage strategies one after another in a folder the user picks,
 * writing synthetic payloads only, and shows a shareable report.
 */
export function StorageBenchmarkPanel() {
  const [frames, setFrames] = useState(150);
  const [payloadKiB, setPayloadKiB] = useState(60);
  const [removeAfter, setRemoveAfter] = useState(true);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("Not run yet.");
  const [running, setRunning] = useState(false);
  const [runs, setRuns] = useState<StrategyRun[]>([]);

  const run = async () => {
    setRunning(true);
    setRuns([]);
    try {
      const parent = (await pickDirectory("readwrite")) as unknown as BenchmarkDirectory;
      const root = await parent.getDirectoryHandle(BENCHMARK_FOLDER, { create: true });
      const payload = randomPayload(Math.round(payloadKiB * 1024));
      const done: StrategyRun[] = [];
      for (const [i, strategy] of DEFAULT_STRATEGIES.entries()) {
        setStatus(`Running ${i + 1} of ${DEFAULT_STRATEGIES.length}: ${strategyLabel(strategy)}…`);
        done.push(await runStorageStrategy(root, strategy, { frames, payloadBytes: Math.round(payloadKiB * 1024), removeAfter }, payload));
        setRuns([...done]);
      }
      if (removeAfter) await parent.removeEntry(BENCHMARK_FOLDER, { recursive: true });
      setStatus("Done.");
    } catch (error) {
      setStatus(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setRunning(false);
    }
  };

  const report = () =>
    JSON.stringify(storageBenchmarkReport(runs, { createdAt: new Date().toISOString(), userAgent: navigator.userAgent, note }), null, 2);

  return (
    <div style={{ padding: 16, maxWidth: 1100 }}>
      <h2>Recording storage benchmark</h2>
      <p className="note">
        Writes synthetic random bytes, never camera frames, into a <code>{BENCHMARK_FOLDER}</code> folder inside the folder you
        choose. Pick the folder you record into, then an ordinary local folder, and compare.
      </p>
      <div className="control-bar">
        <label>
          Frames per strategy <input type="number" min={1} value={frames} disabled={running} onChange={(e) => setFrames(Number(e.target.value))} />
        </label>
        <label>
          Payload KiB <input type="number" min={1} value={payloadKiB} disabled={running} onChange={(e) => setPayloadKiB(Number(e.target.value))} />
        </label>
        <label>
          <input type="checkbox" checked={removeAfter} disabled={running} onChange={(e) => setRemoveAfter(e.target.checked)} /> Delete files afterwards
        </label>
        <label>
          Note <input value={note} disabled={running} placeholder="e.g. local folder, antivirus on" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button disabled={running} onClick={() => void run()}>Choose folder and run</button>
        <button disabled={running || runs.length === 0} onClick={() => void navigator.clipboard.writeText(report())}>Copy report</button>
      </div>
      <p>{status}</p>
      <StorageBenchmarkTable summaries={runs.map(summarizeRun)} />
      <p className="legend">Open, write, close and append read median / 95th percentile / maximum, in milliseconds.</p>
    </div>
  );
}
