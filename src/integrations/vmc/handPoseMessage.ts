import { retargetHandToUnity, type HandJointRotations } from "../../motion/retargeting/unityHumanoid/retargetHand";
import { BRIDGE_PROTOCOL_VERSION, type BridgePoseMessage } from "./bridgeProtocol";

/**
 * Turns this frame's selected hand poses into one bridge message: each pose
 * is retargeted onto the Unity normalized humanoid; a hand with no selected
 * pose (null: released) contributes nothing, and the receiver keeps or resets
 * it by its own rules. Which pose is selected (unfiltered, filtered or a
 * fallback) is the application's decision, not this module's.
 * Returns null when there is nothing to send.
 */
export function handPoseMessage(poses: readonly (HandJointRotations | null)[]): BridgePoseMessage | null {
  const bones = poses.flatMap((pose) =>
    pose === null
      ? []
      : retargetHandToUnity(pose).bones.map((bone) => ({
          name: bone.name,
          rotation: [bone.rotation.x, bone.rotation.y, bone.rotation.z, bone.rotation.w] as const,
        })),
  );
  return bones.length === 0 ? null : { type: "pose", version: BRIDGE_PROTOCOL_VERSION, bones };
}
