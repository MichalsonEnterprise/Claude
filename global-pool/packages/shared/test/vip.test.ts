import { describe, expect, it } from 'vitest';

import {
  VIP_CREDITS_LABEL,
  VIP_CURRENCY,
  VIP_EARNING,
  VIP_LEVELS,
  VIP_LEVEL_COUNT,
  VIP_POINTS,
  VIP_REWARDS,
  VIP_SAME_FOR_EVERYONE,
  VIP_TIERS,
  VIP_TIER_KEYS,
  crossedLevels,
  levelByNumber,
  levelForPoints,
  monthPeriod,
  monthlyRewardAmount,
  periodRewardAmount,
  pointsForStake,
  rewardExpiry,
  rewardState,
  rollOff,
  statusPointsAt,
  tierForPoints,
  tierRewardRange,
  vipClaimSchema,
  vipDay,
  vipMonthKey,
  vipPointsQuerySchema,
  vipProgress,
  vipWeekStart,
  weekPeriod,
  weeklyRewardAmount,
} from '../src/vip';

describe('VIP published terms', () => {
  it('is a DEMO-credit programme', () => {
    expect(VIP_CURRENCY).toBe('DEMO');
    expect(VIP_CREDITS_LABEL).toBe('DEMO credits · no cash value');
    expect(VIP_POINTS.perCredit).toBe(1);
    expect(VIP_POINTS.windowDays).toBe(365);
    // no wagering and no expiry on any reward: nothing is lost by waiting
    expect(VIP_REWARDS.wagering).toBe('none');
    expect(VIP_REWARDS.claimWindowDays).toBeNull();
  });

  it('has 5 tiers and 29 levels that match the frames (Gold III = level 14 at 12,000)', () => {
    expect(VIP_TIER_KEYS).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
    expect(VIP_LEVEL_COUNT).toBe(29);
    expect(VIP_LEVELS.map((l) => l.level)).toEqual(Array.from({ length: 29 }, (_, i) => i + 1));
    expect(levelByNumber(14)).toMatchObject({ label: 'Gold III', minPoints: 12000, reward: '5.00' });
    expect(levelByNumber(15)).toMatchObject({ label: 'Gold IV', minPoints: 14000, reward: '8.00' });
    expect(levelByNumber(18)).toMatchObject({ label: 'Platinum I', minPoints: 20000, reward: '25.00' });
    expect(VIP_TIERS.map((t) => t.minPoints)).toEqual([0, 2500, 8000, 20000, 50000]);
  });

  it('levels are strictly increasing, inside their tier and the tier minimum is its first level', () => {
    for (let i = 1; i < VIP_LEVELS.length; i++) {
      expect(VIP_LEVELS[i]!.minPoints).toBeGreaterThan(VIP_LEVELS[i - 1]!.minPoints);
    }
    for (const t of VIP_TIERS) {
      const own = VIP_LEVELS.filter((l) => l.tier === t.tier);
      expect(own[0]!.level).toBe(t.levels[0]);
      expect(own[own.length - 1]!.level).toBe(t.levels[1]);
      expect(own[0]!.minPoints).toBe(t.minPoints);
    }
  });

  it('prints the level-up reward ranges of the benefits table', () => {
    expect(tierRewardRange('bronze')).toEqual({ min: '0.50', max: '1.50' });
    expect(tierRewardRange('silver')).toEqual({ min: '1.00', max: '1.80' });
    expect(tierRewardRange('gold')).toEqual({ min: '2.00', max: '15.00' });
    expect(tierRewardRange('platinum')).toEqual({ min: '25.00', max: '60.00' });
    expect(tierRewardRange('diamond')).toEqual({ min: '100.00', max: '500.00' });
    // level 1 is where everyone starts: no reward
    expect(levelByNumber(1)!.reward).toBeNull();
  });

  it('reward rates are published per tier and only ever rise with the tier', () => {
    const weekly = VIP_TIERS.map((t) => t.weeklyPer1000);
    expect(weekly).toEqual([null, '2.00', '4.00', '6.00', '8.00']);
    expect(VIP_TIERS.map((t) => t.monthlyPer1000)).toEqual([null, null, null, '2.00', '4.00']);
  });

  it('is clear about what does and does not earn points, and what no tier changes', () => {
    expect(VIP_EARNING.earns.length).toBeGreaterThan(0);
    expect(VIP_EARNING.never.join(' ')).toMatch(/Global Pool/);
    expect(VIP_SAME_FOR_EVERYONE.map((r) => r.key)).toEqual([
      'odds',
      'verification',
      'withdrawals',
      'rg',
    ]);
    // USDT is only named to say that Global Pool (a USDT product) earns no VIP points — nothing VIP pays or counts is USDT
    expect(JSON.stringify([VIP_EARNING.earns, VIP_SAME_FOR_EVERYONE])).not.toMatch(/USDT/);
    expect(VIP_EARNING.never.filter((s) => /USDT/.test(s))).toHaveLength(1);
  });
});

