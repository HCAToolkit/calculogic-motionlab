import type { HandOutput } from "../../motion/hand/tracking/handHoldPolicy";
import { retargetHandToUnity } from "../../motion/retargeting/unityHumanoid/retargetHand";
import { BRIDGE_PROTOCOL_VERSION, type BridgePoseMessage } from "./bridgeProtocol";

/**
 * Turns this frame's hand outputs into one bridge message: solved and held
 * hands are retargeted onto the Unity normalized humanoid; released hands
 * contribute nothing (the receiver keeps or resets them by its own rules).
 * Returns null when there is nothing to send.
 */
export function handPoseMessage(outputs: readonly HandOutput[]): BridgePoseMessage | null {
  const bones = outputs.flatMap((output) =>
    output.status === "released"
      ? []
      : retargetHandToUnity(output.pose).bones.map((bone) => ({
          name: bone.name,
          rotation: [bone.rotation.x, bone.rotation.y, bone.rotation.z, bone.rotation.w] as const,
        })),
  );
  return bones.length === 0 ? null : { type: "pose", version: BRIDGE_PROTOCOL_VERSION, bones };
}
