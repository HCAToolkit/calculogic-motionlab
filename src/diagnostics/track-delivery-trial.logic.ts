import type { NegotiatedVideoSettings, TimestampBasis } from "../capture/capturedFrame";
import type { ProcessorCounters } from "./track-frame-probe.logic";

/**
 * One trial of experiment X1 (docs/ARCHITECTURE.md, "X1 experiment page"):
 * which condition the operator ran, the phases, each path's frame arrivals,
 * the page's visibility changes and the operator's return. It owns no
 * measurement and makes no judgment: the paths report arrivals, the page
 * reports visibility, and the results module summarizes. Image-free.
 *
 * All times are on one clock, the trial's `now` (performance.now in the browser).
 */

/** The operator's condition. The page can't observe it, so it is kept apart from the page's visibility. */
export type TrialCondition = "visible" | "background-tab" | "minimized" | "covered";

export const TRIAL_CONDITIONS: readonly TrialCondition[] = ["visible", "background-tab", "minimized", "covered"];

/** "presentation": video-presentation callbacks (the production camera source). "track": direct track reads. */
export type DeliveryPath = "presentation" | "track";

export type TrialPhaseName = "warm-up" | "before" | "condition" | "after";

export type PageVisibility = "visible" | "hidden";

export interface PathArrival {
  readonly arrivalMs: number;
  /**
   * The frame's own source time, measured, never synthesized: the camera's
   * capture time on the presentation path, `VideoFrame.timestamp` on the
   * track path. Null when the frame has none. Comparable only within a path.
   */
  readonly sourceMs: number | null;
  /**
   * Presentation path only: the basis of the production source's timeline for
   * this frame (capture time, or arrival fallback when the capture time was
   * missing). Kept as provenance; that timeline isn't used for intervals.
   */
  readonly timelineBasis?: TimestampBasis;
}

/** "both": the comparison. "presentation-only": the control without a track reader. */
export type TrialPaths = "both" | "presentation-only";

export interface PhaseSpan {
  readonly name: TrialPhaseName;
  readonly startMs: number;
  /** Null while the phase runs. */
  readonly endMs: number | null;
  /** The track processor's counters when the phase ended; null where unavailable. */
  readonly trackCountersAtEnd: ProcessorCounters | null;
}

export interface VisibilityChange {
  readonly atMs: number;
  readonly state: PageVisibility;
}

/**
 * How a trial ended:
 * - "completed": its after phase elapsed;
 * - "stopped": the operator stopped it, or the page was closed;
 * - "camera-ended": the acquired camera track had ended (`readyState` "ended")
 *   when the trial observed a termination, without the trial stopping it;
 * - "path-ended": a path ended, or one path's own track ended, while the
 *   acquired track was still live;
 * - "failed": the camera or a path failed.
 *
 * Only the track's state is evidence; the physical cause (unplugging, another
 * application, revoked permission) isn't inferred. A path that stops
 * delivering without ending is a stall, not an end: the trial keeps
 * measuring it as silence. `TrialTermination` keeps the evidence.
 */
export type TrialEnd = "completed" | "stopped" | "camera-ended" | "path-ended" | "failed";

/** The trial's tracks: the one acquired from the camera, and each path's clone of it. */
export type TrialTrackRole = "acquired" | "presentation-clone" | "reader-clone";

/**
 * What the trial observed when it ended by "camera-ended" or "path-ended",
 * captured before its own cleanup stopped anything.
 */
export interface TrialTermination {
  /** "ended-event": a track's "ended" event. "path-end": a path's run ended by itself. */
  readonly observedBy: "ended-event" | "path-end";
  /** The track whose event was observed; null for a path end. */
  readonly track: TrialTrackRole | null;
  /** The path whose run ended; null for an event. */
  readonly path: DeliveryPath | null;
  /** The acquired track's `readyState` at that moment, before cleanup. */
  readonly acquiredTrackState: "live" | "ended";
}

