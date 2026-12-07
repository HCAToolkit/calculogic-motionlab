/**
 * Bridge configuration from command-line flags, then environment variables,
 * then defaults. The WebSocket side always binds to loopback; only the VMC
 * destination is configurable, and it is printed at startup.
 */

export interface BridgeConfig {
  /** Loopback port the browser connects to. */
  readonly listenPort: number;
  /** Origins allowed to connect (exact match). */
  readonly allowedOrigins: readonly string[];
  /** Where VMC datagrams go (e.g. Warudo). */
  readonly vmcHost: string;
  readonly vmcPort: number;
}

export const LISTEN_HOST = "127.0.0.1";

export const DEFAULT_BRIDGE_CONFIG: BridgeConfig = {
  listenPort: 39600,
  allowedOrigins: ["http://localhost:5173", "http://127.0.0.1:5173"],
  vmcHost: "127.0.0.1",
  vmcPort: 39539,
};

const FLAGS = {
  "--port": "MOTIONLAB_BRIDGE_PORT",
  "--allow-origin": "MOTIONLAB_BRIDGE_ORIGINS",
  "--vmc-host": "MOTIONLAB_VMC_HOST",
  "--vmc-port": "MOTIONLAB_VMC_PORT",
} as const;

type Flag = keyof typeof FLAGS;

export function parseBridgeConfig(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): BridgeConfig {
  const values = new Map<Flag, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    if (!(flag in FLAGS)) throw new Error(`Unknown option ${flag}. Options: ${Object.keys(FLAGS).join(", ")}`);
    const value = inline ?? argv[++i];
    if (value === undefined) throw new Error(`Option ${flag} needs a value.`);
    values.set(flag as Flag, value);
  }
  const get = (flag: Flag): string | undefined => values.get(flag) ?? env[FLAGS[flag]];

  const origins = get("--allow-origin");
  const vmcHost = get("--vmc-host") ?? DEFAULT_BRIDGE_CONFIG.vmcHost;
  if (vmcHost.trim() === "") throw new Error("VMC host must not be empty.");
  return {
    listenPort: port(get("--port"), DEFAULT_BRIDGE_CONFIG.listenPort, "--port"),
    allowedOrigins: origins ? origins.split(",").map((o) => o.trim()).filter(Boolean) : DEFAULT_BRIDGE_CONFIG.allowedOrigins,
    vmcHost,
    vmcPort: port(get("--vmc-port"), DEFAULT_BRIDGE_CONFIG.vmcPort, "--vmc-port"),
  };
}

function port(value: string | undefined, fallback: number, flag: string): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${flag} must be a port number (1-65535), got ${value}.`);
  return n;
}
