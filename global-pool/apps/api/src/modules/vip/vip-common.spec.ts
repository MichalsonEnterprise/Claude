import { VIP_TERMS_VERSION, levelByNumber, vipProgress } from '@gp/shared/vip';
import { describe, expect, it } from 'vitest';

import { SEED_TOTAL, WEEKLY_POINTS, seedEntries } from '../../../prisma/seed-vip';
import { amountOf, baseView, gameName, iso, rewardView, type RewardRow } from './vip-common';

const NOW = new Date('2026-12-01T12:00:00.000Z');

const row = (over: Partial<RewardRow> = {}): RewardRow => ({
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'weekly',
  periodKey: '2026-11-23',
  tier: 'gold',
  level: null,
  basisPoints: 1326,
  amount: '5.300000',
  availableAt: new Date('2026-11-30T10:00:00.000Z'),
  expiresAt: null,
  source: 'earned',
  claim: null,
  ...over,
});

describe('reward views', () => {
  it('words a weekly reward and derives its claim state from the dates and the claim', () => {
    expect(rewardView(row(), NOW)).toMatchObject({
      kind: 'weekly',
      title: 'Weekly reward — Gold',
      detail: 'Your play Mon 23 – Sun 29 Nov 2026',
      amount: '5.30',
      basisPoints: 1326,
      state: 'available',
      expiresAt: null,
      claimedAt: null,
      credited: false,
      source: 'earned',
    });
    const claimed = rewardView(
      row({ claim: { claimedAt: new Date('2026-12-01T09:00:00Z'), grantKey: 'vip:r1' } }),
      NOW,
    );
    expect(claimed).toMatchObject({
      state: 'claimed',
      claimedAt: '2026-12-01T09:00:00.000Z',
      credited: true,
    });
  });

  it('`credited` follows the booked grant, never the reward source (runner#5)', () => {
    const at = new Date('2026-12-01T09:00:00Z');
    // a seeded persona reward that the player really claimed afterwards: a grant was booked → credited
    expect(
      rewardView(row({ source: 'demo_seed', claim: { claimedAt: at, grantKey: 'vip:r1' } }), NOW),
    ).toMatchObject({ source: 'demo_seed', state: 'claimed', credited: true });
    // seeded persona history that was marked claimed without a credit (grant key null) → nothing credited
    expect(
      rewardView(row({ source: 'demo_seed', claim: { claimedAt: at, grantKey: null } }), NOW),
    ).toMatchObject({ source: 'demo_seed', state: 'claimed', credited: false });
    // an unclaimed reward credits nothing, whatever its source
    expect(rewardView(row({ source: 'demo_seed' }), NOW)).toMatchObject({ credited: false });
    expect(rewardView(row({ source: 'earned' }), NOW)).toMatchObject({ credited: false });
  });

  it('locked before it is available, expired only with a real expiry, level-ups word the level', () => {
    expect(rewardView(row({ availableAt: new Date('2026-12-07T10:00:00Z') }), NOW).state).toBe('locked');
    expect(rewardView(row({ expiresAt: new Date('2026-12-01T11:00:00Z') }), NOW)).toMatchObject({
      state: 'expired',
      expiresAt: '2026-12-01T11:00:00.000Z',
    });
    expect(rewardView(row({ expiresAt: new Date('2026-12-02T11:00:00Z') }), NOW).state).toBe('available');
    expect(
      rewardView(row({ kind: 'level_up', level: 14, periodKey: 'level:14', basisPoints: null, amount: '5' }), NOW),
    ).toMatchObject({ title: 'Level-up — Gold III (Level 14)', amount: '5.00', basisPoints: null });
    expect(rewardView(row({ source: 'demo_seed' }), NOW).source).toBe('demo_seed');
  });
});

describe('helpers', () => {
  it('formats amounts with 2–6 decimals and never as a float', () => {
    expect(amountOf('5')).toBe('5.00');
    expect(amountOf({ toFixed: () => '0.500000' })).toBe('0.50');
    expect(amountOf('19.603960')).toBe('19.60396');
    expect(iso(null)).toBeNull();
    expect(gameName('orbit-rush')).toBe('Orbit Rush');
    expect(gameName('unknown-game')).toBe('unknown-game');
  });

  it('every view starts from the same DEMO base (no cash value)', () => {
    expect(baseView(NOW, '1000.00', { canClaim: true, blocked: null })).toEqual({
      currency: 'DEMO',
      label: 'DEMO credits · no cash value',
      cashValue: false,
      isDemo: true,
      serverTime: '2026-12-01T12:00:00.000Z',
      termsVersion: VIP_TERMS_VERSION,
      playBalance: '1000.00',
      eligibility: { canClaim: true, blocked: null },
    });
  });
});

describe('the DEMO seed (history of the @nova.k persona)', () => {
  it('totals the 12,840 points of the frames — Gold III, level 14, 1,160 to Gold IV', () => {
    expect(WEEKLY_POINTS.reduce((a, b) => a + b, 0)).toBe(12840);
    expect(SEED_TOTAL).toBe(12840);
    const p = vipProgress(SEED_TOTAL);
    expect(p).toMatchObject({ levelLabel: 'Gold III', level: 14 });
    expect(p.nextLevel?.pointsToGo).toBe(1160);
    expect(levelByNumber(14)?.reward).toBe('5.00');
  });

  it('is a pure function of the seed time: same rows twice, never in the future, whole points', () => {
    const a = seedEntries(NOW);
    const b = seedEntries(NOW);
    expect(a).toEqual(b);
    expect(a.reduce((s, e) => s + e.points, 0)).toBe(12840);
    expect(a.every((e) => Number.isInteger(e.points) && e.points > 0)).toBe(true);
    expect(a.every((e) => e.at.getTime() <= NOW.getTime())).toBe(true);
    expect(new Set(a.map((e) => e.sourceId)).size).toBe(a.length);
    // even right after Monday 00:00 UTC the running week's entries are not in the future
    const early = seedEntries(new Date('2026-12-07T00:10:00Z'));
    expect(early.every((e) => e.at.getTime() <= new Date('2026-12-07T00:10:00Z').getTime())).toBe(true);
  });
});
