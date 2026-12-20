import type { NegotiatedVideoSettings } from "../capture/capturedFrame";
import type { ProcessorCounters } from "./track-frame-probe.logic";
import type { WorkerPath, WorkerPathRecord } from "./worker-delivery-protocol.contracts";

/**
 * One trial of experiment X2 (docs/ARCHITECTURE.md, "X2 experiment page"),
 * as the page saw it: the condition, the phases, each path's detection and
 * status changes, the clock checks, visibility and lifecycle events, the
 * operator's return, and each worker's record as it arrived. It owns no
 * measurement and makes no judgment. Image-free.
 *
 * Page times are on the page's clock (performance.now). A worker record stays
 * on its worker's clock; the results convert it with the two time origins.
 */

/** The operator's condition. The page can't observe it, so it is kept apart from the page's visibility. */
export type WorkerTrialCondition = "visible" | "minimized";

export const WORKER_TRIAL_CONDITIONS: readonly WorkerTrialCondition[] = ["visible", "minimized"];

/** Which paths the trial runs: both, or one alone as a control. */
export type PathSelection = "both" | "o2a-only" | "o2b-only";

export const PATH_SELECTIONS: readonly PathSelection[] = ["both", "o2a-only", "o2b-only"];

export function pathsOf(selection: PathSelection): readonly WorkerPath[] {
  return selection === "both" ? ["o2a", "o2b"] : selection === "o2a-only" ? ["o2a"] : ["o2b"];
}

/**
 * "starting": from camera start until every selected path has settled
 * (reading, or a recorded unsuccessful startup); "warm-up" follows. Neither
 * is measured.
 */
export type WorkerTrialPhaseName = "starting" | "warm-up" | "before" | "condition" | "after";

export type PageVisibility = "visible" | "hidden";

export type LifecycleEventType = "freeze" | "resume";

/**
 * Why a path couldn't start, by the step that failed (docs: "Feature
 * detection"). Cloning, constructing a processor, transferring and starting
 * the reader are told apart.
 * - Either path: "worker-unavailable" (no worker, or no ready report in time),
 *   "clone-failed" (cloning the camera track threw), "reader-not-started"
 *   (the worker accepted the transfer but reported neither reading nor a
 *   startup failure in time).
 * - O2a: "track-not-transferable", then in the worker "no-processor-in-worker"
 *   or "processor-construction-failed".
 * - O2b: "no-processor-on-page", "processor-construction-failed" (on the
 *   page), "stream-not-transferable", then in the worker "reader-start-failed".
 */
export type UnavailableReason =
  | "worker-unavailable"
  | "clone-failed"
  | "track-not-transferable"
  | "no-processor-in-worker"
  | "no-processor-on-page"
  | "processor-construction-failed"
  | "stream-not-transferable"
  | "reader-start-failed"
  | "reader-not-started";

/**
 * What happened to a path's frame reading, as the page learned it. Retrieving
 * the worker's record is kept apart (`PathCleanup`).
 * - "detecting": startup hasn't settled;
 * - "reading": the worker's reader started; a path still reading at the
 *   trial's end read until the end;
 * - "unavailable": startup failed (the reason says at which step);
 * - "stream-ended": the stream ended without the trial asking;
 * - "failed": reading failed after it had started.
 *
 * "unavailable", "stream-ended" and "failed" are final: nothing after them
 * changes the path's outcome.
 */
export type PathStatus = "detecting" | "reading" | "unavailable" | "stream-ended" | "failed";

export const FINAL_PATH_STATUSES: readonly PathStatus[] = ["unavailable", "stream-ended", "failed"];

export interface PathStatusChange {
  /** When the page learned it, on the page's clock: for a worker's report, when the page received it. */
  readonly atMs: number;
  /** For a worker's report: when it happened, on the worker's clock. Absent for what the page established itself. */
  readonly workerAtMs?: number;
  readonly status: PathStatus;
  readonly reason?: UnavailableReason;
  readonly error?: string;
}

/**
 * How a path's worker was released, apart from what happened to its reading:
 * - "acknowledged": asked to finish, it sent its record, then was terminated;
 * - "forced-after-timeout": asked to finish, no record came in time, terminated;
 * - "forced-on-teardown": the page was being hidden or unloaded; terminated without asking;
 * - "terminated-at-startup": it never reported ready, and was terminated then;
 * - "no-worker": the path had no worker (startup failed before one was created).
 */
export type PathCleanup = "acknowledged" | "forced-after-timeout" | "forced-on-teardown" | "terminated-at-startup" | "no-worker";

/** What detection established for a path, step by step. Null: not reached. */
export interface PathDetection {
  /** Whether the worker reported ready in time. */
  readonly workerReady: boolean | null;
  readonly processorInWorker: boolean | null;
  readonly videoFrameInWorker: boolean | null;
  /** O2b only: whether the page has `MediaStreamTrackProcessor`. */
  readonly processorOnPage: boolean | null;
  readonly cloned: boolean | null;
  /** O2b only: whether constructing the page-side processor succeeded. */
  readonly processorCreated: boolean | null;
  /** Whether the transfer (the track for O2a, the readable stream for O2b) succeeded. */
  readonly transferred: boolean | null;
  /** Whether the worker reported that its reader started. */
  readonly readerStarted: boolean | null;
  /** The failed step; null while detecting or when startup succeeded. */
  readonly reason: UnavailableReason | null;
  /** The failed step's error message, where there was one. */
  readonly error: string | null;
}

