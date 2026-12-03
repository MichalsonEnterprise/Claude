import { describe, expect, it } from 'vitest';

import {
  CASHBACK,
  CASHBACK_FIRST_WEEK,
  CASHBACK_LAST_WEEK,
  DAILY_REWARD,
  MISSIONS,
  PROMO_CURRENCY,
  CASHBACK_OLDER_PAGE_SIZE,
  PROMO_TERMS_VERSION,
  RAKEBACK,
  TOURNAMENT,
  WELCOME_OFFER,
  cashbackClaimableAt,
  cashbackClaimSchema,
  cashbackOlderQuerySchema,
  cashbackOf,
  dailyState,
  exceedsWelcomeMaxBet,
  houseEdgePercentOf,
  missionClaimSchema,
  missionProgress,
  nextUtcMidnight,
  promoClaimSchema,
  promoPreferencesSchema,
  rakebackOf,
  rankStandings,
  tournamentPoints,
  tournamentPrizeOf,
  tournamentPrizeTotal,
  tournamentWindow,
  utcDay,
  wageringProgress,
  weekEndUtc,
  weekStartUtc,
  welcomeConsent,
  welcomeContribution,
  welcomeContributionPercent,
  welcomeForfeitSchema,
  welcomeOptInSchema,
  welcomeWageringRequired,
} from '../src/promotions';

const d = (iso: string) => new Date(iso);

