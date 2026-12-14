import { comparisonHandFrame, type ComparisonFrame } from "../diagnostics/filter-comparison.logic";
import { filterComparisonReport, type FilterComparisonReport } from "../diagnostics/filter-comparison.results";
import { HAND_SIDES } from "../diagnostics/hand-motion-quality.logic";
import {
  oneEuroParameterSetId,
  validateOneEuroParameters,
  type OneEuroRotationParameters,
} from "../motion/hand/filters/filtered-hand-pose.contracts";
import { HandPoseFilter } from "../motion/hand/filters/hand-pose-filter.logic";
import type { BodySide } from "../perception/observations/landmarkObservations";
import {
  recordedClipProvenance,
  replayRecordedClip,
  type OfflineAnalysisContext,
  type PreparedClip,
  type ReplayedClip,
} from "./offline-motion-quality.logic";

/**
 * Offline filter comparison of one recorded clip (issue #49; docs/ARCHITECTURE.md,
 * "Offline rotation filtering (One Euro)").
 *
 * The clip is read and solved once (replayRecordedClip, shared with the
 * motion-quality analysis); each parameter set then filters that same solved
 * sequence with a fresh HandPoseFilter, fed by the hold policy's decisions,
 * and is compared with it. Nothing here changes the unfiltered sequence. Pure:
 * the caller reads the files and writes the reports.
 */

/** At most this many parameter sets per run: each filters and measures the whole clip. */
export const MAX_PARAMETER_SETS = 50;

export interface ParameterSetReport {
  readonly parameterSetId: string;
  readonly report: FilterComparisonReport;
}

export type FilterComparisonResult =
  | { readonly ok: true; readonly reports: readonly ParameterSetReport[] }
  | { readonly ok: false; readonly error: string };

/** Throws RangeError for an empty, oversized or invalid list, or one that names a set twice (their files would collide). */
export function validateParameterSets(sets: readonly OneEuroRotationParameters[]): void {
  if (sets.length === 0) throw new RangeError("at least one parameter set is needed.");
  if (sets.length > MAX_PARAMETER_SETS) throw new RangeError(`at most ${MAX_PARAMETER_SETS} parameter sets per run.`);
  const ids = new Set<string>();
  for (const set of sets) {
    validateOneEuroParameters(set);
    const id = oneEuroParameterSetId(set);
    if (ids.has(id)) throw new RangeError(`parameter set ${id} is given more than once.`);
    ids.add(id);
  }
}

/** The solved sequence filtered with one parameter set, both versions side by side. */
export function filteredComparisonFrames(replay: ReplayedClip, parameters: OneEuroRotationParameters): ComparisonFrame[] {
  // A fresh filter per clip and set: no filter state crosses either boundary.
  const filter = new HandPoseFilter(parameters);
  return replay.frames.map(({ snapshot, missedSincePrevious, recorderSkippedSincePrevious }) => {
    const hands = {} as Record<BodySide, ComparisonFrame["hands"][BodySide]>;
    for (const side of HAND_SIDES) {
      const hand = snapshot.hands[side];
      hands[side] = comparisonHandFrame(hand, filter.update(hand.evaluation, hand.output, snapshot.timestampMs));
    }
    return { frameIndex: snapshot.frameIndex, timestampMs: snapshot.timestampMs, basis: "recorded", missedSincePrevious, recorderSkippedSincePrevious, hands };
  });
}

export function compareRecordedClipFilters(
  clip: PreparedClip,
  observationsText: string,
  parameterSets: readonly OneEuroRotationParameters[],
  context: OfflineAnalysisContext,
): FilterComparisonResult {
  validateParameterSets(parameterSets);
  const replayed = replayRecordedClip(clip, observationsText);
  if (!replayed.ok) return replayed;
  const { replay } = replayed;
  const provenance = recordedClipProvenance(clip, replay, replay.frames.length, context.sha256);
  const analysis = { mode: "offline" as const, revision: context.revision, handHold: replay.handHold };
  return {
    ok: true,
    reports: parameterSets.map((parameters) => ({
      parameterSetId: oneEuroParameterSetId(parameters),
      report: filterComparisonReport(filteredComparisonFrames(replay, parameters), { createdAt: context.createdAt, provenance, analysis, parameters }),
    })),
  };
}
