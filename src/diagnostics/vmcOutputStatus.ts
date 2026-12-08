import type { SourceState, VmcOutputState } from "../application/appState";

export interface VmcOutputStatus {
  readonly text: string;
  readonly isError: boolean;
}

/**
 * Status wording that claims only what MotionLab knows. "Connected" means the
 * browser reaches the bridge; counts are browser-side submissions. Whether
 * Warudo received and applied a pose is never known (UDP, no acknowledgement).
 */
export function describeVmcOutput(
  output: VmcOutputState,
  source: SourceState,
  activity: { readonly sent: number; readonly dropped: number } | null,
): VmcOutputStatus | null {
  switch (output.status) {
    case "off":
      return null;
    case "connecting":
      return { text: `VMC: connecting to bridge at ${output.url}…`, isError: false };
    case "error":
      return { text: `VMC: ${output.error}`, isError: true };
    case "connected": {
      const counts = activity ? ` · ${activity.sent} poses submitted, ${activity.dropped} dropped` : "";
      if (source.status !== "running") {
        return {
          text: `VMC: bridge connected, not sending (no source)${counts}. The receiver may keep the last finger pose.`,
          isError: false,
        };
      }
      return { text: `VMC: bridge connected${counts}`, isError: false };
    }
  }
}
