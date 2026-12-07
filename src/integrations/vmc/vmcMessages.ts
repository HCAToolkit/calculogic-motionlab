import type { OscMessage } from "./osc";

/**
 * VMC protocol messages a Performer sends to a Marionette (e.g. Warudo).
 * Spec: https://protocol.vmc.info/english (source: sh-akira/VirtualMotionCaptureProtocol).
 *
 *   /VMC/Ext/OK (int){loaded}
 *   /VMC/Ext/T (float){time}
 *   /VMC/Ext/Bone/Pos (string){name} (float){p.x p.y p.z} (float){q.x q.y q.z q.w}
 *
 * Bone transforms are local, named by Unity HumanBodyBones, in Unity's
 * coordinate system. Packets may be bundled.
 */

export interface VmcBone {
  readonly name: string;
  /** Local rotation, Unity coordinates (x, y, z, w). */
  readonly rotation: readonly [number, number, number, number];
}

/**
 * Bone position policy: MotionLab sends rotations only, so every bone's
 * position field is zero. Normalized-humanoid receivers drive non-root bones
 * by rotation; a receiver that applied these positions would collapse the
 * fingers. Verify on the target receiver (open question for Warudo).
 */
export const BONE_POSITION: readonly [number, number, number] = [0, 0, 0];

export const vmcAvailable = (loaded: boolean): OscMessage => ({
  address: "/VMC/Ext/OK",
  args: [{ type: "i", value: loaded ? 1 : 0 }],
});

export const vmcTime = (seconds: number): OscMessage => ({
  address: "/VMC/Ext/T",
  args: [{ type: "f", value: seconds }],
});

export function vmcBone(bone: VmcBone): OscMessage {
  const [px, py, pz] = BONE_POSITION;
  const [qx, qy, qz, qw] = bone.rotation;
  return {
    address: "/VMC/Ext/Bone/Pos",
    args: [
      { type: "s", value: bone.name },
      { type: "f", value: px },
      { type: "f", value: py },
      { type: "f", value: pz },
      { type: "f", value: qx },
      { type: "f", value: qy },
      { type: "f", value: qz },
      { type: "f", value: qw },
    ],
  };
}

/** Bones per bundle; 15 (one hand) keeps each datagram near 1.5 KB. */
export const MAX_BONES_PER_BUNDLE = 15;

/** Message groups, one bundle each. The first also carries availability and time. */
export function vmcBundles(bones: readonly VmcBone[], timeSeconds: number): OscMessage[][] {
  const groups: OscMessage[][] = [];
  for (let i = 0; i < bones.length; i += MAX_BONES_PER_BUNDLE) {
    groups.push(bones.slice(i, i + MAX_BONES_PER_BUNDLE).map(vmcBone));
  }
  if (groups.length === 0) groups.push([]);
  groups[0]!.unshift(vmcAvailable(true), vmcTime(timeSeconds));
  return groups;
}
