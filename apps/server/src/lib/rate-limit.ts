/**
 * Simple in-memory fixed-window rate limiter. Adequate for a self-hosted
 * single-instance deployment; state resets on restart by design.
 */

interface Window {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number
  ) {}

  /** Returns true when the request is allowed. */
  hit(key: string): boolean {
    const now = Date.now();
    const w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    w.count += 1;
    if (this.windows.size > 10_000) this.prune(now);
    return w.count <= this.limit;
  }

  private prune(now: number): void {
    for (const [k, w] of this.windows) {
      if (w.resetAt <= now) this.windows.delete(k);
    }
  }

  reset(): void {
    this.windows.clear();
  }
}

export const limiters = {
  login: new RateLimiter(10, 5 * 60 * 1000),
  capture: new RateLimiter(120, 60 * 1000),
  remoteFetch: new RateLimiter(30, 60 * 1000),
  importExport: new RateLimiter(10, 60 * 1000),
  translate: new RateLimiter(60, 60 * 1000),
};

/** Test isolation only: clears all rate-limit windows between test apps. */
export function resetRateLimiters(): void {
  for (const l of Object.values(limiters)) l.reset();
}
