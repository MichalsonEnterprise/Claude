import { describe, expect, it } from 'vitest';

import { newBetSlug, normalisePath } from './game-region.guard';
import { resolveStatus } from './game-config.service';
import { netOf, resultLabel } from './result-labels';
import {
  MIN_BETS_FOR_CHECK,
  addAggregates,
  changePercent,
  deviationPp,
  ggr,
  proportionCheck,
  realisedEdgePercent,
  toleranceCheck,
  uniformityCheck,
  type Aggregate,
} from './stats-math';
import { edgeDisplay, fixedTiming, titleState, toTitle } from './titles';

const agg = (
  bets: number,
  stake: string,
  payout: string,
  extra: Partial<Aggregate> = {},
): Aggregate => ({
  bets,
  stake,
  payout,
  payout2: '0',
  payoutStake: '0',
  stake2: '0',
  ...extra,
});

describe('statistics maths (decimal only)', () => {
  it('GGR, realised edge, deviation and change are exact decimals', () => {
    const a = agg(100, '1000.00', '985.40');
    expect(ggr(a)).toBe('14.6');
    expect(realisedEdgePercent(a)).toBe('1.46');
    expect(deviationPp('1.46', '1.00')).toBe('0.46');
    expect(deviationPp('0.97', '1.00')).toBe('-0.03');
    expect(deviationPp(null, '1.00')).toBeNull();
    expect(realisedEdgePercent(agg(0, '0', '0'))).toBeNull();
    expect(changePercent('120', '100')).toBe('20.0');
    expect(changePercent('50', '100')).toBe('-50.0');
    expect(changePercent('50', '0')).toBeNull();
    expect(addAggregates(a, agg(1, '10.00', '5.00')).stake).toBe('1010');
  });

  it('a z-test against the certified RTP: in tolerance, review, or not enough data', () => {
    // 1,000 bets of 10.00; certified RTP 99 %. Each bet pays 0 or 19.80 (win chance 50 %).
    // Σp = 500 wins × 19.80 = 9,900 (exactly the expected 9,900) → z = 0.
    const exact: Aggregate = {
      bets: 1000,
      stake: '10000.00',
      payout: '9900.00',
      payout2: '196020',
      payoutStake: '99000',
      stake2: '100000',
    };
    const ok = toleranceCheck(exact, '99.00');
    expect(ok.state).toBe('in_tolerance');
    expect(ok.z).toBe('0.00');
    // 800 wins instead of 500: payout 15,840 on 10,000 staked — impossible under the certified maths → review
    const hot: Aggregate = {
      ...exact,
      payout: '15840.00',
      payout2: '313632',
      payoutStake: '158400',
    };
    expect(toleranceCheck(hot, '99.00').state).toBe('review');
    expect(toleranceCheck(agg(MIN_BETS_FOR_CHECK - 1, '100', '90'), '99.00')).toEqual({
      state: 'insufficient',
      z: null,
    });
  });

  it('χ² uniformity of dice bins: flat counts pass, a skew is flagged, small samples are not judged', () => {
    const flat = Array.from({ length: 20 }, () => 50);
    const ok = uniformityCheck(flat);
    expect(ok).toMatchObject({
      n: 1000,
      bins: 20,
      df: 19,
      expected: '50.0',
      chi2: '0.00',
      state: 'in_tolerance',
    });
    const skew = [...flat];
    skew[0] = 120;
    skew[1] = 0;
    expect(uniformityCheck(skew).state).toBe('review');
    expect(
      uniformityCheck([3, 4, 5, 6, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 2]).state,
    ).toBe('insufficient');
  });

  it('share of crash rounds reaching 2.00× against 49.50 %', () => {
    expect(proportionCheck(495, 1000, '49.50')).toEqual({ state: 'in_tolerance', z: '0.00' });
    expect(proportionCheck(650, 1000, '49.50').state).toBe('review');
    expect(proportionCheck(10, 20, '49.50').state).toBe('insufficient');
  });
});

