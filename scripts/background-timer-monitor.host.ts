import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import {
  MAX_PAGE_MESSAGE_BYTES,
  X5_MONITOR_HOST,
  X5_MONITOR_PORT,
  x5MonitorRecordsUrl,
  x5MonitorUrl,
} from "../src/diagnostics/background-timer-protocol.contracts";
import { MonitorLedger } from "./background-timer-monitor.logic";

/**
 * Experiment X5's monitor process (docs/ARCHITECTURE.md, "X5 experiment
 * page"): one loopback port with
 * - a WebSocket server that records, on the monitor's own clock, what the
 *   page sends;
 * - GET /records, every connection's record as JSON, read apart from the
 *   measured connection (by the page's "Copy report" after the trials, or by
 *   opening the address in a browser tab).
 * It imports nothing from bridge/, writes nothing to disk and sends nothing
 * anywhere else.
 *
 *   npm run x5:monitor -- [--port 39610]
 *
 * Only the X5 page's origins may connect or read the records from a page.
 * Opening the records address directly in a tab sends no Origin header for
 * a navigation, and is allowed: anything on this machine is trusted, as for the bridge.
 */

/** The isolated X5 page (npm run x5:serve). The development server's origin is refused: its page carries Vite's own WebSocket. */
export const X5_ALLOWED_ORIGINS: readonly string[] = ["http://localhost:4173", "http://127.0.0.1:4173"];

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
  const started = now();
  const ledger = new MonitorLedger(() => now() - started, log);

  const http = createServer((request, response) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !X5_ALLOWED_ORIGINS.includes(origin)) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== "GET" || request.url !== "/records") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(origin !== undefined ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
    });
    response.end(JSON.stringify(ledger.records(), null, 2));
  });

  const sockets = new WebSocketServer({
    server: http,
    maxPayload: MAX_PAGE_MESSAGE_BYTES,
    verifyClient: ({ origin }: { origin?: string }) => origin !== undefined && X5_ALLOWED_ORIGINS.includes(origin),
  });
  sockets.on("connection", (socket) => {
    const session = ledger.open();
    socket.on("error", (error) => log(`[connection ${session.id}] error: ${error.message}`));
    socket.on("message", (data, isBinary) => {
      const reply = session.handle(isBinary ? "" : data.toString());
      if (reply) socket.send(JSON.stringify(reply));
    });
    socket.on("close", (code) => session.closed(code));
  });

  return new Promise((resolvePromise, reject) => {
    http.once("error", reject);
    http.listen(options.port, X5_MONITOR_HOST, () => {
      const address = http.address();
      resolvePromise({
        port: typeof address === "object" && address ? address.port : options.port,
        close: () =>
          new Promise<void>((done) => {
            sockets.clients.forEach((client) => client.terminate());
            sockets.close(() => http.close(() => done()));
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
  console.log(`X5 monitor listening on ${x5MonitorUrl(monitor.port)}. Records: ${x5MonitorRecordsUrl(monitor.port)}`);
  console.log("Leave this window open until you have copied the report. Records are kept in memory only; Ctrl+C discards them.");
  const shutdown = () => void monitor.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void main();
