import type { SourceConditions } from "../capture/capturedFrame";
import type { FingerName } from "../motion/hand/anatomy/handAnatomy";
import type { BodySide } from "../perception/observations/landmarkObservations";
import { distribution, type Distribution } from "./distribution.logic";
import {
  DEFAULT_HAND_QUALITY_SETTINGS,
  HAND_CHANNELS,
  HAND_SIDES,
  measureHand,
  type CollectedFrame,
  type CollectionLimit,
  type HandQualitySettings,
} from "./hand-motion-quality.logic";
import { poolMeasurements, summarizeChannel, validTimestamps, type ChannelSummary } from "./motion-quality.logic";

/**
 * The motion-quality session report (issue #29). Derived statistics only: no
 * landmarks, no per-frame angles, no images. Self-describing: it carries its
 * settings, its provenance and what each measurement does and doesn't establish.
 */

export const MOTION_QUALITY_REPORT_FORMAT = "calculogic-motionlab.motion-quality-report";
export const MOTION_QUALITY_REPORT_VERSION = 1;

/**
 * - stopped: the owner stopped the session;
 * - source-ended / source-failed: its source ended normally, or with an error;
 * - frame-limit: it reached its collection limit; later frames were not kept.
 */
export type MotionQualityEnd = "stopped" | "source-ended" | "source-failed" | "frame-limit";

/**
 * What produced the measured frames, captured at the session's first collected
 * frame and kept with the session. Provider options can only change while no
 * source runs, and a session never spans two sources, so it holds for every frame.
 */
export interface MotionQualityProvenance {
  readonly source: { readonly kind: "camera" | "replay"; readonly conditions: SourceConditions | null };
  readonly provider: {
    readonly model: string;
    readonly runtimeVersion: string | null;
    readonly modelSha256: string | null;
    readonly modelVerification: string | null;
  };
  readonly delegate: string;
  readonly faceBlendshapes: boolean;
}

export interface MotionQualityReportContext {
  readonly createdAt: string;
  readonly annotation: { readonly label: string; readonly note: string };
  /** Null when no frame was collected. */
  readonly provenance: MotionQualityProvenance | null;
  /** Null while the session is still collecting. */
  readonly endedBy: MotionQualityEnd | null;
  readonly limit: CollectionLimit;
}

/** What each measurement establishes, and what it doesn't. Fixed text, part of every report. */
export const MOTION_QUALITY_INTERPRETATION = {
  referenceResidualDeg:
    "Departure from a derived local reference path (see derivedReference). Not ground truth, and not necessarily tracking noise: fast deliberate movement also departs from a straight-line fit.",
  estimatedLowMotion:
    "Windows where the derived reference's slope stays under the configured speed for the configured time: estimated low motion, not verified stationary poses. channelTimeMs is per-channel elapsed time; in a pooled summary it is the sum over channels, not elapsed hand time.",
  hingeResidualDeg:
    "Departure from the solver's hinge representation (the sideways bend the PIP and DIP hinges discard). Not independently verified solver error.",
  extensionBeyondThresholdShare:
    "Share of fresh frames whose flexion is below minus the configured threshold. An excursion beyond a configured angle, not necessarily an anatomical impossibility.",
  thumbBend:
    "Unsigned rotation magnitude from the thumb's assumed rest direction. It doesn't show the swing's direction, a change of direction at the same magnitude is invisible, and near zero noise is folded upward.",
  boundaries:
    "Temporal measurements span skipped source frames and irregular intervals (counted in intervalsSpanningMissedFrames); they never span a held or absent hand (tracking discontinuity), an invalid channel value, an invalid timestamp, or a source boundary.",
  timestamps:
    "Every duration, interval, derivative and fit uses valid timestamps only (finite and later than the last valid one). Without valid timing a duration is counted as missing, never made up; counts of tracking states don't depend on timing.",
  reacquisitionJump:
    "The largest joint-angle change across a gap, over the channels with a finite value at both boundary frames; reacquisitionJumpChannels says over how many of the 19.",
} as const;

export interface HandQualityReport {
  readonly tracking: {
    readonly evaluations: Readonly<Record<string, number>>;
    readonly outputs: Readonly<Record<string, number>>;
    readonly degenerateReasons: Readonly<Record<string, number>>;
    readonly heldRuns: number;
    /** Runs with valid timing only. */
    readonly heldRunMs: Distribution | null;
    /** Held runs whose duration has no valid timing evidence: counted, not given a duration. */
    readonly heldRunsWithoutDuration: number;
    readonly releases: number;
    readonly reacquisitions: number;
    readonly reacquisitionsAfterRelease: number;
    /** Gaps with valid timestamps at both boundary frames only. */
    readonly reacquisitionGapMs: Distribution | null;
    readonly reacquisitionsWithoutGapDuration: number;
    /** Largest change of any joint angle across each gap, at its two boundary frames. */
    readonly reacquisitionJumpDeg: Distribution | null;
    /** How many of the 19 channels each measured jump was taken over, so a maximum over one channel isn't read as one over all. */
    readonly reacquisitionJumpChannels: Distribution | null;
    /** Measured jumps taken over some but not all channels. */
    readonly reacquisitionsWithPartialJump: number;
    /** Reacquisitions where no channel had a finite value at both boundary frames. */
    readonly reacquisitionsWithoutJump: number;
  };
  readonly fit: {
    readonly hingeResidualDeg: Readonly<Partial<Record<FingerName, Distribution | null>>>;
    readonly extensionBeyondThresholdShare: Readonly<Record<string, number | null>>;
  };
  /** Every channel of the hand pooled. Counts and channel-time are sums over channels. */
  readonly pooled: ChannelSummary;
  readonly channels: Readonly<Record<string, ChannelSummary>>;
}