export interface TrialRecord {
  readonly condition: TrialCondition;
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  readonly endedBy: TrialEnd | null;
  readonly error: string | null;
  /** The evidence for "camera-ended" and "path-ended"; null for any other end. */
  readonly termination: TrialTermination | null;
  readonly paths: TrialPaths;
  /** "unavailable": the page has no `MediaStreamTrackProcessor`. "excluded": the presentation-only control. */
  readonly trackPath: "available" | "unavailable" | "excluded";
  readonly requested: { readonly width: number; readonly height: number; readonly frameRate: number };
  readonly negotiated: NegotiatedVideoSettings | null;
  readonly phases: readonly PhaseSpan[];
  readonly arrivals: { readonly presentation: readonly PathArrival[]; readonly track: readonly PathArrival[] };
  readonly initialVisibility: PageVisibility;
  readonly visibilityChanges: readonly VisibilityChange[];
  /** When the operator pressed "I'm back"; null if they didn't (the visible condition continues by itself). */
  readonly operatorReturnMs: number | null;
}

export interface TrialStart {
  readonly condition: TrialCondition;
  readonly startedAtMs: number;
  readonly paths: TrialPaths;
  readonly trackPath: TrialRecord["trackPath"];
  readonly initialVisibility: PageVisibility;
  readonly requested: TrialRecord["requested"];
}

export class TrackDeliveryTrial {
  private phases: PhaseSpan[] = [];
  private presentation: PathArrival[] = [];
  private track: PathArrival[] = [];
  private changes: VisibilityChange[] = [];
  private negotiated: NegotiatedVideoSettings | null = null;
  private operatorReturnMs: number | null = null;
  private endedAtMs: number | null = null;
  private endedBy: TrialEnd | null = null;
  private error: string | null = null;
  private termination: TrialTermination | null = null;
  private lastVisibility: PageVisibility;

  constructor(private readonly start: TrialStart) {
    this.lastVisibility = start.initialVisibility;
  }

  get ended(): boolean {
    return this.endedBy !== null;
  }

  get phase(): TrialPhaseName | null {
    return this.phases.at(-1)?.name ?? null;
  }

  /** Frames so far on a path, for progress display. */
  framesOn(path: DeliveryPath): number {
    return path === "presentation" ? this.presentation.length : this.track.length;
  }

  setNegotiated(settings: NegotiatedVideoSettings | null): void {
    this.negotiated = settings;
  }

  addArrival(path: DeliveryPath, arrival: PathArrival): void {
    if (this.ended) return;
    (path === "presentation" ? this.presentation : this.track).push(arrival);
  }

  /** Records a change of `document.visibilityState`; repeats of the current state are ignored. */
  noteVisibility(state: PageVisibility, atMs: number): void {
    if (this.ended || state === this.lastVisibility) return;
    this.lastVisibility = state;
    this.changes.push({ atMs, state });
  }

  /** Ends the current phase (with the track counters at that moment) and starts the next. */
  beginPhase(name: TrialPhaseName, atMs: number, trackCounters: ProcessorCounters | null): void {
    if (this.ended) return;
    this.closePhase(atMs, trackCounters);
    this.phases.push({ name, startMs: atMs, endMs: null, trackCountersAtEnd: null });
  }

  noteOperatorReturn(atMs: number): void {
    if (!this.ended && this.operatorReturnMs === null) this.operatorReturnMs = atMs;
  }

  end(atMs: number, endedBy: TrialEnd, trackCounters: ProcessorCounters | null, error?: string, termination?: TrialTermination): void {
    if (this.ended) return;
    this.termination = termination ?? null;
    this.closePhase(atMs, trackCounters);
    this.endedAtMs = atMs;
    this.endedBy = endedBy;
    this.error = error ?? null;
  }

  get record(): TrialRecord {
    return {
      condition: this.start.condition,
      startedAtMs: this.start.startedAtMs,
      endedAtMs: this.endedAtMs,
      endedBy: this.endedBy,
      error: this.error,
      termination: this.termination,
      paths: this.start.paths,
      trackPath: this.start.trackPath,
      requested: this.start.requested,
      negotiated: this.negotiated,
      phases: [...this.phases],
      arrivals: { presentation: [...this.presentation], track: [...this.track] },
      initialVisibility: this.start.initialVisibility,
      visibilityChanges: [...this.changes],
      operatorReturnMs: this.operatorReturnMs,
    };
  }

  private closePhase(atMs: number, trackCounters: ProcessorCounters | null): void {
    const current = this.phases.at(-1);
    if (current && current.endMs === null) this.phases[this.phases.length - 1] = { ...current, endMs: atMs, trackCountersAtEnd: trackCounters };
  }
}
