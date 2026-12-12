/**
 * Summary statistics of a set of samples, shared by the diagnostics reports.
 * Values keep the unit of the samples. Percentiles use the nearest rank.
 */
export interface Distribution {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** An ascending copy. A typed-array sort is numeric and much faster than a comparator sort on large pooled sets. */
function sortedCopy(samples: readonly number[]): Float64Array {
  return Float64Array.from(samples).sort();
}

/** Nearest-rank percentile, unrounded, of samples already sorted ascending. */
function rankOf(sorted: ArrayLike<number>, p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

/** Nearest-rank percentile (p in 0..1), unrounded, for calculations; null for no samples. */
export function percentile(samples: readonly number[], p: number): number | null {
  if (samples.length === 0) return null;
  return rankOf(sortedCopy(samples), p);
}

/** Null for no samples, so an empty measurement is never reported as zero. Values are rounded for reporting only. */
export function distribution(samples: readonly number[]): Distribution | null {
  if (samples.length === 0) return null;
  const sorted = sortedCopy(samples);
  return {
    count: sorted.length,
    min: round(sorted[0]!),
    p50: round(rankOf(sorted, 0.5)),
    p95: round(rankOf(sorted, 0.95)),
    max: round(sorted[sorted.length - 1]!),
    mean: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
  };
}
