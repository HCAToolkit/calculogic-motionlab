import {
  ONE_EURO_REFERENCE,
  ONE_EURO_ROTATION_ALGORITHM,
  oneEuroParameterSetId,
  type OneEuroRotationParameters,
} from "../motion/hand/filters/filtered-hand-pose.contracts";
import type { BodySide } from "../perception/observations/landmarkObservations";
import { distribution, type Distribution } from "./distribution.logic";
import {
  DEFAULT_FILTER_COMPARISON_SETTINGS,
  JOINT_KEYS,
  measureFilterComparison,
  type ChannelComparisonMeasurements,
  type ComparisonFrame,
  type FilterComparisonSettings,
  type JointRotationMeasurements,
  type WindowVariation,
} from "./filter-comparison.logic";
import { HAND_CHANNELS, HAND_SIDES, type HandTrackingMeasurements } from "./hand-motion-quality.logic";
import type { MotionQualityAnalysis, MotionQualityProvenance } from "./hand-motion-quality.results";
import { validTimestamps, type ChannelComparison } from "./motion-quality.logic";

/**
 * The filter-comparison report (issue #49): one filter parameter set against
 * the unfiltered pose, for one analysed session. Derived statistics only: no
 * landmarks, no per-frame angles or rotations, no images. A format of its
 * own: the motion-quality report (version 2) is unchanged and keeps
 * describing the unfiltered pose.
 */

export const FILTER_COMPARISON_FORMAT = "calculogic-motionlab.filter-comparison";
export const FILTER_COMPARISON_VERSION = 1;

export interface FilterComparisonContext {
  readonly createdAt: string;
  readonly provenance: MotionQualityProvenance;
  readonly analysis: MotionQualityAnalysis;
  readonly parameters: OneEuroRotationParameters;
}

/** What each measurement establishes, and what it doesn't. Fixed text, part of every report. */
export const FILTER_COMPARISON_INTERPRETATION = {
  population:
    "Fresh (solved) frames of the analysed session only. Windows, pairing and rotation steps are chosen from the unfiltered version; the filtered version never chooses its own population.",
  tracking:
    "The filter never changes tracking: equal says every frame's evaluation, degeneracy and output agree in both versions, not only their counts. A passthrough is a whole pose passed through: the first fresh pose after a reset, or one at an invalid timestamp. jointRestarts counts joints that started over alone because their step wasn't finite, in poses otherwise filtered. passthroughMaxDistanceDeg is taken over the joints that passed through, by either cause, and should be 0.",
  variation:
    "Estimated low-motion windows of the unfiltered channel (the motion-quality report's rule), measured in both versions at the same frames over the paired samples. A ratio below 1 means less variation in those windows; it does not say the remaining variation is noise, or that the removed variation was.",
  lag:
    "Lag of the filtered channel behind the unfiltered one, from segment-aware pairing (no pairing across a tracking discontinuity). Pooled values are distributions over channels, never an averaged lag; unidentifiable channels are counted by reason, not given a lag. at-search-limit means the best match is at maxLagMs: the lag is not established beyond it. peakSpeedRatio is the 95th-percentile speed of the filtered channel over the unfiltered one.",
  discontinuities:
    "Reacquisition jumps (largest channel change across a gap, at its two boundary frames; flexion by its shortest periodic difference) of each version, measured separately and paired by the gap's boundary frames. The first filtered pose after a reset equals the unfiltered one, but the filtered pose before the gap may differ, so the two jumps can differ.",
  rotations:
    "Per joint: shortest-arc angle between the filtered and unfiltered rotation of the same frame; rotation between consecutive fresh frames in each version; and the rotation each joint constraint discarded. These see changes of swing direction that the thumb's unsigned bend channel cannot.",
  periodicChannels:
    "Flexion is a signed angle in (−180°, 180°]. Same-frame differences (lag pairing) are shortest periodic differences; speeds, interpolation and window variation read values continuous within each segment (each version continues from its own previous value; the filtered version starts each segment on the unfiltered value's branch); reacquisition jumps are shortest periodic differences between the gap's boundary frames. The counts say how many values were moved by whole turns. The motion-quality report keeps measuring the scalar as it is, so its values near ±180° can differ from these; which frames are in a low-motion window is still decided on that scalar.",
  exploratory:
    "Parameter sets are exploratory starting points, not defaults or tuned values. No acceptance thresholds are applied, and clips used to explore parameters are not independent validation evidence.",
} as const;

export interface TrackingSummary {
  readonly evaluations: Readonly<Record<string, number>>;
  readonly outputs: Readonly<Record<string, number>>;
  readonly heldRuns: number;
  readonly releases: number;
  readonly reacquisitions: number;
}

