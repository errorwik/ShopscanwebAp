import { describe, expect, it } from 'vitest';
import { hashPin, verifyPin } from '../../server/auth/crypto';
import { IpLockoutLimiter } from '../../server/auth/rateLimit';

describe('PIN hashing and lockout', () => {
  it('hashes PIN with per-user salt and verifies securely', () => {
    const { hash, salt } = hashPin('4821');
    const second = hashPin('4821');
    expect(salt).not.toBe(second.salt);
    expect(hash).not.toBe(second.hash);
    expect(verifyPin('4821', salt, hash)).toBe(true);
    expect(verifyPin('9999', salt, hash)).toBe(false);
  });

  it('locks out IP for 30 seconds after 5 failed PIN attempts', () => {
    const limiter = new IpLockoutLimiter(5, 30_000, 600_000);
    const t0 = 1_000_000;

    for (let i = 0; i < 4; i++) {
      const res = limiter.recordFailure('192.168.1.50', t0 + i * 100);
      expect(res.locked).toBe(false);
      expect(limiter.check('192.168.1.50', t0 + i * 100).allowed).toBe(true);
    }

    const fifth = limiter.recordFailure('192.168.1.50', t0 + 500);
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterSec).toBe(30);
    expect(limiter.check('192.168.1.50', t0 + 5000).allowed).toBe(false);
    expect(limiter.check('192.168.1.50', t0 + 31_000).allowed).toBe(true);
  });
});
