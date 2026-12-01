import { describe, expect, it } from 'vitest';

import {
  CONFIGURABLE_GAME_SLUGS,
  FAIR_GAMES,
  GAME_SETTING_FIELDS,
  checkStakeAgainstSettings,
  defaultGameSettings,
  describeChanges,
  diffGameSettings,
  fixedGameFacts,
  gameSettingsBounds,
  normalizeGameSettings,
  validateGameSettings,
} from '../../src/fair';
import {
  gameConfigChangeSchema,
  gameExportSchema,
  gameHistoryQuerySchema,
  gameRequestDecisionSchema,
  gameStatusRequestSchema,
} from '../../src/schemas';

describe('admin game configuration rules (ADM-G2)', () => {
  it('covers exactly the games that have certified engine rules', () => {
    expect(CONFIGURABLE_GAME_SLUGS.sort()).toEqual(Object.keys(FAIR_GAMES).sort());
  });

  it('the settings fields cannot include anything that touches odds, seeds, outcomes or payouts', () => {
    expect([...GAME_SETTING_FIELDS]).toEqual([
      'minBet',
      'maxBet',
      'tableMax',
      'enabled',
      'blockedRegions',
    ]);
    for (const f of GAME_SETTING_FIELDS) {
      expect(f).not.toMatch(/edge|rtp|odds|seed|outcome|result|payout|multiplier|crash|user|player/i);
    }
  });

  it('the engine defaults are valid and equal the published limits', () => {
    for (const slug of CONFIGURABLE_GAME_SLUGS) {
      const d = defaultGameSettings(slug);
      expect(validateGameSettings(slug, d)).toEqual([]);
      expect(d.minBet).toBe(FAIR_GAMES[slug as keyof typeof FAIR_GAMES].minBet);
      expect(d.maxBet).toBe(FAIR_GAMES[slug as keyof typeof FAIR_GAMES].maxBet);
      expect(d.enabled).toBe(true);
      expect(d.blockedRegions).toEqual([]);
    }
  });

  it('bounds are the engine hard limits (a change can only narrow them)', () => {
    expect(gameSettingsBounds('pool-dice')).toEqual({
      minBet: { min: '0.10', max: '1000.00' },
      maxBet: { min: '0.10', max: '1000.00' },
      tableMax: null,
    });
    expect(gameSettingsBounds('pool-roulette').tableMax).toEqual({ min: '0.10', max: '5000.00' });
    expect(gameSettingsBounds('twenty-one').minBet.min).toBe('1.00');
  });

  it('rejects values outside the bounds, per field', () => {
    const base = defaultGameSettings('pool-roulette');
    expect(
      validateGameSettings('pool-roulette', { ...base, maxBet: '2000.00' }).map((i) => i.field),
    ).toEqual(['maxBet']);
    expect(
      validateGameSettings('pool-roulette', { ...base, minBet: '0.05' }).map((i) => i.field),
    ).toEqual(['minBet']);
    expect(
      validateGameSettings('pool-roulette', { ...base, tableMax: '6000.00' }).map((i) => i.field),
    ).toEqual(['tableMax']);
    // table maximum below the per-spot maximum
    expect(
      validateGameSettings('pool-roulette', { ...base, maxBet: '800.00', tableMax: '500.00' }).map(
        (i) => i.field,
      ),
    ).toEqual(['tableMax']);
    // min above max
    expect(
      validateGameSettings('pool-dice', {
        ...defaultGameSettings('pool-dice'),
        minBet: '50.00',
        maxBet: '10.00',
      }).map((i) => i.field),
    ).toEqual(['minBet']);
    // Twenty-One minimum is 1.00
    expect(
      validateGameSettings('twenty-one', { ...defaultGameSettings('twenty-one'), minBet: '0.10' }),
    ).toHaveLength(1);
  });

  it('accepts narrowing inside the bounds and an explicit disable', () => {
    const next = {
      ...defaultGameSettings('pool-dice'),
      minBet: '1.00',
      maxBet: '500.00',
      enabled: false,
      blockedRegions: ['PT', 'DE'],
    };
    expect(validateGameSettings('pool-dice', next)).toEqual([]);
  });

  it('only roulette has a table maximum; amounts need exactly 2 decimals; regions are ISO codes', () => {
    const dice = defaultGameSettings('pool-dice');
    expect(validateGameSettings('pool-dice', { ...dice, tableMax: '100.00' })[0]?.field).toBe(
      'tableMax',
    );
    expect(validateGameSettings('pool-dice', { ...dice, maxBet: '10' })[0]?.message).toMatch(
      /2 decimals/,
    );
    expect(
      validateGameSettings('pool-dice', { ...dice, blockedRegions: ['Portugal'] })[0]?.field,
    ).toBe('blockedRegions');
    const roulette = defaultGameSettings('pool-roulette');
    expect(validateGameSettings('pool-roulette', { ...roulette, tableMax: null })[0]?.field).toBe(
      'tableMax',
    );
  });

  it('normalises and diffs settings (order / case / zero padding do not count as a change)', () => {
    const a = defaultGameSettings('pool-dice');
    const b = normalizeGameSettings({ ...a, maxBet: '1000', blockedRegions: ['pt', 'DE', 'PT'] });
    expect(b.maxBet).toBe('1000.00');
    expect(b.blockedRegions).toEqual(['DE', 'PT']);
    expect(diffGameSettings(a, { ...a, maxBet: '1000.0' })).toEqual([]);
    const changes = diffGameSettings(a, { ...a, maxBet: '500.00', enabled: false });
    expect(changes.map((c) => c.field)).toEqual(['maxBet', 'enabled']);
    expect(describeChanges(changes)).toBe(
      'Maximum bet 1000.00 → 500.00 · Offered to players yes → no',
    );
    expect(describeChanges([])).toBe('No change');
  });

  it('checks stakes against the configured limits (roulette per spot + per spin)', () => {
    const s = { minBet: '1.00', maxBet: '100.00', tableMax: null };
    expect(checkStakeAgainstSettings(s, '50.00')).toEqual({ ok: true });
    expect(checkStakeAgainstSettings(s, '0.50')).toEqual({
      ok: false,
      reason: 'BET_BELOW_MIN',
      limit: '1.00',
    });
    expect(checkStakeAgainstSettings(s, '100.01')).toEqual({
      ok: false,
      reason: 'BET_ABOVE_MAX',
      limit: '100.00',
    });
    const r = { minBet: '1.00', maxBet: '100.00', tableMax: '300.00' };
    expect(checkStakeAgainstSettings(r, '250.00', ['100.00', '100.00', '50.00'])).toEqual({
      ok: true,
    });
    expect(checkStakeAgainstSettings(r, '350.00', ['100.00', '100.00', '100.00', '50.00'])).toEqual(
      { ok: false, reason: 'BET_ABOVE_MAX', limit: '300.00' },
    );
    expect(checkStakeAgainstSettings(r, '120.00', ['120.00'])).toMatchObject({
      reason: 'BET_ABOVE_MAX',
      limit: '100.00',
    });
  });

  it('lists the read-only facts (house edge, rules version, randomness, payout cap)', () => {
    const facts = fixedGameFacts('vault-sweeper').map((f) => f.label);
    expect(facts).toEqual([
      'House edge / RTP',
      'Rules version',
      'Max payout per bet',
      'Randomness',
    ]);
  });
});

