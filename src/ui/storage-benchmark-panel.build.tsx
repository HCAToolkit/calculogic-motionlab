import { useState } from "react";
import { pickDirectory } from "../recording/clipStorage";
import {
  BENCHMARK_ROOT_FOLDER,
  DEFAULT_STRATEGIES,
  randomPayload,
  runStorageBenchmark,
  strategyLabel,
  type BenchmarkDirectory,
  type StrategyRun,
} from "../recording/storage-benchmark.logic";
import { storageBenchmarkReport, summarizeRun } from "../recording/storage-benchmark.results";
import { StorageBenchmarkTable } from "./storage-benchmark-table.results";

/**
 * Runs the storage benchmark in a folder the user picks, writing synthetic
 * payloads only, and shows a shareable report. Another run can start only
 * once the previous one has settled, including any writes still in flight.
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
      const payloadBytes = Math.round(payloadKiB * 1024);
      const done: StrategyRun[] = [];
      const result = await runStorageBenchmark(parent, DEFAULT_STRATEGIES, { frames, payloadBytes, removeAfter }, randomPayload(payloadBytes), {
        onStrategyStart: (strategy, position) =>
          setStatus(`Running ${position + 1} of ${DEFAULT_STRATEGIES.length}: ${strategyLabel(strategy)}…`),
        onStrategyDone: (strategyRun) => {
          done.push(strategyRun);
          setRuns([...done]);
        },
      });
      setStatus(
        result.removed
          ? `Done. The run's files were deleted.`
          : `Done. Files kept in ${BENCHMARK_ROOT_FOLDER}/${result.runFolder}.`,
      );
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
        Writes synthetic random bytes, never camera frames, into a new run folder under <code>{BENCHMARK_ROOT_FOLDER}</code>{" "}
        inside the folder you choose. Only that run folder is ever deleted. Pick the folder you record into, then an ordinary local folder, and compare.
      </p>
      <div className="control-bar">
        <label>
          Frames per strategy <input type="number" min={1} value={frames} disabled={running} onChange={(e) => setFrames(Number(e.target.value))} />
        </label>
        <label>
          Payload KiB <input type="number" min={1} value={payloadKiB} disabled={running} onChange={(e) => setPayloadKiB(Number(e.target.value))} />
        </label>
        <label>
          <input type="checkbox" checked={removeAfter} disabled={running} onChange={(e) => setRemoveAfter(e.target.checked)} /> Delete this run's files afterwards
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
