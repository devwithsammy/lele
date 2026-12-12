/**
 * Measures throughput from real byte counts over a sliding window.
 * Returns null until there is enough data to say something honest.
 */
export class SpeedMeter {
  private samples: { t: number; bytes: number }[] = [];

  constructor(
    private readonly windowMs = 3000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Record the cumulative number of bytes transferred so far. */
  record(totalBytes: number): void {
    const t = this.now();
    this.samples.push({ t, bytes: totalBytes });
    const cutoff = t - this.windowMs;
    while (this.samples.length > 2 && this.samples[1]!.t <= cutoff) this.samples.shift();
  }

  /** Bytes per second, or null when fewer than 2 samples or less than 250 ms of data. */
  bytesPerSecond(): number | null {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || !last || first === last) return null;
    const elapsed = this.now() - first.t;
    if (elapsed < 250) return null;
    // Stalled transfers decay toward zero rather than freezing at the last speed.
    return Math.max(0, ((last.bytes - first.bytes) * 1000) / elapsed);
  }

  reset(): void {
    this.samples = [];
  }
}

/** Seconds remaining, or null when the speed is unknown or zero. */
export function etaSeconds(remainingBytes: number, bytesPerSecond: number | null): number | null {
  if (!bytesPerSecond || bytesPerSecond <= 0) return null;
  return Math.ceil(remainingBytes / bytesPerSecond);
}