describe('status in force (append-only events)', () => {
  const at = (iso: string) => new Date(iso);
  const ev = (state: string, startsAt: string, endsAt: string | null, n: number) => ({
    state,
    startsAt: at(startsAt),
    endsAt: endsAt ? at(endsAt) : null,
    refNumber: n,
    publicMessage: null,
    createdAt: at(startsAt),
  });
  const now = at('2026-12-03T12:00:00Z');

  it('no events = live', () => {
    expect(resolveStatus([], now)).toMatchObject({ state: 'live', ref: null, upcoming: null });
  });

  it('a pause holds until a resume event', () => {
    const paused = [ev('paused', '2026-12-03T10:00:00Z', null, 1)];
    expect(resolveStatus(paused, now)).toMatchObject({ state: 'paused', ref: 'GS-0001' });
    const resumed = [...paused, ev('live', '2026-12-03T11:00:00Z', null, 2)];
    expect(resolveStatus(resumed, now).state).toBe('live');
  });

  it('a maintenance window is in force only between its start and end; a finished window falls back', () => {
    const win = ev('maintenance', '2026-12-03T11:30:00Z', '2026-12-03T12:30:00Z', 3);
    expect(resolveStatus([win], now)).toMatchObject({
      state: 'maintenance',
      until: '2026-12-03T12:30:00.000Z',
    });
    expect(resolveStatus([win], at('2026-12-03T13:00:00Z')).state).toBe('live');
    // pause, then a window that already ended: the pause is still in force
    const both = [
      ev('paused', '2026-12-03T09:00:00Z', null, 1),
      ev('maintenance', '2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z', 2),
    ];
    expect(resolveStatus(both, now).state).toBe('paused');
  });

  it('reports the next scheduled window without applying it early', () => {
    const later = ev('maintenance', '2026-12-03T16:00:00Z', '2026-12-03T17:00:00Z', 4);
    const s = resolveStatus([later], now);
    expect(s.state).toBe('live');
    expect(s.upcoming).toMatchObject({ ref: 'GS-0004', startsAt: '2026-12-03T16:00:00.000Z' });
  });
});

describe('new-bet routes (region edge check)', () => {
  it('matches only the routes that open a bet or round', () => {
    expect(newBetSlug('POST', '/games/pool-dice/bets')).toBe('pool-dice');
    expect(newBetSlug('POST', '/games/orbit-rush/bets')).toBe('orbit-rush');
    expect(newBetSlug('POST', '/games/twenty-one/hands')).toBe('twenty-one');
    expect(newBetSlug('POST', '/games/vault-sweeper/rounds')).toBe('vault-sweeper');
    expect(newBetSlug('POST', '/games/high-card/rounds')).toBe('high-card');
    // continuing / reading / cashing out are never blocked by a region switch
    expect(newBetSlug('POST', '/games/twenty-one/hands/abc/action')).toBeNull();
    expect(newBetSlug('POST', '/games/orbit-rush/bets/abc/cashout')).toBeNull();
    expect(newBetSlug('GET', '/games/pool-dice/bets')).toBeNull();
    expect(newBetSlug('POST', '/games/credits/reset')).toBeNull();
    expect(newBetSlug('POST', '/games/not-a-game/bets')).toBeNull();
  });
});

describe('new-bet routes match the path as Express routes it (fx8 power#0)', () => {
  it('normalises case, doubled slashes and trailing slashes', () => {
    expect(normalisePath('/GAMES/Pool-Dice/Bets')).toBe('/games/pool-dice/bets');
    expect(normalisePath('//games//pool-dice/bets//')).toBe('/games/pool-dice/bets');
    expect(normalisePath('/')).toBe('/');
  });

  it('every spelling of a new-bet route resolves to its game; other routes stay null', () => {
    for (const p of [
      '/GAMES/pool-dice/bets',
      '/Games/Pool-Dice/Bets',
      '//games/pool-dice/bets',
      '/games/pool-dice/bets/',
      '/games//pool-dice/bets',
    ])
      expect(newBetSlug('POST', p), p).toBe('pool-dice');
    expect(newBetSlug('POST', '/GAMES/Twenty-One/HANDS/')).toBe('twenty-one');
    expect(newBetSlug('POST', '/Games/Vault-Sweeper/Rounds')).toBe('vault-sweeper');
    expect(newBetSlug('POST', '/GAMES/orbit-rush/BETS/abc/cashout')).toBeNull();
    expect(newBetSlug('GET', '/GAMES/pool-dice/bets')).toBeNull();
  });
});

