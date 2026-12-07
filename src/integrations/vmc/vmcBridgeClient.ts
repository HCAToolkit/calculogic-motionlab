import type { BridgePoseMessage } from "./bridgeProtocol";

/**
 * Browser-side connection to the local VMC bridge.
 *
 * Real-time rule: sending never waits. When the socket has more than
 * `maxBufferedBytes` queued, the new pose is dropped (the next one supersedes
 * it anyway), so a slow bridge can never back up the perception loop.
 */

export type VmcBridgeStatus =
  | { readonly status: "connecting" }
  | { readonly status: "connected" }
  | { readonly status: "closed"; readonly error: string | null };

/** The subset of the browser WebSocket this client uses. */
export interface BridgeSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type BridgeSocketFactory = (url: string) => BridgeSocket;

const OPEN = 1;

export type SendResult = "sent" | "dropped-backpressure" | "not-connected";

export interface VmcBridgeClientOptions {
  readonly createSocket?: BridgeSocketFactory;
  readonly maxBufferedBytes?: number;
}

export class VmcBridgeClient {
  private socket: BridgeSocket | null = null;
  private failed = false;
  private sentCount = 0;
  private droppedCount = 0;
  private readonly createSocket: BridgeSocketFactory;
  private readonly maxBufferedBytes: number;

  constructor(
    readonly url: string,
    private readonly onStatus: (status: VmcBridgeStatus) => void,
    options: VmcBridgeClientOptions = {},
  ) {
    this.createSocket = options.createSocket ?? ((u) => new WebSocket(u) as unknown as BridgeSocket);
    this.maxBufferedBytes = options.maxBufferedBytes ?? 64 * 1024;
  }

  get stats(): { readonly sent: number; readonly dropped: number } {
    return { sent: this.sentCount, dropped: this.droppedCount };
  }

  connect(): void {
    if (this.socket) return;
    this.failed = false;
    this.onStatus({ status: "connecting" });
    let socket: BridgeSocket;
    try {
      socket = this.createSocket(this.url);
    } catch (error) {
      this.onStatus({ status: "closed", error: error instanceof Error ? error.message : String(error) });
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket === socket) this.onStatus({ status: "connected" });
    };
    socket.onerror = () => {
      if (this.socket === socket) this.failed = true;
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      const error = this.failed || event.code !== 1000 ? describeClose(event) : null;
      this.onStatus({ status: "closed", error });
    };
  }

  /** Closes the connection. No status is reported for a close the caller asked for. */
  disconnect(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  send(message: BridgePoseMessage): SendResult {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN) return "not-connected";
    if (socket.bufferedAmount > this.maxBufferedBytes) {
      this.droppedCount++;
      return "dropped-backpressure";
    }
    socket.send(JSON.stringify(message));
    this.sentCount++;
    return "sent";
  }
}

function describeClose(event: { readonly code: number; readonly reason: string }): string {
  const reason = event.reason ? `: ${event.reason}` : "";
  return event.code === 1006
    ? "Could not reach the VMC bridge. Is it running (npm run bridge)?"
    : `Bridge connection closed (code ${event.code}${reason}).`;
}
