import type { FingerName } from "../motion/hand/anatomy/handAnatomy";
import type { BodySide } from "../perception/observations/landmarkObservations";
import { distribution, type Distribution } from "./distribution.logic";
import {
  DEFAULT_HAND_QUALITY_SETTINGS,
  HAND_CHANNELS,
  HAND_SIDES,
  measureHand,
  type CollectedFrame,
  type HandQualitySettings,
} from "./hand-motion-quality.logic";
import { poolMeasurements, summarizeChannel, type ChannelSummary } from "./motion-quality.logic";

/**
 * The motion-quality session report (issue #29). Derived statistics only: no
 * landmarks, no per-frame angles, no images. Self-describing: it carries its
 * settings and says what its reference path is.
 */

export const MOTION_QUALITY_REPORT_FORMAT = "calculogic-motionlab.motion-quality-report";
export const MOTION_QUALITY_REPORT_VERSION = 1;

export type MotionQualityEnd = "stopped" | "source-ended";

export interface MotionQualityReportContext {
  readonly createdAt: string;
  readonly annotation: { readonly label: string; readonly note: string };
  /** The source the session measured; null when no frame arrived. */
  readonly source: "camera" | "replay" | null;
  readonly provider: { readonly model: string; readonly delegate: string };
  /** Null while the session is still collecting. */
  readonly endedBy: MotionQualityEnd | null;
}

export interface HandQualityReport {
  readonly tracking: {
    readonly evaluations: Readonly<Record<string, number>>;
    readonly outputs: Readonly<Record<string, number>>;
    readonly degenerateReasons: Readonly<Record<string, number>>;
    readonly heldRuns: number;
    readonly heldRunMs: Distribution | null;
    readonly releases: number;
    readonly reacquisitions: number;
    readonly reacquisitionsAfterRelease: number;
    readonly reacquisitionGapMs: Distribution | null;
    /** Largest change of any joint angle across each gap. */
    readonly reacquisitionJumpDeg: Distribution | null;
  };
  readonly fit: {
    /** Per finger, PIP and DIP together: the sideways bend the hinge model discarded. */
    readonly hingeResidualDeg: Readonly<Partial<Record<FingerName, Distribution | null>>>;
    /** Per joint: share of fresh frames hyperextended past the threshold. */
    readonly hyperextendedShare: Readonly<Record<string, number | null>>;
  };
  /** Every channel of the hand pooled. */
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
  readonly source: MotionQualityReportContext["source"];
  readonly provider: MotionQualityReportContext["provider"];
  readonly settings: HandQualitySettings;
  readonly derivedReference: {
    readonly method: string;
    readonly halfWindowMs: number;
    readonly note: string;
  };
  readonly frames: {
    readonly processed: number;
    readonly intervalMs: Distribution | null;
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
  const hyperextendedShare: Record<string, number | null> = {};
  for (const [joint, counts] of Object.entries(fit.hyperextension)) hyperextendedShare[joint] = share(counts.hyperextended, counts.frames);
  return {
    tracking: {
      evaluations: tracking.evaluations,
      outputs: tracking.outputs,
      degenerateReasons: tracking.degenerateReasons,
      heldRuns: tracking.heldRunMs.length,
      heldRunMs: distribution(tracking.heldRunMs),
      releases: tracking.releases,
      reacquisitions: tracking.reacquisitions.length,
      reacquisitionsAfterRelease: tracking.reacquisitions.filter((r) => r.released).length,
      reacquisitionGapMs: distribution(tracking.reacquisitions.map((r) => r.gapMs)),
      reacquisitionJumpDeg: distribution(tracking.reacquisitions.map((r) => r.maxJumpDeg)),
    },
    fit: { hingeResidualDeg, hyperextendedShare },
    pooled: summarizeChannel(poolMeasurements(Object.values(measured.channels))),
    channels,
  };
}

export function motionQualityReport(
  frames: readonly CollectedFrame[],
  context: MotionQualityReportContext,
  settings: HandQualitySettings = DEFAULT_HAND_QUALITY_SETTINGS,
): MotionQualityReport {
  const intervals: number[] = [];
  for (let i = 1; i < frames.length; i++) intervals.push(frames[i]!.timestampMs - frames[i - 1]!.timestampMs);
  const timestampBases: Record<string, number> = {};
  for (const frame of frames) timestampBases[frame.basis] = (timestampBases[frame.basis] ?? 0) + 1;
  return {
    format: MOTION_QUALITY_REPORT_FORMAT,
    version: MOTION_QUALITY_REPORT_VERSION,
    status: context.endedBy === null ? "in-progress" : "complete",
    endedBy: context.endedBy,
    createdAt: context.createdAt,
    annotation: context.annotation,
    source: context.source,
    provider: context.provider,
    settings,
    derivedReference: {
      method: "straight-line least-squares fit through the other fresh samples of the segment, with at least one on each side",
      halfWindowMs: settings.channel.referenceHalfWindowMs,
      note: "Derived evidence, not ground truth: computed from the same observations it is compared with. A residual says how far a sample departs from its neighbours, not how far it is from the real joint angle.",
    },
    frames: {
      processed: frames.length,
      intervalMs: distribution(intervals),
      sourceMissed: frames.reduce((total, frame) => total + frame.missedSincePrevious, 0),
      timestampBases,
    },
    hands: Object.fromEntries(HAND_SIDES.map((side) => [side, handReport(frames, side, settings)])) as Record<BodySide, HandQualityReport>,
  };
}
