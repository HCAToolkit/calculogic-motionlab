import type { DurationSummary, StrategySummary } from "../recording/storage-benchmark.results";

const ms = (value: number) => value.toFixed(1);
const range = (d: DurationSummary) => `${ms(d.median)} / ${ms(d.p95)} / ${ms(d.max)}`;

/** One row per strategy. Durations read median / 95th percentile / maximum, in milliseconds. */
export function StorageBenchmarkTable({ summaries }: { summaries: readonly StrategySummary[] }) {
  return (
    <table className="landmarks">
      <thead>
        <tr>
          <th>Strategy</th>
          <th>Frames</th>
          <th>Payload</th>
          <th>Frames/s</th>
          <th>ms/frame</th>
          <th>Files</th>
          <th>Open</th>
          <th>Write</th>
          <th>Close</th>
          <th>Append</th>
        </tr>
      </thead>
      <tbody>
        {summaries.map((s) => (
          <tr key={s.label}>
            <td>{s.label}</td>
            <td>{s.frames}</td>
            <td>{s.payloadKiB.toFixed(0)} KiB</td>
            <td>{s.framesPerSecond.toFixed(1)}</td>
            <td>{ms(s.msPerFrame)}</td>
            <td>{s.files}</td>
            <td>{range(s.open)}</td>
            <td>{range(s.write)}</td>
            <td>{range(s.close)}</td>
            <td>{s.append ? range(s.append) : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
