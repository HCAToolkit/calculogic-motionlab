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
  /** The path's source timeline, if it has one; comparable only within the path. */
  readonly sourceMs: number | null;
}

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
 * - "source-ended": a path ended by itself (the track ended);
 * - "failed": the camera or a path failed.
 */
export type TrialEnd = "completed" | "stopped" | "source-ended" | "failed";

export interface TrialRecord {
  readonly condition: TrialCondition;
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  readonly endedBy: TrialEnd | null;
  readonly error: string | null;
  /** Whether the page has `MediaStreamTrackProcessor`. Without it the trial runs the presentation path alone. */
  readonly trackPath: "available" | "unavailable";
  /** The basis of the presentation path's source timeline, from its first frame; null before it. */
  readonly presentationTimeline: TimestampBasis | null;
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
  readonly trackPath: "available" | "unavailable";
  readonly initialVisibility: PageVisibility;
  readonly requested: TrialRecord["requested"];
}

export class TrackDeliveryTrial {
  private phases: PhaseSpan[] = [];
  private presentation: PathArrival[] = [];
  private track: PathArrival[] = [];
  private changes: VisibilityChange[] = [];
  private negotiated: NegotiatedVideoSettings | null = null;
  private presentationTimeline: TimestampBasis | null = null;
  private operatorReturnMs: number | null = null;
  private endedAtMs: number | null = null;
  private endedBy: TrialEnd | null = null;
  private error: string | null = null;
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

  addArrival(path: DeliveryPath, arrival: PathArrival, presentationBasis?: TimestampBasis): void {
    if (this.ended) return;
    if (path === "presentation") {
      this.presentationTimeline ??= presentationBasis ?? null;
      this.presentation.push(arrival);
    } else {
      this.track.push(arrival);
    }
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

  end(atMs: number, endedBy: TrialEnd, trackCounters: ProcessorCounters | null, error?: string): void {
    if (this.ended) return;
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
      trackPath: this.start.trackPath,
      presentationTimeline: this.presentationTimeline,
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