export interface MotionQualityReport {
  readonly format: typeof MOTION_QUALITY_REPORT_FORMAT;
  readonly version: typeof MOTION_QUALITY_REPORT_VERSION;
  readonly status: "in-progress" | "complete";
  readonly endedBy: MotionQualityEnd | null;
  readonly createdAt: string;
  readonly annotation: MotionQualityReportContext["annotation"];
  readonly provenance: MotionQualityProvenance | null;
  readonly settings: HandQualitySettings;
  readonly limit: CollectionLimit & { readonly reached: boolean };
  readonly derivedReference: {
    readonly method: string;
    readonly halfWindowMs: number;
    readonly note: string;
  };
  readonly interpretation: typeof MOTION_QUALITY_INTERPRETATION;
  readonly frames: {
    readonly processed: number;
    /** Between consecutive frames that both have valid timestamps. */
    readonly intervalMs: Distribution | null;
    /** Frames whose timestamp is not finite or not after the last valid one (see validTimestamps). */
    readonly invalidTimestamps: number;
    /** Missed observation opportunities the source reported; not evidence of tracking loss. */
    readonly sourceMissed: number;
    /** Frames by the basis of their session timestamp. */
    readonly timestampBases: Readonly<Record<string, number>>;
  };
  readonly hands: Readonly<Record<BodySide, HandQualityReport>>;
}

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null);

function handReport(frames: readonly CollectedFrame[], side: BodySide, settings: HandQualitySettings): HandQualityReport {
  const measured = measureHand(frames, side, settings);
  const { tracking, fit } = measured;
  const channels: Record<string, ChannelSummary> = {};
  for (const channel of HAND_CHANNELS) channels[channel.key] = summarizeChannel(measured.channels[channel.key]!);
  const hingeResidualDeg: Partial<Record<FingerName, Distribution | null>> = {};
  for (const [finger, residuals] of Object.entries(fit.hingeResidualDeg) as [FingerName, readonly number[]][]) {
    hingeResidualDeg[finger] = distribution(residuals);
  }
  const extensionBeyondThresholdShare: Record<string, number | null> = {};
  for (const [joint, counts] of Object.entries(fit.extension)) extensionBeyondThresholdShare[joint] = share(counts.beyondThreshold, counts.frames);
  const measuredJumps = tracking.reacquisitions.filter((r) => r.maxJumpDeg !== null);
  const gaps = tracking.reacquisitions.flatMap((r) => (r.gapMs === null ? [] : [r.gapMs]));
  return {
    tracking: {
      evaluations: tracking.evaluations,
      outputs: tracking.outputs,
      degenerateReasons: tracking.degenerateReasons,
      heldRuns: tracking.heldRuns,
      heldRunMs: distribution(tracking.heldRunMs),
      heldRunsWithoutDuration: tracking.heldRuns - tracking.heldRunMs.length,
      releases: tracking.releases,
      reacquisitions: tracking.reacquisitions.length,
      reacquisitionsAfterRelease: tracking.reacquisitions.filter((r) => r.released).length,
      reacquisitionGapMs: distribution(gaps),
      reacquisitionsWithoutGapDuration: tracking.reacquisitions.length - gaps.length,
      reacquisitionJumpDeg: distribution(measuredJumps.map((r) => r.maxJumpDeg!)),
      reacquisitionJumpChannels: distribution(measuredJumps.map((r) => r.channelsMeasured)),
      reacquisitionsWithPartialJump: measuredJumps.filter((r) => r.channelsWithoutValue > 0).length,
      reacquisitionsWithoutJump: tracking.reacquisitions.length - measuredJumps.length,
    },
    fit: { hingeResidualDeg, extensionBeyondThresholdShare },
    pooled: summarizeChannel(poolMeasurements(Object.values(measured.channels))),
    channels,
  };
}

export function motionQualityReport(
  frames: readonly CollectedFrame[],
  context: MotionQualityReportContext,
  settings: HandQualitySettings = DEFAULT_HAND_QUALITY_SETTINGS,
): MotionQualityReport {
  const valid = validTimestamps(frames.map((frame) => frame.timestampMs));
  const intervals: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    if (valid[i] && valid[i - 1]) intervals.push(frames[i]!.timestampMs - frames[i - 1]!.timestampMs);
  }
  const timestampBases: Record<string, number> = {};
  for (const frame of frames) timestampBases[frame.basis] = (timestampBases[frame.basis] ?? 0) + 1;
  return {
    format: MOTION_QUALITY_REPORT_FORMAT,
    version: MOTION_QUALITY_REPORT_VERSION,
    status: context.endedBy === null ? "in-progress" : "complete",
    endedBy: context.endedBy,
    createdAt: context.createdAt,
    annotation: context.annotation,
    provenance: context.provenance,
    settings,
    limit: { ...context.limit, reached: frames.length >= context.limit.maxFrames },
    derivedReference: {
      method: "straight-line least-squares fit through the other fresh samples of the segment, with at least one on each side",
      halfWindowMs: settings.channel.referenceHalfWindowMs,
      note: "Derived evidence, not ground truth: computed from the same observations it is compared with. A residual says how far a sample departs from its neighbours, not how far it is from the real joint angle.",
    },
    interpretation: MOTION_QUALITY_INTERPRETATION,
    frames: {
      processed: frames.length,
      intervalMs: distribution(intervals),
      invalidTimestamps: valid.filter((v) => !v).length,
      sourceMissed: frames.reduce((total, frame) => total + frame.missedSincePrevious, 0),
      timestampBases,
    },
    hands: Object.fromEntries(HAND_SIDES.map((side) => [side, handReport(frames, side, settings)])) as Record<BodySide, HandQualityReport>,
  };
}
