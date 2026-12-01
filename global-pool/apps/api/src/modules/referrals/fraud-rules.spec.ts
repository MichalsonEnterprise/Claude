import { describe, expect, it } from 'vitest';

import { evaluateFraudRules, type FraudContext } from './fraud-rules';

const ctx = (p: Partial<FraudContext> = {}): FraudContext => ({
  referrerUserId: 'u-referrer',
  referredUserId: 'u-new',
  referrerWallets: [],
  referredWallets: [],
  referrerIpHashes: ['ip-owner'],
  referrerDeviceHashes: ['dev-owner'],
  signupIpHash: 'ip-new',
  deviceHash: 'dev-new',
  siblings: [],
  ...p,
});

describe('evaluateFraudRules', () => {
  it('a clean sign-up produces no flag and an active referral', () => {
    expect(evaluateFraudRules(ctx())).toEqual({ flags: [], clusterMembers: [], status: 'active' });
  });

  it('self-referral blocks (voids) the referral', () => {
    const r = evaluateFraudRules(ctx({ referredUserId: 'u-referrer' }));
    expect(r.flags.map((f) => f.rule)).toEqual(['self_referral']);
    expect(r.flags[0]!.severity).toBe('block');
    expect(r.status).toBe('void');
  });

  it('a shared wallet blocks and never stores the address in the flag', () => {
    const r = evaluateFraudRules(
      ctx({
        referrerWallets: ['0xAbC0000000000000000000000000000000000001'],
        referredWallets: ['0xabc0000000000000000000000000000000000001', '0x2'],
      }),
    );
    expect(r.status).toBe('void');
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toMatchObject({
      rule: 'shared_wallet',
      severity: 'block',
      details: { matches: 1 },
    });
    expect(JSON.stringify(r.flags)).not.toContain('0xabc');
  });

  it('the same network address as the code owner holds the referral for review', () => {
    const r = evaluateFraudRules(ctx({ signupIpHash: 'ip-owner' }));
    expect(r.flags.map((f) => f.rule)).toEqual(['shared_ip']);
    expect(r.status).toBe('under_review');
  });

  it('a sign-up cluster from one address (3 incl. the new one) is flagged and the other members are reported', () => {
    const siblings = [
      { userId: 'a', signupIpHash: 'ip-new', deviceHash: 'd-a' },
      { userId: 'b', signupIpHash: 'ip-new', deviceHash: 'd-b' },
      { userId: 'c', signupIpHash: 'ip-else', deviceHash: 'd-c' },
    ];
    const r = evaluateFraudRules(ctx({ siblings }));
    expect(r.flags.map((f) => f.rule)).toContain('ip_cluster');
    expect(r.clusterMembers.sort()).toEqual(['a', 'b']);
    expect(r.status).toBe('under_review');
    // two sign-ups from one address are below the published threshold
    expect(evaluateFraudRules(ctx({ siblings: siblings.slice(0, 1) })).flags).toEqual([]);
  });

  it('the same device as the code owner or another invited account is a duplicate device', () => {
    expect(evaluateFraudRules(ctx({ deviceHash: 'dev-owner' })).flags.map((f) => f.rule)).toEqual([
      'duplicate_device',
    ]);
    const sib = [{ userId: 'a', signupIpHash: 'x', deviceHash: 'dev-new' }];
    const r = evaluateFraudRules(ctx({ siblings: sib }));
    expect(r.flags).toEqual([
      expect.objectContaining({
        rule: 'duplicate_device',
        details: { with: 'other_invited_account' },
      }),
    ]);
  });

  it('a block rule wins over a review rule', () => {
    const r = evaluateFraudRules(ctx({ referredUserId: 'u-referrer', signupIpHash: 'ip-owner' }));
    expect(r.flags.map((f) => f.rule).sort()).toEqual(['self_referral', 'shared_ip']);
    expect(r.status).toBe('void');
  });

  it('missing hashes never raise a flag by accident', () => {
    const r = evaluateFraudRules(
      ctx({ signupIpHash: null, deviceHash: null, referrerIpHashes: [], referrerDeviceHashes: [] }),
    );
    expect(r.flags).toEqual([]);
  });
});
