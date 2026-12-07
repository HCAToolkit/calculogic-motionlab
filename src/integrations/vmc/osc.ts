/**
 * Open Sound Control 1.0 encoding: the subset VMC needs (int32, float32,
 * string; messages and bundles). No dependencies, so it runs in the browser
 * and in the Node bridge alike.
 */

export type OscArgument =
  | { readonly type: "i"; readonly value: number }
  | { readonly type: "f"; readonly value: number }
  | { readonly type: "s"; readonly value: string };

export interface OscMessage {
  readonly address: string;
  readonly args: readonly OscArgument[];
}

const encoder = new TextEncoder();

/** UTF-8 bytes, null-terminated, padded with nulls to a multiple of 4. */
function oscString(value: string): Uint8Array {
  const bytes = encoder.encode(value);
  const out = new Uint8Array((Math.floor(bytes.length / 4) + 1) * 4);
  out.set(bytes);
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function encodeOscMessage(message: OscMessage): Uint8Array {
  if (!message.address.startsWith("/")) throw new Error(`OSC address must start with "/": ${message.address}`);
  const parts: Uint8Array[] = [oscString(message.address), oscString("," + message.args.map((a) => a.type).join(""))];
  for (const arg of message.args) {
    if (arg.type === "s") {
      parts.push(oscString(arg.value));
      continue;
    }
    if (!Number.isFinite(arg.value)) throw new Error(`OSC numeric argument must be finite (${message.address}).`);
    const bytes = new Uint8Array(4);
    const view = new DataView(bytes.buffer);
    if (arg.type === "i") view.setInt32(0, arg.value, false);
    else view.setFloat32(0, arg.value, false);
    parts.push(bytes);
  }
  return concat(parts);
}

/** A bundle with the "immediately" time tag. */
export function encodeOscBundle(messages: readonly OscMessage[]): Uint8Array {
  const header = new Uint8Array(16);
  header.set(encoder.encode("#bundle"));
  new DataView(header.buffer).setUint32(12, 1, false); // time tag 0x0000000000000001 = immediately
  const parts: Uint8Array[] = [header];
  for (const message of messages) {
    const body = encodeOscMessage(message);
    const size = new Uint8Array(4);
    new DataView(size.buffer).setInt32(0, body.length, false);
    parts.push(size, body);
  }
  return concat(parts);
}