describe('admin games request schemas', () => {
  const settings = { ...defaultGameSettings('pool-dice') };

  it('a config change needs a reason (≥ 5) and a 6-digit code, and strips unknown fields', () => {
    const ok = gameConfigChangeSchema.safeParse({
      settings,
      baseVersion: 0,
      reason: 'Tighten the high-roller cap',
      mfaCode: '123456',
      houseEdge: '0.10',
    });
    expect(ok.success).toBe(true);
    if (ok.success) expect(Object.keys(ok.data)).not.toContain('houseEdge');
    expect(
      gameConfigChangeSchema.safeParse({ settings, baseVersion: 0, reason: 'x', mfaCode: '123456' })
        .success,
    ).toBe(false);
    expect(
      gameConfigChangeSchema.safeParse({
        settings,
        baseVersion: 0,
        reason: 'Valid reason',
        mfaCode: '12',
      }).success,
    ).toBe(false);
  });

  it('a maintenance window needs an end after its start and at most 24 h', () => {
    const base = { reason: 'Deploy certified build', mfaCode: '123456', action: 'maintenance' as const };
    const start = '2026-12-03T10:00:00Z';
    expect(gameStatusRequestSchema.safeParse({ ...base, startsAt: start }).success).toBe(false);
    expect(
      gameStatusRequestSchema.safeParse({ ...base, startsAt: start, endsAt: '2026-12-03T09:00:00Z' })
        .success,
    ).toBe(false);
    expect(
      gameStatusRequestSchema.safeParse({ ...base, startsAt: start, endsAt: '2026-12-04T11:00:00Z' })
        .success,
    ).toBe(false);
    expect(
      gameStatusRequestSchema.safeParse({ ...base, startsAt: start, endsAt: '2026-12-03T11:00:00Z' })
        .success,
    ).toBe(true);
    // pause / resume carry no window
    expect(
      gameStatusRequestSchema.safeParse({
        reason: 'Stream degraded',
        mfaCode: '123456',
        action: 'pause',
        endsAt: '2026-12-03T11:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      gameStatusRequestSchema.safeParse({
        reason: 'Stream degraded',
        mfaCode: '123456',
        action: 'pause',
      }).success,
    ).toBe(true);
  });

  it('decisions are approve / reject only, with reason + code', () => {
    expect(
      gameRequestDecisionSchema.safeParse({
        decision: 'approve',
        reason: 'Within bounds',
        mfaCode: '123456',
      }).success,
    ).toBe(true);
    expect(
      gameRequestDecisionSchema.safeParse({ decision: 'settle', reason: 'x'.repeat(10), mfaCode: '123456' })
        .success,
    ).toBe(false);
  });

  it('history and export filters are validated', () => {
    expect(gameHistoryQuerySchema.parse({ pageSize: '10', minStake: '2.00' }).pageSize).toBe(10);
    expect(gameHistoryQuerySchema.safeParse({ minStake: '2' }).success).toBe(false);
    expect(
      gameExportSchema.safeParse({ dataset: 'history', reason: 'Quarterly review' }).success,
    ).toBe(true);
    expect(gameExportSchema.safeParse({ dataset: 'bets', reason: 'Quarterly review' }).success).toBe(
      false,
    );
  });
});

describe('published edge text (fx8: nothing is called "certified")', () => {
  it('Twenty-One is an approximation with basic strategy, Pool Dice / Pinfall / Keno carry their exact RTP range', () => {
    const edge = (slug: string) => fixedGameFacts(slug).find((f) => f.label === 'House edge / RTP')!.value;
    expect(edge('twenty-one')).toMatch(/^≈ 0\.50% \/ ≈ 99\.50% \(with basic strategy/);
    expect(edge('pool-dice')).toMatch(/exact RTP 98\.98–99\.00%/);
    expect(edge('pinfall')).toMatch(/99\.016%/);
    expect(edge('pool-keno')).toMatch(/98\.65–99\.00%/);
    expect(edge('skyline')).toBe('1.00% / 99.00%');
    for (const slug of ['twenty-one', 'pool-dice', 'pinfall', 'pool-keno', 'skyline'])
      expect(edge(slug)).not.toMatch(/certif/i);
  });
});
