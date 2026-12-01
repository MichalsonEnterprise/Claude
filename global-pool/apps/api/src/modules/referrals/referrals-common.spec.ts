import { describe, expect, it } from 'vitest';

import {
  Hasher,
  amountOf,
  baseView,
  buildRequirements,
  matchesMasked,
  normalizeIp,
  wasExcludedAt,
  type ExclusionWindow,
} from './referrals-common';

const OK = { canRequest: true, blocked: null } as const;

describe('amountOf', () => {
  it('prints 2–6 decimals from strings, decimals and numbers', () => {
    expect(amountOf('48.6')).toBe('48.60');
    expect(amountOf({ toFixed: () => '0.010000' })).toBe('0.01');
    expect(amountOf(null)).toBe('0.00');
    expect(amountOf('0.000001')).toBe('0.000001');
    expect(amountOf(12)).toBe('12.00');
  });
});

describe('baseView', () => {
  it('always labels the view DEMO credits, no cash value', () => {
    const v = baseView(new Date('2026-12-01T00:00:00Z'), OK);
    expect(v).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      isDemo: true,
      label: 'DEMO credits · no cash value',
    });
  });
});

describe('Hasher (pseudonymous hashes)', () => {
  const h = new Hasher('a-server-secret-of-some-length-1234567890');
  it('is deterministic, different per input and never contains the raw value', () => {
    const a = h.ip('203.0.113.7');
    expect(a).toBe(h.ip('::ffff:203.0.113.7'));
    expect(a).not.toBe(h.ip('203.0.113.8'));
    expect(a).not.toContain('203');
    expect(h.device('203.0.113.7', 'UA-1')).not.toBe(h.device('203.0.113.7', 'UA-2'));
    expect(h.device('203.0.113.7', 'UA-1')).toBe(h.device('203.0.113.7', 'UA-1'));
  });
  it('depends on the server secret and ignores missing addresses', () => {
    expect(new Hasher('another-server-secret-of-some-length-12345').ip('203.0.113.7')).not.toBe(
      h.ip('203.0.113.7'),
    );
    expect(h.ip(null)).toBeNull();
    expect(h.device('', 'UA')).toBeNull();
  });
  it('normalises addresses', () => {
    expect(normalizeIp('::FFFF:1.2.3.4')).toBe('1.2.3.4');
    expect(normalizeIp(' ')).toBeNull();
    expect(normalizeIp(undefined)).toBeNull();
  });
});

describe('matchesMasked: search never matches the hidden middle of a handle', () => {
  it('matches the visible pieces only', () => {
    expect(matchesMasked('@ju•••88', 'ju')).toBe(true);
    expect(matchesMasked('@ju•••88', '88')).toBe(true);
    expect(matchesMasked('@ju•••88', '@ju')).toBe(true);
    expect(matchesMasked('@ju•••88', 'no')).toBe(false);
    expect(matchesMasked('@ju•••88', 'ju•••88')).toBe(true);
    expect(matchesMasked('@ju•••88', '')).toBe(true);
    expect(matchesMasked('@ju•••88', undefined)).toBe(true);
  });
  it('does not match the real handle behind the mask (no de-anonymising by search)', () => {
    // real handle 'juno88': 'juno' / 'uno8' are NOT visible in '@ju•••88'
    expect(matchesMasked('@ju•••88', 'juno')).toBe(false);
    expect(matchesMasked('@ju•••88', 'uno')).toBe(false);
    expect(matchesMasked('@ju•••88', 'juno88')).toBe(false);
  });
});

describe('wasExcludedAt: a break / self-exclusion at the settlement time', () => {
  const at = new Date('2026-11-27T20:02:10Z');
  const row = (p: Partial<ExclusionWindow>): ExclusionWindow => ({
    duration: '24h',
    startsAt: new Date('2026-11-27T10:00:00Z'),
    endsAt: new Date('2026-11-28T10:00:00Z'),
    reopenedAt: null,
    ...p,
  });
  it('is true inside the window and false before / after it', () => {
    expect(wasExcludedAt([row({})], at)).toBe(true);
    expect(wasExcludedAt([row({ startsAt: new Date('2026-11-27T21:00:00Z') })], at)).toBe(false);
    expect(wasExcludedAt([row({ endsAt: new Date('2026-11-27T20:00:00Z') })], at)).toBe(false);
    expect(wasExcludedAt([], at)).toBe(false);
  });
  it('an open-ended exclusion stays active', () => {
    expect(wasExcludedAt([row({ duration: 'permanent', endsAt: null })], at)).toBe(true);
  });
  it('a long self-exclusion stays active after its end until the player reopened', () => {
    const ended = {
      duration: '6m',
      startsAt: new Date('2026-01-01T00:00:00Z'),
      endsAt: new Date('2026-07-01T00:00:00Z'),
    };
    expect(wasExcludedAt([{ ...ended, reopenedAt: null }], at)).toBe(true);
    expect(wasExcludedAt([{ ...ended, reopenedAt: new Date('2026-08-01T00:00:00Z') }], at)).toBe(
      false,
    );
    expect(wasExcludedAt([{ ...ended, reopenedAt: new Date('2026-12-01T00:00:00Z') }], at)).toBe(
      true,
    );
    // a short break (24h) never needs a reopen
    expect(wasExcludedAt([{ ...ended, duration: '24h', reopenedAt: null }], at)).toBe(false);
  });
});

describe('buildRequirements', () => {
  const base = {
    available: '48.60',
    kyc: 'level_2' as const,
    twoFactorEnabled: true,
    openRequest: false,
    eligibility: OK,
  };
  it('all met', () => {
    const r = buildRequirements(base);
    expect(r.map((x) => [x.key, x.met])).toEqual([
      ['minimum', true],
      ['kyc', true],
      ['two_factor', true],
    ]);
    expect(r[0]!.label).toBe('Minimum 20.00 DEMO credits');
    expect(r[1]!.label).toBe('KYC Level 2');
  });
  it('below the minimum says how much is missing', () => {
    const r = buildRequirements({ ...base, available: '14.30' });
    expect(r[0]).toMatchObject({ met: false, detail: 'You have 14.30 (5.70 to go)' });
  });
  it('KYC level 1 and no 2FA', () => {
    const r = buildRequirements({ ...base, kyc: 'level_1', twoFactorEnabled: false });
    expect(r[1]).toMatchObject({ met: false, detail: 'You are on Level 1' });
    expect(r[2]).toMatchObject({ met: false, detail: 'Set up two-step sign-in first' });
    expect(buildRequirements({ ...base, kyc: 'none' })[1]!.detail).toBe(
      'You are on no verification yet',
    );
  });
  it('a blocked account and an open request add their own row', () => {
    const r = buildRequirements({
      ...base,
      openRequest: true,
      eligibility: {
        canRequest: false,
        blocked: { reason: 'cooling_off', endsAt: '2026-12-02T00:00:00Z' },
      },
    });
    expect(r.map((x) => x.key)).toContain('account');
    expect(r.map((x) => x.key)).toContain('open_request');
    expect(r.find((x) => x.key === 'account')!.detail).toMatch(/break/);
    expect(r.every((x) => x.met)).toBe(false);
  });
});
