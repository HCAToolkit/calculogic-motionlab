import { intervals, silencesOf, type Silence } from "./delivery-silences.logic";
import { distribution, type Distribution } from "./distribution.logic";

/**
 * One window of frame arrivals, summarized (docs/ARCHITECTURE.md, "X1
 * experiment page" and "X2 experiment page"): count, rate, silences, and the
 * frames' own source times kept apart from their arrival times. Descriptive
 * only. Shared by X1 and X2; moved out of track-delivery-trial.results.ts
 * without a change in behavior.
 */

/** One arrival as a window summary reads it. */
export interface WindowArrival {
  readonly arrivalMs: number;
  /** The frame's own source time, measured, never synthesized; null when it has none. Comparable only within one path. */
  readonly sourceMs: number | null;
}

const round = (value: number) => Math.round(value * 10) / 10;

export interface PathWindowSummary {
  readonly frames: number;
  /** Frames per second over the window; null for a window of no length. */
  readonly ratePerS: number | null;
  /** True when the window has no frame: an absence, not sparse delivery. */
  readonly absent: boolean;
  readonly arrivalIntervalMs: Distribution | null;
  /**
   * Intervals between the frames' own source times, only between consecutive
   * frames that both have one. Never computed from a synthesized timeline.
   */
  readonly sourceIntervalMs: Distribution | null;
  /** Frames with and without their own source time, so source intervals can be read against coverage. */
  readonly framesWithSourceTime: number;
  readonly framesWithoutSourceTime: number;
  /** From the window's start to its first frame (the whole window when absent). */
  readonly leadingSilenceMs: number;
  /** From the window's last frame to its end (the whole window when absent). */
  readonly trailingSilenceMs: number;
  readonly longestSilenceMs: number;
  /** The five longest silences, longest first. */
  readonly longestSilences: readonly Silence[];
}

/** The arrivals of [startMs, endMs). */
export function arrivalsWithin<A extends WindowArrival>(arrivals: readonly A[], startMs: number, endMs: number): A[] {
  return arrivals.filter((a) => a.arrivalMs >= startMs && a.arrivalMs < endMs);
}

/** Source intervals between consecutive frames that both have a source time. */
function sourceIntervals(arrivals: readonly WindowArrival[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < arrivals.length; i++) {
    const previous = arrivals[i - 1]!.sourceMs;
    const current = arrivals[i]!.sourceMs;
    if (previous !== null && current !== null) out.push(current - previous);
  }
  return out;
}

export function summarizeWindow(arrivals: readonly WindowArrival[], startMs: number, endMs: number, originMs: number): PathWindowSummary {
  const inWindow = arrivalsWithin(arrivals, startMs, endMs);
  const times = inWindow.map((a) => a.arrivalMs);
  const silences = silencesOf(times, startMs, endMs, originMs);
  const durationMs = endMs - startMs;
  const longest = [...silences].sort((a, b) => b.durationMs - a.durationMs);
  return {
    frames: inWindow.length,
    ratePerS: durationMs > 0 ? round((inWindow.length * 1000) / durationMs) : null,
    absent: inWindow.length === 0,
    arrivalIntervalMs: distribution(intervals(times)),
    sourceIntervalMs: distribution(sourceIntervals(inWindow)),
    framesWithSourceTime: inWindow.filter((a) => a.sourceMs !== null).length,
    framesWithoutSourceTime: inWindow.filter((a) => a.sourceMs === null).length,
    leadingSilenceMs: silences[0]!.durationMs,
    trailingSilenceMs: silences.at(-1)!.durationMs,
    longestSilenceMs: longest[0]!.durationMs,
    longestSilences: longest.slice(0, 5),
  };
}