describe('result labels (a pure read of the stored outcome)', () => {
  const base = { stake: '10.00', payout: '20.00', status: 'settled' };
  it('names the result per game', () => {
    expect(
      resultLabel({
        ...base,
        slug: 'pool-dice',
        outcome: { roll: '73.21' },
        params: { condition: 'over', target: '50.50' },
      }),
    ).toEqual({
      text: 'Rolled 73.21',
      caption: 'over 50.50',
      tone: 'win',
    });
    expect(
      resultLabel({
        ...base,
        payout: '0.00',
        slug: 'double-side',
        outcome: { side: 'tails' },
        params: { pick: 'heads' },
      }),
    ).toMatchObject({
      text: 'Tails',
      caption: 'Picked heads',
      tone: 'loss',
    });
    expect(
      resultLabel({
        ...base,
        slug: 'pool-roulette',
        outcome: { pocket: 19, color: 'red', bets: [{ win: true }, { win: false }, { win: true }] },
      }),
    ).toMatchObject({ text: '19 Red', caption: '2 of 3 bets won' });
    expect(
      resultLabel({
        ...base,
        slug: 'pool-keno',
        outcome: { picks: [1, 2, 3, 4], hits: [1, 2], multiplier: '2.00' },
      }),
    ).toMatchObject({
      text: '2 of 4 hits',
    });
  });

  it('Orbit Rush: cashed out, crashed (with the auto target not reached) and open', () => {
    const crash = {
      cashOutMultiplier: null,
      cashOutKind: null,
      autoCashOut: '2.00',
      crashPoint: '1.24',
      roundStatus: 'crashed',
    };
    expect(
      resultLabel({ slug: 'orbit-rush', stake: '25.00', payout: '0.00', status: 'lost', crash }),
    ).toEqual({
      text: 'Crashed 1.24×',
      caption: 'auto 2.00× not reached',
      tone: 'loss',
    });
    expect(
      resultLabel({
        slug: 'orbit-rush',
        stake: '20.00',
        payout: '37.00',
        status: 'cashed_out',
        crash: { ...crash, cashOutMultiplier: '1.85', cashOutKind: 'manual' },
      }),
    ).toMatchObject({ text: 'Cashed out 1.85×', tone: 'win' });
    expect(
      resultLabel({
        slug: 'orbit-rush',
        stake: '5.00',
        payout: '0',
        status: 'active',
        crash: { ...crash, roundStatus: 'running' },
      }),
    ).toMatchObject({
      text: 'In the air',
      tone: 'pending',
    });
  });

  it('stateful games and the generic fallback', () => {
    expect(
      resultLabel({
        slug: 'vault-sweeper',
        stake: '5.00',
        payout: '0',
        status: 'settled',
        params: { mines: 3 },
        state: { status: 'lost', hitMine: 3 },
      }),
    ).toMatchObject({ text: 'Mine on tile 4', caption: '3 mines · 5×5' });
    expect(
      resultLabel({
        slug: 'twenty-one',
        stake: '10.00',
        payout: '25.00',
        status: 'settled',
        state: { hands: [{ result: 'blackjack' }] },
      }).text,
    ).toBe('Blackjack · pays 3:2');
    expect(
      resultLabel({ slug: 'skyline', stake: '10.00', payout: '0', status: 'settled', outcome: {} }),
    ).toMatchObject({ text: 'Loss', tone: 'loss' });
    expect(netOf('10.00', '19.60')).toBe('9.6');
    expect(netOf('50.00', '0.00')).toBe('-50');
  });
});

