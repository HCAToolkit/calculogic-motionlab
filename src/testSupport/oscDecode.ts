/** Test-only OSC decoder, independent of the encoder, for round-trip checks. */

export interface DecodedMessage {
  readonly address: string;
  readonly types: string;
  readonly args: readonly (string | number)[];
}

const decoder = new TextDecoder();

function readString(bytes: Uint8Array, offset: number): [string, number] {
  let end = offset;
  while (bytes[end] !== 0) end++;
  const next = Math.ceil((end + 1) / 4) * 4;
  for (let i = end; i < next; i++) if (bytes[i] !== 0) throw new Error(`bad padding at ${i}`);
  return [decoder.decode(bytes.subarray(offset, end)), next];
}

export function decodeMessage(bytes: Uint8Array): DecodedMessage {
  if (bytes.length % 4 !== 0) throw new Error("OSC packet length must be a multiple of 4");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let [address, offset] = readString(bytes, 0);
  let types: string;
  [types, offset] = readString(bytes, offset);
  if (!types.startsWith(",")) throw new Error("missing type tag");
  const args: (string | number)[] = [];
  for (const type of types.slice(1)) {
    if (type === "s") {
      let value: string;
      [value, offset] = readString(bytes, offset);
      args.push(value);
    } else if (type === "f") {
      args.push(view.getFloat32(offset, false));
      offset += 4;
    } else if (type === "i") {
      args.push(view.getInt32(offset, false));
      offset += 4;
    } else throw new Error(`unsupported type ${type}`);
  }
  if (offset !== bytes.length) throw new Error("trailing bytes");
  return { address, types: types.slice(1), args };
}

export function decodeBundle(bytes: Uint8Array): DecodedMessage[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (decoder.decode(bytes.subarray(0, 8)) !== "#bundle\0") throw new Error("not a bundle");
  if (view.getUint32(8) !== 0 || view.getUint32(12) !== 1) throw new Error("time tag is not 'immediately'");
  const messages: DecodedMessage[] = [];
  let offset = 16;
  while (offset < bytes.length) {
    const size = view.getInt32(offset, false);
    offset += 4;
    messages.push(decodeMessage(bytes.subarray(offset, offset + size)));
    offset += size;
  }
  return messages;
}
