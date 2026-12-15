interface AttemptState {
  failures: number;
  lockedUntilMs: number;
  lastAttemptMs: number;
}

export class IpLockoutLimiter {
  private readonly store = new Map<string, AttemptState>();
  private readonly maxFailures: number;
  private readonly lockoutMs: number;
  private readonly windowMs: number;

  constructor(maxFailures = 5, lockoutMs = 30_000, windowMs = 10 * 60_000) {
    this.maxFailures = maxFailures;
    this.lockoutMs = lockoutMs;
    this.windowMs = windowMs;
  }

  public check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const entry = this.store.get(key);
    if (!entry) return { allowed: true, retryAfterSec: 0 };

    if (entry.lockedUntilMs > nowMs) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntilMs - nowMs) / 1000)),
      };
    }

    if (nowMs - entry.lastAttemptMs > this.windowMs) {
      this.store.delete(key);
      return { allowed: true, retryAfterSec: 0 };
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  public recordFailure(
    key: string,
    nowMs = Date.now()
  ): { locked: boolean; retryAfterSec: number } {
    const prev = this.store.get(key);
    const resetWindow = !prev || nowMs - prev.lastAttemptMs > this.windowMs;
    const failures = resetWindow ? 1 : prev.failures + 1;
    const lockedUntilMs = failures >= this.maxFailures ? nowMs + this.lockoutMs : 0;

    this.store.set(key, {
      failures: lockedUntilMs ? 0 : failures,
      lockedUntilMs,
      lastAttemptMs: nowMs,
    });

    if (this.store.size > 5000) {
      for (const [k, v] of this.store.entries()) {
        if (nowMs - v.lastAttemptMs > this.windowMs && v.lockedUntilMs <= nowMs) {
          this.store.delete(k);
        }
      }
    }

    return {
      locked: lockedUntilMs > 0,
      retryAfterSec: lockedUntilMs > 0 ? Math.ceil(this.lockoutMs / 1000) : 0,
    };
  }

  public reset(key: string): void {
    this.store.delete(key);
  }
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests = 300, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  public allow(key: string, nowMs = Date.now()): boolean {
    const arr = this.hits.get(key) ?? [];
    const cutoff = nowMs - this.windowMs;
    const recent = arr.filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(key, recent);

    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits.entries()) {
        if (v.length === 0 || v[v.length - 1] < cutoff) {
          this.hits.delete(k);
        }
      }
    }
    return true;
  }
}