/** A page-to-worker round trip, on the page's clock, with the worker's answer on its own clock. */
export interface ClockCheck {
  readonly at: "start" | "end";
  readonly sentMs: number;
  /** Null when no answer came in time. */
  readonly receivedMs: number | null;
  readonly workerMs: number | null;
}

export interface PathTrialRecord {
  readonly path: WorkerPath;
  readonly detection: PathDetection;
  readonly statusChanges: readonly PathStatusChange[];
  /** Status reports that arrived after the path's outcome was final (for example a late "reading"); kept, never applied. */
  readonly ignoredStatusReports: readonly PathStatusChange[];
  /** Null until the release (or teardown) has dealt with the path's worker. */
  readonly cleanup: PathCleanup | null;
  /** The worker's `performance.timeOrigin`; null without a ready worker. */
  readonly workerTimeOriginMs: number | null;
  readonly clockChecks: readonly ClockCheck[];
  /** The worker's record; null when it didn't arrive (or the path never had a worker). */
  readonly workerRecord: WorkerPathRecord | null;
  /** True when a worker was asked for its record and none arrived in time. */
  readonly recordUnavailable: boolean;
}

export interface WorkerPhaseSpan {
  readonly name: WorkerTrialPhaseName;
  readonly startMs: number;
  readonly endMs: number | null;
  /** The page-side O2b processor's counters when the phase ended; null where unavailable. */
  readonly o2bPageCountersAtEnd: ProcessorCounters | null;
}

/**
 * How a trial ended:
 * - "completed": its after phase elapsed;
 * - "stopped": the operator stopped it;
 * - "page-hidden": the page fired `pagehide` (closing, navigating or entering
 *   the back-forward cache); everything was released at once, without
 *   collecting the workers' records;
 * - "camera-ended": the acquired camera track fired "ended" without the trial stopping it;
 * - "no-path-reading": no selected path was still reading (each path's status says why);
 * - "failed": the camera couldn't be acquired, or the run failed.
 *
 * Only the track's state is evidence; the physical cause isn't inferred.
 */
export type WorkerTrialEnd = "completed" | "stopped" | "page-hidden" | "camera-ended" | "no-path-reading" | "failed";

export interface WorkerTrialRecord {
  readonly condition: WorkerTrialCondition;
  readonly selection: PathSelection;
  /** The page's `performance.timeOrigin`, used only to convert worker times; never reported. */
  readonly pageTimeOriginMs: number;
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  readonly endedBy: WorkerTrialEnd | null;
  readonly error: string | null;
  readonly requested: { readonly width: number; readonly height: number; readonly frameRate: number };
  readonly negotiated: NegotiatedVideoSettings | null;
  readonly phases: readonly WorkerPhaseSpan[];
  readonly paths: readonly PathTrialRecord[];
  readonly initialVisibility: PageVisibility;
  readonly visibilityChanges: readonly { readonly atMs: number; readonly state: PageVisibility }[];
  readonly lifecycleEvents: readonly { readonly atMs: number; readonly type: LifecycleEventType }[];
  /** When the operator pressed "I'm back"; null if they didn't. */
  readonly operatorReturnMs: number | null;
}

export interface WorkerTrialStart {
  readonly condition: WorkerTrialCondition;
  readonly selection: PathSelection;
  readonly pageTimeOriginMs: number;
  readonly startedAtMs: number;
  readonly initialVisibility: PageVisibility;
  readonly requested: WorkerTrialRecord["requested"];
}

const NO_DETECTION: PathDetection = {
  workerReady: null,
  processorInWorker: null,
  videoFrameInWorker: null,
  processorOnPage: null,
  cloned: null,
  processorCreated: null,
  transferred: null,
  readerStarted: null,
  reason: null,
  error: null,
};

interface MutablePath {
  path: WorkerPath;
  detection: PathDetection;
  statusChanges: PathStatusChange[];
  ignoredStatusReports: PathStatusChange[];
  cleanup: PathCleanup | null;
  workerTimeOriginMs: number | null;
  clockChecks: ClockCheck[];
  workerRecord: WorkerPathRecord | null;
  recordUnavailable: boolean;
}

export class WorkerDeliveryTrial {
  private phases: WorkerPhaseSpan[] = [];
  private readonly paths: MutablePath[];
  private visibilityChanges: { atMs: number; state: PageVisibility }[] = [];
  private lifecycleEvents: { atMs: number; type: LifecycleEventType }[] = [];
  private negotiated: NegotiatedVideoSettings | null = null;
  private operatorReturnMs: number | null = null;
  private endedAtMs: number | null = null;
  private endedBy: WorkerTrialEnd | null = null;
  private error: string | null = null;

