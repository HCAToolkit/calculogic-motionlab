import type { HandFilterState, VmcOutputState } from "../application/appState";
import { currentSelection, type HandOutputSelectionKind, type HandOutputSelectionSample } from "../application/effective-hand-output.logic";

/**
 * Status wording for live hand filtering (docs/ARCHITECTURE.md, "Output
 * boundaries and status"). It reports the configured mode and each hand's
 * selected pose, nothing further down the output path: not what the bridge
 * delivered, and never what the receiver applied. An unfiltered fallback is
 * never called filtered. A sampled selection from an earlier configuration or
 * source (another epoch) is not shown with the current configuration.
 * The connection note describes the connection now, not whether the
 * retained selection was sent.
 *
 * Null while filtering is off, so the status line is unchanged then.
 */
export function describeHandFilter(
  filter: HandFilterState,
  sample: HandOutputSelectionSample | null,
  currentEpoch: number,
  vmcOutput: VmcOutputState,
): string | null {
  if (filter.status === "off") return null;
  const selection = currentSelection(sample, currentEpoch);
  const configured = `Fingers: filter on (${filter.parameterSetId})`;
  const selected = selection
    ? `selected pose: left ${SELECTION_WORDING[selection.left]}, right ${SELECTION_WORDING[selection.right]}`
    : "no frame processed since the filter or source changed";
  const sending = vmcOutput.status === "connected" ? "" : " · VMC output currently not connected";
  return `${configured} · ${selected}${sending}`;
}

const SELECTION_WORDING: Readonly<Record<HandOutputSelectionKind, string>> = {
  unfiltered: "unfiltered",
  filtered: "filtered",
  "unfiltered-fallback": "unfiltered fallback (no filtered pose yet)",
  none: "no pose (released)",
};
