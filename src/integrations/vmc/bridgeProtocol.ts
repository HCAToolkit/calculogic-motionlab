import { UNITY_FINGER_BONES } from "../../motion/retargeting/unityHumanoid/fingerBones";
import type { VmcBone } from "./vmcMessages";

/**
 * The JSON protocol between the browser app and the local VMC bridge.
 * Shared by both sides; validated on receipt by the bridge, which trusts
 * nothing the socket delivers.
 *
 * Authority: finger bones only. No hips, spine, arms, hands or root, so
 * MotionLab can never move anything but fingers on the receiver.
 */

export const BRIDGE_PROTOCOL_VERSION = 1;
export const MAX_BONES_PER_MESSAGE = UNITY_FINGER_BONES.size;
/** Largest accepted message, in bytes (30 bones serialize to about 2.5 KB). */
export const MAX_MESSAGE_BYTES = 16 * 1024;

export interface BridgePoseMessage {
  readonly type: "pose";
  readonly version: typeof BRIDGE_PROTOCOL_VERSION;
  readonly bones: readonly VmcBone[];
}

export type BridgeValidation =
  | { readonly ok: true; readonly message: BridgePoseMessage }
  | { readonly ok: false; readonly error: string };

/** Quaternions must be roughly unit length; they are then renormalized exactly. */
const MIN_QUAT_LENGTH = 0.9;
const MAX_QUAT_LENGTH = 1.1;

export function validateBridgeMessage(input: unknown): BridgeValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail("message must be an object");
  const record = input as Record<string, unknown>;
  if (record.type !== "pose") return fail(`unknown message type ${JSON.stringify(record.type)}`);
  if (record.version !== BRIDGE_PROTOCOL_VERSION) return fail(`unsupported version ${JSON.stringify(record.version)}`);
  const bones = record.bones;
  if (!Array.isArray(bones)) return fail("bones must be an array");
  if (bones.length > MAX_BONES_PER_MESSAGE) return fail(`too many bones (${bones.length} > ${MAX_BONES_PER_MESSAGE})`);

  const seen = new Set<string>();
  const valid: VmcBone[] = [];
  for (const [i, bone] of bones.entries()) {
    if (typeof bone !== "object" || bone === null) return fail(`bones[${i}] must be an object`);
    const { name, rotation } = bone as Record<string, unknown>;
    if (typeof name !== "string" || !UNITY_FINGER_BONES.has(name)) return fail(`bones[${i}].name is not an allowed finger bone`);
    if (seen.has(name)) return fail(`bones[${i}].name ${name} is duplicated`);
    seen.add(name);
    if (!Array.isArray(rotation) || rotation.length !== 4 || !rotation.every((v) => typeof v === "number" && Number.isFinite(v))) {
      return fail(`bones[${i}].rotation must be 4 finite numbers`);
    }
    const [x, y, z, w] = rotation as number[];
    const len = Math.hypot(x!, y!, z!, w!);
    if (len < MIN_QUAT_LENGTH || len > MAX_QUAT_LENGTH) return fail(`bones[${i}].rotation is not a unit quaternion`);
    valid.push({ name, rotation: [x! / len, y! / len, z! / len, w! / len] });
  }
  return { ok: true, message: { type: "pose", version: BRIDGE_PROTOCOL_VERSION, bones: valid } };
}

/** Parses and validates raw socket text. Size is checked before parsing. */
export function parseBridgeMessage(text: string): BridgeValidation {
  if (text.length > MAX_MESSAGE_BYTES) return fail("message too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("message is not valid JSON");
  }
  return validateBridgeMessage(parsed);
}

const fail = (error: string): BridgeValidation => ({ ok: false, error });
