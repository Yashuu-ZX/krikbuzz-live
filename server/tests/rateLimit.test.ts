import { describe, expect, it } from 'vitest';
import { SlidingWindowRateLimiter } from '../src/middleware/rateLimit.js';

describe('SlidingWindowRateLimiter (5 messages / 10 seconds)', () => {
  it('allows exactly 5 requests within 10s and blocks the 6th until window rolls', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;

    for (let i = 0; i < 5; i++) {
      const r = limiter.consume('demo:user1', t0 + i * 500);
      expect(r.allowed).toBe(true);
    }

    const blocked = limiter.consume('demo:user1', t0 + 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);

    // Different user is independent
    const otherUser = limiter.consume('demo:user2', t0 + 3_000);
    expect(otherUser.allowed).toBe(true);

    // After first request expires (>10s after t0), 1 slot opens
    const allowedAgain = limiter.consume('demo:user1', t0 + 10_001);
    expect(allowedAgain.allowed).toBe(true);
  });
});
