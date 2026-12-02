import { describe, expect, it } from 'vitest';

import { CHAIN_VERIFY_COOLDOWN_MS, chainCheckCooldown } from './security.service';

describe('audit-chain verification cool-down (fx8 power#9 / security#5)', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  it('allows a run when there has been none, or the last one is older than the cool-down', () => {
    expect(chainCheckCooldown(null, now)).toEqual({ allowed: true, nextRunAt: null });
    const old = new Date(now.getTime() - CHAIN_VERIFY_COOLDOWN_MS - 1);
    expect(chainCheckCooldown(old, now)).toEqual({ allowed: true, nextRunAt: null });
    expect(chainCheckCooldown(new Date(now.getTime() - CHAIN_VERIFY_COOLDOWN_MS), now).allowed).toBe(true); // exactly at the boundary
  });

  it('refuses a second full recomputation inside 5 minutes and says when the next one is allowed', () => {
    const last = new Date(now.getTime() - 60_000);
    const r = chainCheckCooldown(last, now);
    expect(r.allowed).toBe(false);
    expect(r.nextRunAt?.toISOString()).toBe(new Date(last.getTime() + 5 * 60_000).toISOString());
    expect(chainCheckCooldown(new Date(now.getTime() - 1_000), now).allowed).toBe(false);
  });
});

describe('fx14 (verify3 runner#7): a result that found a break is not shown for the full cool-down', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  it('an intact result keeps the 5 minutes, a failed one only 30 seconds', () => {
    const minuteAgo = new Date(now.getTime() - 60_000);
    expect(chainCheckCooldown(minuteAgo, now, CHAIN_VERIFY_COOLDOWN_MS, true).allowed).toBe(false);
    // the SAME age with a failed result: a new run is allowed at once
    expect(chainCheckCooldown(minuteAgo, now, CHAIN_VERIFY_COOLDOWN_MS, false)).toEqual({ allowed: true, nextRunAt: null });
    const tenSecondsAgo = new Date(now.getTime() - 10_000);
    const r = chainCheckCooldown(tenSecondsAgo, now, CHAIN_VERIFY_COOLDOWN_MS, false);
    expect(r.allowed).toBe(false);
    expect(r.nextRunAt?.toISOString()).toBe(new Date(tenSecondsAgo.getTime() + 30_000).toISOString());
  });
});