describe('promotion terms (DEMO placeholders, one source for API + web)', () => {
  it('pays DEMO credits only', () => {
    expect(PROMO_CURRENCY).toBe('DEMO');
    expect(PROMO_TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
  });
  it('the terms version moved when the welcome consent text / tie-break changed (money#7, money#8)', () => {
    // 2026-12-01.1 stored "maximum bet 5.00"; the consent now says what is enforced: the OPENING bet
    expect(PROMO_TERMS_VERSION).toBe('2026-12-02.1');
  });
  it('daily streak sums to the published cycle total', () => {
    const total = DAILY_REWARD.streak.reduce((a, v) => a + Math.round(Number(v) * 100), 0);
    expect(total).toBe(Math.round(Number(DAILY_REWARD.cycleTotal) * 100));
    expect(DAILY_REWARD.streak).toHaveLength(7);
  });
  it('the prize tiers add up exactly to the published prize pool', () => {
    expect(tournamentPrizeTotal()).toBe(TOURNAMENT.prizePool);
    expect(tournamentPrizeOf(1)).toBe('1000.00');
    expect(tournamentPrizeOf(10)).toBe('75.00');
    expect(tournamentPrizeOf(11)).toBe('22.50');
    expect(tournamentPrizeOf(20)).toBe('22.50');
    expect(tournamentPrizeOf(21)).toBe('0.00');
    expect(tournamentPrizeOf(0)).toBe('0.00');
  });
  it('every mission is playable (no slots mission that could never progress)', () => {
    expect(MISSIONS.map((m) => m.gameSlug)).toEqual(['twenty-one', 'orbit-rush', 'pool-dice']);
    for (const m of MISSIONS) expect(houseEdgePercentOf(m.gameSlug)).not.toBeNull();
  });
  it('welcome wagering = bonus × multiple (1,500.00)', () => {
    expect(welcomeWageringRequired()).toBe('1500.00');
    expect(welcomeWageringRequired('100')).toBe('3000.00');
    expect(WELCOME_OFFER.maxBet).toBe('5.00');
  });
});

describe('UTC time helpers', () => {
  it('daily reset is the next 00:00 UTC; weeks run Monday to Monday', () => {
    expect(nextUtcMidnight(d('2026-11-30T23:59:59Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(nextUtcMidnight(d('2026-12-01T00:00:00Z')).toISOString()).toBe(
      '2026-12-02T00:00:00.000Z',
    );
    expect(utcDay(d('2026-11-30T23:59:59Z'))).toBe('2026-11-30');
    // 30 Nov 2026 is a Monday
    expect(weekStartUtc(d('2026-12-06T23:59:59Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(weekStartUtc(d('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(weekStartUtc(d('2026-11-29T23:59:59Z')).toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(weekEndUtc(d('2026-11-23T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    const w = tournamentWindow(d('2026-11-27T12:00:00Z'));
    expect(w.startsAt.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(w.endsAt.toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });
  it('cashback of a week is claimable from Monday 10:00 UTC after it', () => {
    expect(CASHBACK.claimableHourUtc).toBe(10);
    expect(cashbackClaimableAt(d('2026-11-23T00:00:00Z')).toISOString()).toBe(
      '2026-11-30T10:00:00.000Z',
    );
  });
});

describe('dailyState — claim once per UTC day, a missed day restarts the streak', () => {
  const now = d('2026-11-30T09:00:00Z');
  it('never claimed → day 1 claimable', () => {
    expect(dailyState(null, now)).toMatchObject({
      claimedToday: false,
      day: 1,
      amount: '0.50',
      streakLength: 0,
    });
  });
  it('claimed yesterday on day 3 → today is day 4 (1.50)', () => {
    expect(dailyState({ day: '2026-11-29', streakDay: 3 }, now)).toMatchObject({
      claimedToday: false,
      day: 4,
      amount: '1.50',
      streakLength: 3,
    });
  });
  it('claimed today → claimed, same day', () => {
    expect(dailyState({ day: '2026-11-30', streakDay: 4 }, now)).toMatchObject({
      claimedToday: true,
      day: 4,
      amount: '1.50',
    });
  });
  it('missed a day → back to day 1', () => {
    expect(dailyState({ day: '2026-11-28', streakDay: 6 }, now)).toMatchObject({
      day: 1,
      streakLength: 0,
    });
  });
  it('after day 7 a new cycle starts at day 1', () => {
    expect(dailyState({ day: '2026-11-29', streakDay: 7 }, now)).toMatchObject({
      day: 1,
      amount: '0.50',
      streakLength: 7,
    });
  });
  it('the day changes at 00:00 UTC exactly', () => {
    const last = { day: '2026-11-30', streakDay: 1 };
    expect(dailyState(last, d('2026-11-30T23:59:59Z')).claimedToday).toBe(true);
    expect(dailyState(last, d('2026-12-01T00:00:00Z'))).toMatchObject({
      claimedToday: false,
      day: 2,
    });
  });
});

describe('missionProgress', () => {
  const [twentyOne, , dice] = MISSIONS;
  it('counts rounds and caps at the target', () => {
    expect(missionProgress(twentyOne!, 7, '0')).toMatchObject({
      value: '7',
      target: '20',
      percent: 35,
      complete: false,
    });
    expect(missionProgress(twentyOne!, 20, '0')).toMatchObject({
      value: '20',
      percent: 100,
      complete: true,
    });
    expect(missionProgress(twentyOne!, 31, '0')).toMatchObject({ value: '20', complete: true });
  });
  it('sums wagered DEMO credits (rounded down)', () => {
    expect(missionProgress(dice!, 99, '99.999')).toMatchObject({
      value: '99.99',
      percent: 99,
      complete: false,
    });
    expect(missionProgress(dice!, 1, '100.00')).toMatchObject({ complete: true, percent: 100 });
  });
});

describe('rakeback = 5 % of the published house edge on settled wagers', () => {
  it('the Figma example: 4,960.00 wagered at the published edges', () => {
    const r = rakebackOf([
      { slug: 'orbit-rush', wagered: '1284.00' },
      { slug: 'pool-roulette', wagered: '1400.00' },
      { slug: 'pool-dice', wagered: '1276.00' },
      { slug: 'twenty-one', wagered: '1000.00' },
    ]);
    expect(r.totalWagered).toBe('4960.00');
    expect(r.lines.map((l) => l.edgeAmount)).toEqual(['12.84', '37.80', '12.76', '5.00']);
    expect(r.totalEdge).toBe('68.40');
    expect(r.amount).toBe('3.42');
    expect(RAKEBACK.sharePercent).toBe('5');
  });
  it('rounds DOWN and ignores games without a published edge', () => {
    const r = rakebackOf([
      { slug: 'orbit-rush', wagered: '19.99' },
      { slug: 'unknown-game', wagered: '1000' },
    ]);
    expect(r.amount).toBe('0.00'); // 19.99 × 1 % × 5 % = 0.009995
    expect(r.lines[1]).toMatchObject({ edgePercent: null, edgeAmount: '0.00' });
    expect(rakebackOf([{ slug: 'orbit-rush', wagered: '200' }]).amount).toBe('0.10');
  });
  it('is the same function for every player (no per-user rate argument)', () => {
    expect(rakebackOf.length).toBeLessThanOrEqual(2);
  });
});

describe('cashback = 10 % of the net loss of a week', () => {
  it('loss → 10 % rounded down; win or even week → 0', () => {
    expect(cashbackOf('1000.00', '913.60')).toEqual({ net: '-86.40', amount: '8.64' });
    expect(cashbackOf('100.00', '164.50')).toEqual({ net: '64.50', amount: '0.00' });
    expect(cashbackOf('50', '50')).toEqual({ net: '0.00', amount: '0.00' });
    expect(cashbackOf('10.09', '0')).toEqual({ net: '-10.09', amount: '1.00' });
  });
});

describe('welcome offer wagering', () => {
  it('Originals 100 %, table games 10 %, Global Pool 0 %', () => {
    expect(welcomeContributionPercent('orbit-rush')).toBe(100);
    expect(welcomeContributionPercent('pool-dice')).toBe(100);
    expect(welcomeContributionPercent('pool-roulette')).toBe(10);
    expect(welcomeContributionPercent('twenty-one')).toBe(10);
    expect(WELCOME_OFFER.contributionPercent.globalPool).toBe(0);
    expect(welcomeContribution('twenty-one', '10.00')).toBe('1.00');
    expect(welcomeContribution('orbit-rush', '10.00')).toBe('10.00');
    expect(welcomeContribution('pool-roulette', '0.10')).toBe('0.01');
  });
  it('progress, remaining and completion', () => {
    expect(wageringProgress('642.00', '1500.00')).toEqual({
      required: '1500.00',
      wagered: '642.00',
      remaining: '858.00',
      percent: '42.8',
      complete: false,
    });
    expect(wageringProgress('1500.00', '1500.00')).toMatchObject({
      complete: true,
      remaining: '0.00',
      percent: '100.0',
    });
    expect(wageringProgress('1700', '1500')).toMatchObject({
      wagered: '1500.00',
      percent: '100.0',
      complete: true,
    });
    expect(wageringProgress('0', '1500')).toMatchObject({ percent: '0.0', remaining: '1500.00' });
  });
  it('max bet 5.00: 5.00 is allowed, 5.01 is refused', () => {
    expect(exceedsWelcomeMaxBet('5.00')).toBe(false);
    expect(exceedsWelcomeMaxBet('5.01')).toBe(true);
  });
});

describe('tournament ranking', () => {
  it('ranks by points; a tie goes to whoever reached the score first, then by id', () => {
    const rows = rankStandings([
      { userId: 'c', points: 500, reachedAt: 3 },
      { userId: 'a', points: 900, reachedAt: 9 },
      { userId: 'b', points: 500, reachedAt: 2 },
      { userId: 'z', points: 0, reachedAt: 1 },
      { userId: 'd', points: 500, reachedAt: 2 },
    ]);
    expect(rows.map((r) => [r.userId, r.rank, r.prize])).toEqual([
      ['a', 1, '1000.00'],
      ['b', 2, '500.00'],
      ['d', 3, '250.00'],
      ['c', 4, '75.00'],
    ]);
  });
  it('the published tie-break: points → earlier last round → earlier first round → older account → lower id (money#8)', () => {
    expect(TOURNAMENT.tieBreak).toHaveLength(5);
    expect(TOURNAMENT.tiedPrizesSplit).toBe(false);
    const base = { points: 400, reachedAt: 100, firstAt: 50, registeredAt: 10 };
    const order = (rows: Parameters<typeof rankStandings>[0]) =>
      rankStandings(rows).map((r) => r.userId);
    // 1) the same points: the earlier LAST round wins
    expect(
      order([
        { ...base, userId: 'late', reachedAt: 101 },
        { ...base, userId: 'early', reachedAt: 99 },
      ]),
    ).toEqual(['early', 'late']);
    // 2) the same last round: the earlier FIRST round wins
    expect(
      order([
        { ...base, userId: 'b', firstAt: 60 },
        { ...base, userId: 'a', firstAt: 40 },
      ]),
    ).toEqual(['a', 'b']);
    // 3) the same first round: the OLDER account wins
    expect(
      order([
        { ...base, userId: 'a', registeredAt: 20 },
        { ...base, userId: 'z', registeredAt: 5 },
      ]),
    ).toEqual(['z', 'a']);
    // 4) everything equal: the lower id (fixed, deterministic, practically never reached)
    expect(
      order([
        { ...base, userId: 'y' },
        { ...base, userId: 'x' },
      ]),
    ).toEqual(['x', 'y']);
    // more points always beat every tie-break
    expect(
      order([
        { ...base, userId: 'tie', reachedAt: 1, firstAt: 1, registeredAt: 1 },
        { ...base, userId: 'top', points: 401, reachedAt: 999 },
      ]),
    ).toEqual(['top', 'tie']);
    // the ranks of tied players are consecutive and each pays ITS OWN place — tied prizes are not shared
    const tied = rankStandings([
      { ...base, userId: 'a', registeredAt: 1 },
      { ...base, userId: 'b', registeredAt: 2 },
      { ...base, userId: 'c', registeredAt: 3 },
      { ...base, userId: 'd', registeredAt: 4 },
    ]);
    expect(tied.map((r) => [r.rank, r.prize])).toEqual([
      [1, '1000.00'],
      [2, '500.00'],
      [3, '250.00'],
      [4, '75.00'],
    ]);
  });
  it('1 point per 1.00 wagered, rounded down', () => {
    expect(tournamentPoints('1284.99')).toBe(1284);
    expect(tournamentPoints('0.99')).toBe(0);
  });
});

describe('welcome consent — says what is enforced (money#7)', () => {
  it('the cap is the OPENING bet and the extra-stake rule is published next to it', () => {
    const text = welcomeConsent();
    expect(text).toContain(`maximum opening bet ${WELCOME_OFFER.maxBet}`);
    expect(text).not.toContain(`maximum bet ${WELCOME_OFFER.maxBet}`);
    expect(text).toContain('double or split');
    expect(WELCOME_OFFER.maxBetRule).toMatch(/opening bet/);
    expect(WELCOME_OFFER.maxBetRule).toMatch(/double or split/);
  });
});

describe('schemas — consent is never pre-checked', () => {
  const key = 'k-12345678';
  it('opt-in needs an explicit true and a terms version', () => {
    expect(
      welcomeOptInSchema.safeParse({
        accepted: false,
        termsVersion: PROMO_TERMS_VERSION,
        idempotencyKey: key,
      }).success,
    ).toBe(false);
    expect(
      welcomeOptInSchema.safeParse({ termsVersion: PROMO_TERMS_VERSION, idempotencyKey: key })
        .success,
    ).toBe(false);
    expect(
      welcomeOptInSchema.safeParse({
        accepted: true,
        termsVersion: PROMO_TERMS_VERSION,
        idempotencyKey: key,
      }).success,
    ).toBe(true);
    expect(welcomeConsent()).toContain('50.00 DEMO credits');
  });
  it('claims need an idempotency key', () => {
    expect(promoClaimSchema.safeParse({}).success).toBe(false);
    expect(promoClaimSchema.safeParse({ idempotencyKey: key }).success).toBe(true);
  });
  it('every body is STRICT: an unexpected key (a currency, a destination) is refused, never ignored (runner#11)', () => {
    for (const extra of [{ currency: 'USDT' }, { currency: 'DEMO' }, { address: '0xabc' }]) {
      expect(promoClaimSchema.safeParse({ idempotencyKey: key, ...extra }).success).toBe(false);
      expect(
        welcomeOptInSchema.safeParse({
          accepted: true,
          termsVersion: PROMO_TERMS_VERSION,
          idempotencyKey: key,
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        welcomeForfeitSchema.safeParse({ confirmed: true, idempotencyKey: key, ...extra }).success,
      ).toBe(false);
      expect(
        missionClaimSchema.safeParse({ missionKey: 'm', idempotencyKey: key, ...extra }).success,
      ).toBe(false);
      expect(
        cashbackClaimSchema.safeParse({ week: '2026-11-23', idempotencyKey: key, ...extra })
          .success,
      ).toBe(false);
      expect(promoPreferencesSchema.safeParse({ leaderboardPublic: true, ...extra }).success).toBe(
        false,
      );
    }
    // the contracts the web sends today keep working
    expect(missionClaimSchema.safeParse({ missionKey: 'm', idempotencyKey: key }).success).toBe(
      true,
    );
    expect(cashbackClaimSchema.safeParse({ week: '2026-11-23', idempotencyKey: key }).success).toBe(
      true,
    );
    expect(welcomeForfeitSchema.safeParse({ confirmed: true, idempotencyKey: key }).success).toBe(
      true,
    );
    expect(promoPreferencesSchema.safeParse({ leaderboardPublic: false }).success).toBe(true);
  });
  it('the older-cashback query is bounded', () => {
    expect(cashbackOlderQuerySchema.parse({})).toEqual({ limit: CASHBACK_OLDER_PAGE_SIZE });
    expect(cashbackOlderQuerySchema.safeParse({ limit: 27 }).success).toBe(false);
    expect(cashbackOlderQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(cashbackOlderQuerySchema.safeParse({ before: '2026-10-26', limit: '5' }).success).toBe(
      true,
    );
    expect(cashbackOlderQuerySchema.safeParse({ before: 'yesterday' }).success).toBe(false);
  });
  it('the cashback week is inside a sane window: the year-9999 overflow of verify3 money#4 is a validation error', () => {
    const claim = (week: string) =>
      cashbackClaimSchema.safeParse({ week, idempotencyKey: 'k-12345678' }).success;
    expect(claim(CASHBACK_FIRST_WEEK)).toBe(true);
    expect(claim(CASHBACK_LAST_WEEK)).toBe(true);
    for (const week of ['9999-12-27', '9999-12-20', '2100-01-04', '0001-01-07', '0000-01-03', '2024-12-30']) {
      expect(claim(week), week).toBe(false);
    }
    // the same window for the older-weeks cursor
    expect(cashbackOlderQuerySchema.safeParse({ before: CASHBACK_FIRST_WEEK }).success).toBe(true);
    expect(cashbackOlderQuerySchema.safeParse({ before: '9999-12-27' }).success).toBe(false);
    expect(cashbackOlderQuerySchema.safeParse({ before: '2024-12-30' }).success).toBe(false);
  });
});
