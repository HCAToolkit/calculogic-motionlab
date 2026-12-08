import { createSocket } from "node:dgram";
import { isIP } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { MAX_MESSAGE_BYTES } from "../src/integrations/vmc/bridgeProtocol";
import { LISTEN_HOST, type BridgeConfig } from "./bridgeConfig";
import { BridgeRelay, type RelayStats } from "./bridgeRelay";

export interface BridgeLog {
  info(message: string): void;
  warn(message: string): void;
}

export interface RunningBridge {
  /** The bound WebSocket port (useful when the config asked for port 0). */
  readonly port: number;
  readonly stats: RelayStats;
  close(): Promise<void>;
}

/**
 * Loopback WebSocket server -> BridgeRelay -> UDP. One browser connection at
 * a time: a newer connection (a reloaded page) replaces the older one.
 * Connections without an allowed Origin header are refused at the handshake.
 *
 * Trust model: the Origin check stops other websites in the user's browser from
 * driving the avatar. It is not authentication against other local programs,
 * which can send any Origin header; anything running on this machine is trusted.
 */
export function startBridge(config: BridgeConfig, log: BridgeLog): Promise<RunningBridge> {
  const udp = createSocket(isIP(config.vmcHost) === 6 ? "udp6" : "udp4");
  const started = performance.now();
  const relay = new BridgeRelay({
    now: () => (performance.now() - started) / 1000,
    send: (packet, done) => udp.send(packet, config.vmcPort, config.vmcHost, (error) => done(error ?? null)),
  });

  const server = new WebSocketServer({
    host: LISTEN_HOST,
    port: config.listenPort,
    maxPayload: MAX_MESSAGE_BYTES,
    verifyClient: ({ origin }: { origin?: string }) => origin !== undefined && config.allowedOrigins.includes(origin),
  });

  let current: WebSocket | null = null;
  server.on("connection", (socket) => {
    current?.close(4000, "replaced by a newer connection");
    current = socket;
    log.info("Browser connected.");
    // Protocol violations (e.g. an oversized frame) surface here; ws then closes the socket.
    // Without a listener they would be thrown and stop the bridge.
    socket.on("error", (error) => log.warn(`Connection error: ${error.message}`));
    socket.on("message", (data, isBinary) => {
      // Only the current connection may drive output. A replaced one can still deliver
      // messages while its close handshake completes.
      if (current !== socket) return;
      if (isBinary) return void socket.close(1003, "text messages only");
      const result = relay.handle(data.toString());
      if (result.status === "rejected") log.warn(`Rejected message: ${result.error}`);
    });
    socket.on("close", () => {
      if (current === socket) current = null;
      log.info("Browser disconnected.");
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      udp.close();
      reject(error);
    });
    server.once("listening", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : config.listenPort;
      resolve({
        port,
        get stats() {
          return relay.stats;
        },
        close: () =>
          new Promise<void>((done) => {
            for (const client of server.clients) client.terminate();
            server.close(() => udp.close(() => done()));
          }),
      });
    });
  });
}
