/**
 * MotionLab VMC bridge: browser (WebSocket, loopback only) -> VMC over UDP.
 *
 *   npm run bridge -- [--vmc-host 127.0.0.1] [--vmc-port 39539] [--port 39600] [--allow-origin http://localhost:5173]
 *
 * Depends on no camera, MediaPipe or React code: only the shared protocol
 * and the OSC/VMC encoders, so it can be extracted into its own package.
 */
import { LISTEN_HOST, parseBridgeConfig } from "./bridgeConfig";
import { startBridge } from "./bridgeServer";

async function main(): Promise<void> {
  let config;
  try {
    config = parseBridgeConfig(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }

  const bridge = await startBridge(config, { info: console.log, warn: console.warn }).catch((error: Error) => {
    console.error(`Could not start the bridge: ${error.message}`);
    process.exit(1);
  });
  console.log(`MotionLab VMC bridge listening on ws://${LISTEN_HOST}:${bridge.port}`);
  console.log(`Allowed origins: ${config.allowedOrigins.join(", ")}`);
  console.log(`Sending VMC (finger bones only) to udp://${config.vmcHost}:${config.vmcPort}`);

  setInterval(() => {
    const s = bridge.stats;
    if (s.relayed + s.rejected + s.dropped > 0) {
      console.log(`relayed ${s.relayed}, dropped ${s.dropped}, rejected ${s.rejected}, send errors ${s.sendErrors}`);
    }
  }, 10_000).unref();

  const shutdown = () => void bridge.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