export interface VariationSummary {
  readonly windows: number;
  readonly windowSamples: number;
  readonly pairedSamples: number;
  /** Paired over window samples. */
  readonly coverage: number | null;
  /** Windows with fewer than two paired samples: not measured. */
  readonly windowsUnmeasured: number;
  /** Measured windows without a ratio (unfiltered standard deviation 0). */
  readonly windowsWithoutRatio: number;
  readonly unfilteredStdDeg: Distribution | null;
  readonly filteredStdDeg: Distribution | null;
  readonly unfilteredRangeDeg: Distribution | null;
  readonly filteredRangeDeg: Distribution | null;
  readonly stdRatio: Distribution | null;
}

export interface LagSummary {
  readonly channels: number;
  readonly measured: number;
  readonly measuredLagMs: Distribution | null;
  readonly unidentifiable: Readonly<Record<"baseline-low-motion" | "insufficient-coverage" | "at-search-limit", number>>;
  readonly zeroLagMeanAbsDifferenceDeg: Distribution | null;
  readonly peakSpeedRatio: Distribution | null;
}

export interface RotationSummary {
  readonly distanceDeg: Distribution | null;
  readonly unfilteredStepDeg: Distribution | null;
  readonly filteredStepDeg: Distribution | null;
  readonly discardedDeg: Distribution | null;
}

export interface HandComparisonReport {
  readonly tracking: {
    readonly equal: boolean;
    readonly unfiltered: TrackingSummary;
    readonly filtered: TrackingSummary;
    readonly passthroughs: number;
    readonly jointRestarts: number;
    readonly passthroughMaxDistanceDeg: number | null;
  };
  readonly variation: { readonly pooled: VariationSummary; readonly channels: Readonly<Record<string, VariationSummary>> };
  readonly lag: { readonly pooled: LagSummary; readonly channels: Readonly<Record<string, ChannelComparison>> };
  readonly discontinuities: {
    readonly reacquisitions: number;
    readonly unfilteredJumpDeg: Distribution | null;
    readonly filteredJumpDeg: Distribution | null;
    /** Filtered minus unfiltered jump, for paired reacquisitions measured in both. */
    readonly jumpChangeDeg: Distribution | null;
    /** Reacquisitions of either version without one at the same boundary frames in the other. */
    readonly unpaired: number;
  };
  readonly rotations: { readonly pooled: RotationSummary; readonly joints: Readonly<Record<string, RotationSummary>> };
  readonly periodicChannels: { readonly unfilteredUnwrapped: number; readonly filteredAligned: number };
}

export interface FilterComparisonReport {
  readonly format: typeof FILTER_COMPARISON_FORMAT;
  readonly version: typeof FILTER_COMPARISON_VERSION;
  readonly createdAt: string;
  readonly provenance: MotionQualityProvenance;
  readonly analysis: MotionQualityAnalysis;
  readonly filter: {
    readonly algorithm: typeof ONE_EURO_ROTATION_ALGORITHM;
    readonly reference: typeof ONE_EURO_REFERENCE;
    readonly parameterSetId: string;
    readonly parameters: OneEuroRotationParameters;
  };
  readonly settings: FilterComparisonSettings;
  readonly interpretation: typeof FILTER_COMPARISON_INTERPRETATION;
  readonly frames: { readonly processed: number; readonly invalidTimestamps: number };
  readonly hands: Readonly<Record<BodySide, HandComparisonReport>>;
}

const round = (value: number) => Math.round(value * 100) / 100;

function trackingSummary(t: HandTrackingMeasurements): TrackingSummary {
  return { evaluations: t.evaluations, outputs: t.outputs, heldRuns: t.heldRuns, releases: t.releases, reacquisitions: t.reacquisitions.length };
}

function variationSummary(windows: readonly WindowVariation[]): VariationSummary {
  const measured = windows.filter((w) => w.unfilteredStdDeg !== null);
  const windowSamples = windows.reduce((n, w) => n + w.samples, 0);
  const pairedSamples = windows.reduce((n, w) => n + w.paired, 0);
  const pick = (key: "unfilteredStdDeg" | "filteredStdDeg" | "unfilteredRangeDeg" | "filteredRangeDeg") => distribution(measured.map((w) => w[key]!));
  const ratios = measured.flatMap((w) => (w.stdRatio === null ? [] : [w.stdRatio]));
  return {
    windows: windows.length,
    windowSamples,
    pairedSamples,
    coverage: windowSamples > 0 ? Math.round((pairedSamples / windowSamples) * 1000) / 1000 : null,
    windowsUnmeasured: windows.length - measured.length,
    windowsWithoutRatio: measured.length - ratios.length,
    unfilteredStdDeg: pick("unfilteredStdDeg"),
    filteredStdDeg: pick("filteredStdDeg"),
    unfilteredRangeDeg: pick("unfilteredRangeDeg"),
    filteredRangeDeg: pick("filteredRangeDeg"),
    stdRatio: distribution(ratios),
  };
}

