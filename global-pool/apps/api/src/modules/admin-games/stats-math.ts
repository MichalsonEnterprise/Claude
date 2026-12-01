import { money } from '@gp/shared/money';
import { Decimal } from 'decimal.js';

/**
 * Statistics maths for ADM-G4 — decimal.js only, never JS floats. These figures DESCRIBE results that already happened;
 * nothing here feeds back into odds, seeds, payouts or future results.
 */

/** Sums over settled bets of one game and period, as exact decimal strings (stake / payout in DEMO credits). */
export interface Aggregate {
  bets: number;
  /** Σ stake */
  stake: string;
  /** Σ payout */
  payout: string;
  /** Σ payout² */
  payout2: string;
  /** Σ payout × stake */
  payoutStake: string;
  /** Σ stake² */
  stake2: string;
}

export const EMPTY_AGGREGATE: Aggregate = {
  bets: 0,
  stake: '0',
  payout: '0',
  payout2: '0',
  payoutStake: '0',
  stake2: '0',
};

export function addAggregates(a: Aggregate, b: Aggregate): Aggregate {
  const add = (x: string, y: string) => money(x).plus(money(y)).toFixed();
  return {
    bets: a.bets + b.bets,
    stake: add(a.stake, b.stake),
    payout: add(a.payout, b.payout),
    payout2: add(a.payout2, b.payout2),
    payoutStake: add(a.payoutStake, b.payoutStake),
    stake2: add(a.stake2, b.stake2),
  };
}

/** Gross gaming revenue = stakes − payouts (can be negative for a short period). */
export const ggr = (a: Pick<Aggregate, 'stake' | 'payout'>): string =>
  money(a.stake).minus(money(a.payout)).toFixed();

/** Realised house edge in percent, 2 decimals (null without stakes). */
export function realisedEdgePercent(a: Pick<Aggregate, 'stake' | 'payout'>): string | null {
  const s = money(a.stake);
  if (s.lte(0)) return null;
  return s.minus(money(a.payout)).div(s).times(100).toFixed(2, Decimal.ROUND_HALF_UP);
}

/** Realised minus certified edge, in percentage points, signed ("+0.03" / "−0.06" uses the ASCII minus here). */
export function deviationPp(realised: string | null, certified: string | null): string | null {
  if (realised === null || certified === null) return null;
  return money(realised).minus(money(certified)).toFixed(2, Decimal.ROUND_HALF_UP);
}

/** Change against the previous period in percent (null when the previous value is zero). */
export function changePercent(current: string, previous: string): string | null {
  const p = money(previous);
  if (p.isZero()) return null;
  return money(current).minus(p).div(p.abs()).times(100).toFixed(1, Decimal.ROUND_HALF_UP);
}

/** Minimum number of settled bets before a title is compared with its certified RTP. */
export const MIN_BETS_FOR_CHECK = 30;
/** |z| above this flags a title for review (p < 0.0001 two-sided). */
export const Z_LIMIT = 4;

export type CheckState = 'in_tolerance' | 'review' | 'insufficient' | 'not_compared';

export interface ToleranceResult {
  state: CheckState;
  /** z-score of the realised return against the certified RTP (null when not computed). */
  z: string | null;
}

/**
 * Is the realised return of `a` consistent with the certified RTP `rtpPercent`?
 *
 * Under the certified maths E[payout_i − ρ·stake_i] = 0 for every bet (ρ = RTP). The statistic is
 * z = Σ(payout_i − ρ·stake_i) / sqrt(Σ (payout_i − ρ·stake_i)²), where the denominator is the (conservative)
 * standard error of that sum, computed from the exact sums Σp², Σp·s, Σs². |z| > Z_LIMIT flags the title for a
 * Compliance review; fewer than MIN_BETS_FOR_CHECK bets are "not enough data" — never a verdict.
 */
export function toleranceCheck(a: Aggregate, rtpPercent: string): ToleranceResult {
  if (a.bets < MIN_BETS_FOR_CHECK) return { state: 'insufficient', z: null };
  const rho = money(rtpPercent).div(100);
  const d = money(a.payout).minus(rho.times(money(a.stake)));
  const var_ = money(a.payout2)
    .minus(rho.times(2).times(money(a.payoutStake)))
    .plus(rho.pow(2).times(money(a.stake2)));
  if (var_.lte(0)) return { state: 'insufficient', z: null };
  const z = d.div(var_.sqrt());
  return {
    state: z.abs().gt(Z_LIMIT) ? 'review' : 'in_tolerance',
    z: z.toFixed(2, Decimal.ROUND_HALF_UP),
  };
}

/** χ² critical values at α = 0.05 for the degrees of freedom the uniformity checks use. */
export const CHI2_CRITICAL_5: Readonly<Record<number, string>> = {
  9: '16.919',
  19: '30.144',
  36: '50.998',
};

export interface UniformityResult {
  n: number;
  bins: number;
  expected: string;
  chi2: string;
  df: number;
  critical: string;
  min: number;
  max: number;
  state: CheckState;
}

/** χ² goodness-of-fit of `counts` against a uniform distribution (rolls, roulette pockets …). */
export function uniformityCheck(counts: readonly number[], minSamples = 200): UniformityResult {
  const bins = counts.length;
  const n = counts.reduce((x, y) => x + y, 0);
  const df = bins - 1;
  const expected = money(n).div(bins);
  let chi2 = money(0);
  if (n > 0) {
    for (const c of counts) chi2 = chi2.plus(money(c).minus(expected).pow(2).div(expected));
  }
  const critical = CHI2_CRITICAL_5[df] ?? '0';
  return {
    n,
    bins,
    expected: expected.toFixed(1),
    chi2: chi2.toFixed(2, Decimal.ROUND_HALF_UP),
    df,
    critical,
    min: counts.length ? Math.min(...counts) : 0,
    max: counts.length ? Math.max(...counts) : 0,
    state: n < minSamples ? 'insufficient' : chi2.gt(critical) ? 'review' : 'in_tolerance',
  };
}

/**
 * Share of `hits` in `n` trials against an expected probability (percent string), as a z-score:
 * (hits − n·p) / sqrt(n·p·(1 − p)). Used for "crash rounds reaching 2.00× (49.50 % expected)".
 */
export function proportionCheck(
  hits: number,
  n: number,
  expectedPercent: string,
  minSamples = 200,
): ToleranceResult {
  if (n < minSamples) return { state: 'insufficient', z: null };
  const p = money(expectedPercent).div(100);
  const sd = money(n).times(p).times(money(1).minus(p)).sqrt();
  const z = money(hits).minus(money(n).times(p)).div(sd);
  return {
    state: z.abs().gt(Z_LIMIT) ? 'review' : 'in_tolerance',
    z: z.toFixed(2, Decimal.ROUND_HALF_UP),
  };
}

/** Games whose realised edge depends on the player's decisions: no statistical comparison with the certified edge. */
export const DECISION_DEPENDENT = new Set(['twenty-one']);
