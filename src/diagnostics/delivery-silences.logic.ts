/**
 * Silences of a window of arrival times, shared by the background-execution
 * experiments (docs/ARCHITECTURE.md, X1 and X5). An arrival is anything that
 * is expected to recur: a camera frame, a timer tick. Descriptive only: no
 * threshold. Offsets are from an origin the caller chooses (a trial's start),
 * in ms, rounded to 0.1 ms for reporting.
 */

const round = (value: number) => Math.round(value * 10) / 10;

/** A stretch without an arrival, inside one window. */
export interface Silence {
  /** "whole-window": no arrival at all, an absence rather than sparse delivery. */
  readonly kind: "leading" | "between" | "trailing" | "whole-window";
  readonly startOffsetMs: number;
  readonly durationMs: number;
}

/** Every silence of the window [startMs, endMs], in time order. `arrivalTimes` are inside the window and ascending. */
export function silencesOf(arrivalTimes: readonly number[], startMs: number, endMs: number, originMs: number): Silence[] {
  const offset = (ms: number) => round(ms - originMs);
  if (arrivalTimes.length === 0) return [{ kind: "whole-window", startOffsetMs: offset(startMs), durationMs: round(endMs - startMs) }];
  const silences: Silence[] = [{ kind: "leading", startOffsetMs: offset(startMs), durationMs: round(arrivalTimes[0]! - startMs) }];
  for (let i = 1; i < arrivalTimes.length; i++) {
    silences.push({ kind: "between", startOffsetMs: offset(arrivalTimes[i - 1]!), durationMs: round(arrivalTimes[i]! - arrivalTimes[i - 1]!) });
  }
  silences.push({ kind: "trailing", startOffsetMs: offset(arrivalTimes.at(-1)!), durationMs: round(endMs - arrivalTimes.at(-1)!) });
  return silences;
}

/** The intervals between consecutive values. */
export function intervals(values: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < values.length; i++) out.push(values[i]! - values[i - 1]!);
  return out;
}