describe('catalogue helpers', () => {
  const dice = toTitle({
    slug: 'pool-dice',
    name: 'Pool Dice',
    category: 'originals',
    mechanic: 'Dice',
    edgeLabel: '1.00% house edge',
    mode: 'simulation',
    enabled: true,
  });
  const slot = toTitle({
    slug: 'neon-koi',
    name: 'Neon Koi',
    category: 'slots',
    mechanic: 'Slot',
    edgeLabel: 'RTP 96.0–96.7%',
    mode: 'simulation',
    enabled: true,
  });
  const rawOf = (slug: string, mode: string) => ({
    slug,
    name: slug,
    category: 'originals',
    mechanic: 'x',
    edgeLabel: 'x',
    mode,
    enabled: true,
  });
  const pool = toTitle({
    slug: 'global-pool',
    name: 'Global Pool',
    category: 'jackpot',
    mechanic: 'Pool',
    edgeLabel: '0.05 USDT fee / entry',
    mode: 'pool',
    enabled: true,
  });

  it('engine titles are playable; catalogue entries and the pool are labelled as what they are', () => {
    expect(dice.engine?.rulesVersion).toBe('pool-dice/1');
    expect(slot.engine).toBeNull();
    expect(titleState(dice, true, 'live')).toBe('live');
    expect(titleState(dice, true, 'paused')).toBe('paused');
    expect(titleState(dice, false, 'live')).toBe('disabled');
    expect(titleState(slot, true, 'live')).toBe('catalogue_only');
    expect(titleState(pool, true, 'live')).toBe('managed_elsewhere');
    // fx8 (truth#13 / #14): Pool Dice truncates its multiplier → a RANGE (exact RTP 98.98–99.00 %), Twenty-One is an approximation,
    // and a catalogue-only title has NO edge and NO provider (null — the web shows a dash), never a made-up value
    expect(edgeDisplay(dice)).toMatchObject({ kind: 'approx', display: '1.00–1.01%' });
    expect(edgeDisplay(slot)).toEqual({ kind: 'none', display: null, detail: null });
    expect(edgeDisplay(toTitle({ ...rawOf('twenty-one', 'simulation'), category: 'table' }))).toMatchObject({
      kind: 'approx',
      display: '≈0.50%',
    });
    expect(edgeDisplay(toTitle({ ...rawOf('pinfall', 'simulation'), category: 'originals' }))).toMatchObject({
      display: '0.98–1.02%',
    });
    // fx19 (verify5 games#3): Vault Sweeper and High Card truncate a multiplier too: their exact range, from the same source as GET /games
    expect(edgeDisplay(toTitle({ ...rawOf('vault-sweeper', 'simulation'), category: 'originals' }))).toMatchObject({ kind: 'approx', display: '1.00–1.72%' });
    expect(edgeDisplay(toTitle({ ...rawOf('high-card', 'simulation'), category: 'originals' }))).toMatchObject({ kind: 'approx', display: '1.00–1.54%' });
    expect(edgeDisplay(toTitle({ ...rawOf('pool-keno', 'simulation'), category: 'originals' }))).toMatchObject({ display: '1.00–1.35%' });
    expect(edgeDisplay(toTitle({ ...rawOf('skyline', 'simulation'), category: 'originals' }))).toEqual({
      kind: 'edge',
      display: '1.00%',
      detail: null,
    });
    expect(dice.provider).toBe('Platform (in-house)');
    expect(pool.provider).toBe('Platform (in-house)');
    expect(slot.provider).toBeNull();
  });

  it('only Orbit Rush shows engine timing (read-only constants)', () => {
    expect(fixedTiming('orbit-rush').map((r) => r.label)).toEqual([
      'Betting window',
      'Pause between rounds',
      'Auto cash-out range',
      'Bets per round',
    ]);
    expect(fixedTiming('pool-dice')).toEqual([]);
  });
});