function lagSummary(comparisons: readonly ChannelComparison[]): LagSummary {
  const unidentifiable = { "baseline-low-motion": 0, "insufficient-coverage": 0, "at-search-limit": 0 };
  const lags: number[] = [];
  for (const c of comparisons) {
    if (c.lag.status === "measured") lags.push(c.lag.lagMs);
    else unidentifiable[c.lag.reason]++;
  }
  return {
    channels: comparisons.length,
    measured: lags.length,
    measuredLagMs: distribution(lags),
    unidentifiable,
    zeroLagMeanAbsDifferenceDeg: distribution(comparisons.flatMap((c) => (c.zeroLag.meanAbsDifferenceDeg === null ? [] : [c.zeroLag.meanAbsDifferenceDeg]))),
    peakSpeedRatio: distribution(comparisons.flatMap((c) => (c.peakSpeedRatio === null ? [] : [c.peakSpeedRatio]))),
  };
}

function rotationSummary(joints: readonly JointRotationMeasurements[]): RotationSummary {
  const all = (key: keyof JointRotationMeasurements) => distribution(joints.flatMap((j) => j[key]));
  return { distanceDeg: all("distanceDeg"), unfilteredStepDeg: all("unfilteredStepDeg"), filteredStepDeg: all("filteredStepDeg"), discardedDeg: all("discardedDeg") };
}

function handReport(frames: readonly ComparisonFrame[], side: BodySide, settings: FilterComparisonSettings): HandComparisonReport {
  const m = measureFilterComparison(frames, side, settings);
  const channels = HAND_CHANNELS.map((c) => [c.key, m.channels[c.key]!] as const);
  const u = m.tracking.gapJumps.unfiltered;
  const f = m.tracking.gapJumps.filtered;
  const jumpChange = m.tracking.reacquisitionPairs.flatMap((p) =>
    p.unfilteredJumpDeg !== null && p.filteredJumpDeg !== null ? [p.filteredJumpDeg - p.unfilteredJumpDeg] : [],
  );
  const jumps = (list: typeof u) => distribution(list.flatMap((r) => (r.jumpDeg === null ? [] : [r.jumpDeg])));
  return {
    tracking: {
      equal: m.tracking.equal,
      unfiltered: trackingSummary(m.tracking.unfiltered),
      filtered: trackingSummary(m.tracking.filtered),
      passthroughs: m.tracking.passthroughs,
      jointRestarts: m.tracking.jointRestarts,
      passthroughMaxDistanceDeg: m.tracking.passthroughMaxDistanceDeg === null ? null : round(m.tracking.passthroughMaxDistanceDeg),
    },
    variation: {
      pooled: variationSummary(channels.flatMap(([, c]) => c.windows)),
      channels: Object.fromEntries(channels.map(([key, c]: readonly [string, ChannelComparisonMeasurements]) => [key, variationSummary(c.windows)])),
    },
    lag: {
      pooled: lagSummary(channels.map(([, c]) => c.comparison)),
      channels: Object.fromEntries(channels.map(([key, c]) => [key, c.comparison])),
    },
    discontinuities: {
      reacquisitions: u.length,
      unfilteredJumpDeg: jumps(u),
      filteredJumpDeg: jumps(f),
      jumpChangeDeg: distribution(jumpChange),
      unpaired: m.tracking.unpairedReacquisitions,
    },
    rotations: {
      pooled: rotationSummary(JOINT_KEYS.map((k) => m.rotations[k]!)),
      joints: Object.fromEntries(JOINT_KEYS.map((k) => [k, rotationSummary([m.rotations[k]!])])),
    },
    periodicChannels: m.periodicChannels,
  };
}

export function filterComparisonReport(
  frames: readonly ComparisonFrame[],
  context: FilterComparisonContext,
  settings: FilterComparisonSettings = DEFAULT_FILTER_COMPARISON_SETTINGS,
): FilterComparisonReport {
  return {
    format: FILTER_COMPARISON_FORMAT,
    version: FILTER_COMPARISON_VERSION,
    createdAt: context.createdAt,
    provenance: context.provenance,
    analysis: context.analysis,
    filter: {
      algorithm: ONE_EURO_ROTATION_ALGORITHM,
      reference: ONE_EURO_REFERENCE,
      parameterSetId: oneEuroParameterSetId(context.parameters),
      parameters: { ...context.parameters },
    },
    settings,
    interpretation: FILTER_COMPARISON_INTERPRETATION,
    frames: { processed: frames.length, invalidTimestamps: validTimestamps(frames.map((f) => f.timestampMs)).filter((v) => !v).length },
    hands: Object.fromEntries(HAND_SIDES.map((side) => [side, handReport(frames, side, settings)])) as Record<BodySide, HandComparisonReport>,
  };
}
