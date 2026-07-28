/**
 * Simple in-memory fixed-window rate limiter. Adequate for a self-hosted
 * single-instance deployment; state resets on restart by design.
 */

interface Window {
  count: number;
  resetAt: number;
}

/**
 * Hard ceiling on tracked keys. Reaching it means something is cycling
 * identities faster than windows expire, so the oldest entries are evicted
 * rather than allowed to grow without bound.
 */
const MAX_KEYS = 10_000;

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
      // Capacity is enforced on INSERT: a caller cycling through unique keys
      // only ever takes this branch, so pruning solely on the repeat-hit path
      // below would never run for exactly the traffic that needs it.
      this.ensureCapacity(now);
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    w.count += 1;
    return w.count <= this.limit;
  }

  private ensureCapacity(now: number): void {
    if (this.windows.size < MAX_KEYS) return;
    this.prune(now);
    if (this.windows.size < MAX_KEYS) return;
    // Still full of live windows: evict in insertion order (oldest first)
    // until there is room. Evicting an active window can only be generous,
    // never punitive, so this degrades safely.
    const excess = this.windows.size - MAX_KEYS + 1;
    let evicted = 0;
    for (const k of this.windows.keys()) {
      this.windows.delete(k);
      if (++evicted >= excess) break;
    }
  }

  private prune(now: number): void {
    for (const [k, w] of this.windows) {
      if (w.resetAt <= now) this.windows.delete(k);
    }
  }

  /** Tracked key count — exposed for the capacity regression test. */
  get size(): number {
    return this.windows.size;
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