describe('points', () => {
  it('1 point per 1.00 DEMO credit, rounded DOWN per bet, never a float', () => {
    expect(pointsForStake('36.00')).toBe(36);
    expect(pointsForStake('0.99')).toBe(0);
    expect(pointsForStake('1.00')).toBe(1);
    expect(pointsForStake('1000.00')).toBe(1000);
    expect(pointsForStake('12.999999')).toBe(12);
    expect(pointsForStake('0.10')).toBe(0);
    expect(pointsForStake('0')).toBe(0);
    expect(pointsForStake('-5.00')).toBe(0);
  });

  it('status points are the rolling 365-day total', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const entries = [
      { earnedAt: '2025-11-30T11:59:59.000Z', points: 500 }, // older than 365 days: rolled off
      { earnedAt: '2025-12-01T12:00:00.000Z', points: 100 }, // exactly 365 days ago: rolled off (window is open at the start)
      { earnedAt: '2025-12-01T12:00:01.000Z', points: 200 },
      { earnedAt: '2026-12-01T12:00:00.000Z', points: 300 },
      { earnedAt: '2026-12-01T12:00:01.000Z', points: 900 }, // in the future of `now`
    ];
    expect(statusPointsAt(entries, now)).toBe(500);
  });
});

describe('levels and progress', () => {
  it('maps points to the level and tier (boundaries inclusive)', () => {
    expect(levelForPoints(0).label).toBe('Bronze I');
    expect(levelForPoints(499).level).toBe(1);
    expect(levelForPoints(500).level).toBe(2);
    expect(levelForPoints(2500).label).toBe('Silver I');
    expect(levelForPoints(7999).label).toBe('Silver VI');
    expect(levelForPoints(8000).label).toBe('Gold I');
    expect(levelForPoints(12840).label).toBe('Gold III');
    expect(levelForPoints(1_000_000).label).toBe('Diamond VI');
    expect(tierForPoints(20000)).toBe('platinum');
    expect(tierForPoints(49999)).toBe('platinum');
  });

  it('derives the progress card from one number (the Gold III frame)', () => {
    const p = vipProgress(12840);
    expect(p).toMatchObject({
      level: 14,
      levelLabel: 'Gold III',
      tier: 'gold',
      statusPoints: 12840,
      levelPercent: 42,
      tierPercent: 40,
    });
    expect(p.nextLevel).toMatchObject({ level: 15, label: 'Gold IV', pointsToGo: 1160, reward: '8.00' });
    expect(p.nextTier).toMatchObject({ tier: 'platinum', pointsToGo: 7160, minPoints: 20000 });
  });

  it('has no next level / tier at the top and clamps junk input', () => {
    const top = vipProgress(250_000);
    expect(top.nextLevel).toBeNull();
    expect(top.nextTier).toBeNull();
    expect(top.levelPercent).toBe(100);
    expect(vipProgress(-5).statusPoints).toBe(0);
    expect(vipProgress(12.9).statusPoints).toBe(12);
  });

  it('records each level exactly once, in time order, when a batch crosses several', () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 1, h));
    const crossings = crossedLevels(400, 1, [
      { at: t(1), points: 50 }, // 450: nothing
      { at: t(2), points: 600 }, // 1,050: levels 2 and 3
      { at: t(3), points: 0 }, // a zero-point entry (excluded bet) never counts
      { at: t(4), points: 1500 }, // 2,550: levels 4, 5 and Silver I (6)
    ]);
    expect(crossings.map((c) => c.level)).toEqual([2, 3, 4, 5, 6]);
    expect(crossings[0]).toMatchObject({ at: t(2), pointsAtReach: 1050 });
    expect(crossings[4]).toMatchObject({ at: t(4), pointsAtReach: 2550 });
  });

  it('never rewards a level twice: dropping a level and climbing back crosses nothing new', () => {
    // highest level already reached = 14; status fell to 11,000 (level 13) and climbs to 12,100 (level 14 again)
    expect(crossedLevels(11000, 14, [{ at: new Date(), points: 1100 }])).toEqual([]);
    // but a NEW level above the highest reached is crossed
    expect(
      crossedLevels(13900, 14, [{ at: new Date(), points: 200 }]).map((c) => c.level),
    ).toEqual([15]);
  });
});

