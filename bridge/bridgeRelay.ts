import { parseBridgeMessage } from "../src/integrations/vmc/bridgeProtocol";
import { encodeOscBundle } from "../src/integrations/vmc/osc";
import { vmcBundles } from "../src/integrations/vmc/vmcMessages";

/**
 * The bridge's core, independent of sockets: validate a browser message,
 * encode VMC bundles, hand them to `send`. In-flight datagrams are bounded;
 * beyond the bound a pose is dropped whole, never queued.
 */

export type DatagramSender = (packet: Uint8Array, done: (error: Error | null) => void) => void;

export interface RelayStats {
  readonly relayed: number;
  readonly rejected: number;
  readonly dropped: number;
  readonly sendErrors: number;
  readonly lastError: string | null;
}

export type RelayResult = { readonly status: "relayed"; readonly packets: number } | { readonly status: "rejected"; readonly error: string } | { readonly status: "dropped" };

export interface RelayOptions {
  readonly send: DatagramSender;
  /** Seconds for /VMC/Ext/T, relative to bridge start. */
  readonly now: () => number;
  readonly maxInFlight?: number;
}

export class BridgeRelay {
  private inFlight = 0;
  private counts = { relayed: 0, rejected: 0, dropped: 0, sendErrors: 0 };
  private lastError: string | null = null;
  private readonly maxInFlight: number;

  constructor(private readonly options: RelayOptions) {
    this.maxInFlight = options.maxInFlight ?? 8;
  }

  get stats(): RelayStats {
    return { ...this.counts, lastError: this.lastError };
  }

  handle(text: string): RelayResult {
    const validation = parseBridgeMessage(text);
    if (!validation.ok) {
      this.counts.rejected++;
      this.lastError = validation.error;
      return { status: "rejected", error: validation.error };
    }
    const packets = vmcBundles(validation.message.bones, this.options.now()).map(encodeOscBundle);
    if (this.inFlight + packets.length > this.maxInFlight) {
      this.counts.dropped++;
      return { status: "dropped" };
    }
    for (const packet of packets) {
      this.inFlight++;
      this.options.send(packet, (error) => {
        this.inFlight--;
        if (error) {
          this.counts.sendErrors++;
          this.lastError = error.message;
        }
      });
    }
    this.counts.relayed++;
    return { status: "relayed", packets: packets.length };
  }
}
