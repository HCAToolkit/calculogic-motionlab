import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import { MAX_PAGE_MESSAGE_BYTES, X5_MONITOR_HOST, X5_MONITOR_PORT, x5MonitorUrl } from "../src/diagnostics/background-timer-protocol.contracts";
import { MonitorSession } from "./background-timer-monitor.logic";

/**
 * Experiment X5's monitor process (docs/ARCHITECTURE.md, "X5 experiment
 * page"): a loopback WebSocket server that records, on its own clock, what
 * the development page sends. It imports nothing from bridge/ and sends
 * nothing anywhere else.
 *
 *   npm run x5:monitor -- [--port 39610]
 *
 * Only the development page's origins are accepted, as for the bridge. Each
 * connection gets its own MonitorSession.
 */

export const X5_ALLOWED_ORIGINS: readonly string[] = ["http://localhost:5173", "http://127.0.0.1:5173"];

export interface MonitorOptions {
  readonly port: number;
}

export interface RunningMonitor {
  readonly port: number;
  close(): Promise<void>;
}

export function parseMonitorOptions(argv: readonly string[]): MonitorOptions {
  let port = X5_MONITOR_PORT;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--port") throw new Error(`Unknown option ${argv[i]}. Usage: npm run x5:monitor -- [--port <port>]`);
    const value = Number(argv[++i]);
    if (!Number.isInteger(value) || value < 0 || value > 65_535) throw new Error("--port needs a port number from 0 to 65535.");
    port = value;
  }
  return { port };
}

export function startMonitor(options: MonitorOptions, log: (line: string) => void, now: () => number = () => performance.now()): Promise<RunningMonitor> {
  const server = new WebSocketServer({
    host: X5_MONITOR_HOST,
    port: options.port,
    maxPayload: MAX_PAGE_MESSAGE_BYTES,
    verifyClient: ({ origin }: { origin?: string }) => origin !== undefined && X5_ALLOWED_ORIGINS.includes(origin),
  });
  let nextId = 1;
  server.on("connection", (socket) => {
    const session = new MonitorSession(nextId++, now, log);
    socket.on("error", (error) => log(`[connection ${session.id}] error: ${error.message}`));
    socket.on("message", (data, isBinary) => {
      const reply = session.handle(isBinary ? "" : data.toString());
      if (reply) socket.send(JSON.stringify(reply));
    });
    socket.on("close", (code) => session.closed(code));
  });

  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.once("listening", () => {
      const address = server.address();
      resolvePromise({
        port: typeof address === "object" && address ? address.port : options.port,
        close: () =>
          new Promise<void>((done) => {
            server.clients.forEach((client) => client.terminate());
            server.close(() => done());
          }),
      });
    });
  });
}

async function main(): Promise<void> {
  let options: MonitorOptions;
  try {
    options = parseMonitorOptions(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const monitor = await startMonitor(options, (line) => console.log(line)).catch((error: Error) => {
    console.error(`Could not start the X5 monitor: ${error.message}`);
    process.exit(1);
  });
  console.log(`X5 monitor listening on ${x5MonitorUrl(monitor.port)}. Leave this window open; press Ctrl+C when the trials are done.`);
  const shutdown = () => void monitor.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void main();