describe('UTC periods', () => {
  it('weeks run Monday 00:00 → Monday 00:00 UTC and are calculated Monday 10:00 UTC after', () => {
    const w = weekPeriod('2026-11-18T15:00:00Z'); // a Wednesday
    expect(w.key).toBe('2026-11-16');
    expect(w.start.toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(w.calculatedAt.toISOString()).toBe('2026-11-23T10:00:00.000Z');
    expect(vipWeekStart('2026-11-23T00:00:00Z').toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(vipWeekStart('2026-11-22T23:59:59Z').toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(vipDay(new Date('2026-12-01T09:00:00Z'))).toBe('2026-12-01');
  });

  it('months run 1st → 1st UTC and are calculated on the 1st at 10:00 UTC', () => {
    const m = monthPeriod('2026-11');
    expect(m.key).toBe('2026-11');
    expect(m.start.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(m.calculatedAt.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(monthPeriod('2026-12').end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(vipMonthKey('2027-01-31T23:59:59Z')).toBe('2027-01');
  });
});

describe('rewards', () => {
  it('weekly / monthly reward = points × published rate ÷ 1,000 rounded DOWN to 0.01', () => {
    expect(weeklyRewardAmount(1326, 'gold')).toBe('5.30'); // 5.304
    expect(weeklyRewardAmount(1326, 'silver')).toBe('2.65'); // 2.652
    expect(weeklyRewardAmount(1999, 'diamond')).toBe('15.99'); // 15.992
    expect(weeklyRewardAmount(1326, 'bronze')).toBeNull(); // no weekly reward at Bronze
    expect(weeklyRewardAmount(0, 'gold')).toBeNull();
    expect(weeklyRewardAmount(1, 'silver')).toBeNull(); // rounds to 0.00
    expect(monthlyRewardAmount(5032, 'platinum')).toBe('10.06');
    expect(monthlyRewardAmount(5032, 'gold')).toBeNull();
    expect(periodRewardAmount(1000, '2.00')).toBe('2.00');
  });

  it('claim states: locked → available → claimed, and expired only with a real expiry', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const base = { availableAt: '2026-12-01T10:00:00Z', expiresAt: null, claimed: false };
    expect(rewardState(base, now)).toBe('available');
    expect(rewardState({ ...base, claimed: true }, now)).toBe('claimed');
    expect(rewardState({ ...base, availableAt: '2026-12-07T10:00:00Z' }, now)).toBe('locked');
    expect(rewardState({ ...base, expiresAt: '2026-12-02T00:00:00Z' }, now)).toBe('available');
    expect(rewardState({ ...base, expiresAt: '2026-12-01T11:00:00Z' }, now)).toBe('expired');
    // a claimed reward stays claimed whatever the dates say
    expect(rewardState({ ...base, claimed: true, expiresAt: '2026-12-01T11:00:00Z' }, now)).toBe(
      'claimed',
    );
    // the published terms carry no expiry
    expect(rewardExpiry(new Date('2026-12-01T10:00:00Z'))).toBeNull();
  });
});

describe('roll-off', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const entries = [
    { earnedAt: '2025-12-03T10:00:00Z', points: 410 }, // rolls off 3 Dec 2026
    { earnedAt: '2026-01-05T10:00:00Z', points: 1050 }, // rolls off Jan 2027
    { earnedAt: '2026-02-10T10:00:00Z', points: 920 }, // rolls off Feb 2027
    { earnedAt: '2026-11-25T10:00:00Z', points: 10460 }, // rolls off Nov 2027
  ];

  it('groups the points that leave the window by month', () => {
    const r = rollOff(entries, now, 8000);
    expect(r.pointsNow).toBe(410 + 1050 + 920 + 10460);
    expect(r.schedule.map((s) => [s.month, s.points])).toEqual([
      ['2026-12', 410],
      ['2027-01', 1050],
      ['2027-02', 920],
    ]);
  });

  it('says how long the tier holds with no further play (null when it never drops)', () => {
    // 12,840 now; minimum 8,000: 12,840 − 410 − 1,050 − 920 = 10,460 ≥ 8,000 — the tier holds as long as the big entry
    const held = rollOff(entries, now, 8000);
    expect(held.tierHeldUntil?.at).toBe('2027-11-25T10:00:00.000Z');
    expect(held.tierHeldUntil?.pointsAfter).toBe(0);
    expect(rollOff(entries, now, 10000).tierHeldUntil?.at).toBe('2027-11-25T10:00:00.000Z');
    // a tier minimum that the roll-offs cross earlier
    expect(rollOff(entries, now, 12500).tierHeldUntil).toMatchObject({
      at: '2026-12-03T10:00:00.000Z',
      pointsAfter: 12430,
    });
    // Bronze starts at 0: nothing can drop below it
    expect(rollOff(entries, now, 0).tierHeldUntil).toBeNull();
    expect(rollOff([], now, 8000).schedule).toEqual([]);
  });
});

describe('request schemas', () => {
  it('claims need an idempotency key', () => {
    expect(vipClaimSchema.safeParse({}).success).toBe(false);
    expect(vipClaimSchema.safeParse({ idempotencyKey: 'short' }).success).toBe(false);
    expect(vipClaimSchema.safeParse({ idempotencyKey: 'claim-12345678' }).success).toBe(true);
  });

  it('points query defaults and bounds', () => {
    expect(vipPointsQuerySchema.parse({})).toEqual({ filter: 'all', page: 1, pageSize: 8 });
    expect(vipPointsQuerySchema.safeParse({ filter: 'pool' }).success).toBe(false);
    expect(vipPointsQuerySchema.safeParse({ pageSize: 500 }).success).toBe(false);
    expect(vipPointsQuerySchema.parse({ filter: 'table', page: '3', pageSize: '20' })).toEqual({
      filter: 'table',
      page: 3,
      pageSize: 20,
    });
  });
});
