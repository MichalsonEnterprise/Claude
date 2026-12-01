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