  constructor(private readonly start: WorkerTrialStart) {
    this.paths = pathsOf(start.selection).map((path) => ({
      path,
      detection: NO_DETECTION,
      statusChanges: [{ atMs: start.startedAtMs, status: "detecting" }],
      ignoredStatusReports: [],
      cleanup: null,
      workerTimeOriginMs: null,
      clockChecks: [],
      workerRecord: null,
      recordUnavailable: false,
    }));
  }

  get ended(): boolean {
    return this.endedBy !== null;
  }

  get phase(): WorkerTrialPhaseName | null {
    return this.phases.at(-1)?.name ?? null;
  }

  statusOf(path: WorkerPath): PathStatus | null {
    return this.find(path)?.statusChanges.at(-1)?.status ?? null;
  }

  setNegotiated(settings: NegotiatedVideoSettings | null): void {
    this.negotiated = settings;
  }

  /** Ends the running phase and begins the next. */
  beginPhase(name: WorkerTrialPhaseName, atMs: number, o2bCounters: ProcessorCounters | null): void {
    if (this.ended) return;
    this.closePhase(atMs, o2bCounters);
    this.phases.push({ name, startMs: atMs, endMs: null, o2bPageCountersAtEnd: null });
  }

  noteVisibility(state: PageVisibility, atMs: number): void {
    if (!this.ended) this.visibilityChanges.push({ atMs, state });
  }

  noteLifecycle(type: LifecycleEventType, atMs: number): void {
    if (!this.ended) this.lifecycleEvents.push({ atMs, type });
  }

  noteOperatorReturn(atMs: number): void {
    if (!this.ended && this.operatorReturnMs === null) this.operatorReturnMs = atMs;
  }

  /** Merges what a detection step established. */
  noteDetection(path: WorkerPath, found: Partial<PathDetection>): void {
    const p = this.find(path);
    if (p) p.detection = { ...p.detection, ...found };
  }

  setWorkerTimeOrigin(path: WorkerPath, originMs: number): void {
    const p = this.find(path);
    if (p) p.workerTimeOriginMs = originMs;
  }

  /**
   * A status change, applied only while the path's outcome isn't final and
   * only while the trial runs. A report that can't apply is kept as ignored,
   * so a late "reading" never reactivates a path. Returns whether it applied.
   */
  noteStatus(path: WorkerPath, change: PathStatusChange): boolean {
    const p = this.find(path);
    if (!p) return false;
    const current = p.statusChanges.at(-1)!.status;
    const applies = !this.ended && !FINAL_PATH_STATUSES.includes(current) && current !== change.status && !(change.status === "reading" && current !== "detecting");
    if (applies) p.statusChanges.push(change);
    else p.ignoredStatusReports.push(change);
    return applies;
  }

  setCleanup(path: WorkerPath, cleanup: PathCleanup): void {
    const p = this.find(path);
    if (p && p.cleanup === null) p.cleanup = cleanup;
  }

  addClockCheck(path: WorkerPath, check: ClockCheck): void {
    this.find(path)?.clockChecks.push(check);
  }

  setWorkerRecord(path: WorkerPath, record: WorkerPathRecord | null): void {
    const p = this.find(path);
    if (!p) return;
    p.workerRecord = record;
    p.recordUnavailable = record === null;
  }

  /** Ends the trial; the record stays open for the release's statuses, clock checks and worker records. */
  end(atMs: number, by: WorkerTrialEnd, o2bCounters: ProcessorCounters | null, error?: string): void {
    if (this.ended) return;
    this.closePhase(atMs, o2bCounters);
    this.endedAtMs = atMs;
    this.endedBy = by;
    this.error = error ?? null;
  }

  get record(): WorkerTrialRecord {
    return {
      condition: this.start.condition,
      selection: this.start.selection,
      pageTimeOriginMs: this.start.pageTimeOriginMs,
      startedAtMs: this.start.startedAtMs,
      endedAtMs: this.endedAtMs,
      endedBy: this.endedBy,
      error: this.error,
      requested: this.start.requested,
      negotiated: this.negotiated,
      phases: [...this.phases],
      paths: this.paths.map((p) => ({ ...p, statusChanges: [...p.statusChanges], ignoredStatusReports: [...p.ignoredStatusReports], clockChecks: [...p.clockChecks] })),
      initialVisibility: this.start.initialVisibility,
      visibilityChanges: [...this.visibilityChanges],
      lifecycleEvents: [...this.lifecycleEvents],
      operatorReturnMs: this.operatorReturnMs,
    };
  }

  private closePhase(atMs: number, o2bCounters: ProcessorCounters | null): void {
    const last = this.phases.at(-1);
    if (last && last.endMs === null) this.phases[this.phases.length - 1] = { ...last, endMs: atMs, o2bPageCountersAtEnd: o2bCounters };
  }

  private find(path: WorkerPath): MutablePath | undefined {
    return this.paths.find((p) => p.path === path);
  }
}
