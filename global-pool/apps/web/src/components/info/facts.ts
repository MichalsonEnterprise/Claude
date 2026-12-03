/**
 * Facts the public information pages state, taken from the shared constants the API and the games engine enforce
 * (@gp/shared) — so a number on How it works / FAQ / Terms can never drift from the rules. Anything that is NOT a
 * constant (round schedule, game edges) cites docs/GAMES.md or the API's /config and is kept in one place here.
 */
import { CHAINS } from '@gp/shared/chains';
import {
  ENTRY_NETWORK_FEE,
  ENTRY_PRICE,
  MAX_ENTRIES_PER_PURCHASE,
  PLATFORM_FEE_PER_ENTRY,
  PLATFORM_WITHDRAWAL_FEE,
} from '@gp/shared/fees';
import {
  DAILY_WITHDRAWAL_LIMIT,
  MIN_AGE,
  MIN_DEPOSIT,
  MIN_WITHDRAWAL,
  NEW_ADDRESS_COOLDOWN_HOURS,
  RG_LIMIT_INCREASE_COOLDOWN_HOURS,
  STEP_UP_LOCK_MINUTES,
  STEP_UP_MAX_ATTEMPTS,
} from '@gp/shared/limits';
import { formatCount } from '@gp/shared/format';
import { add, formatUSDT } from '@gp/shared/money';
import {
  PRIZES_PER_ROUND,
  PRIZE_DISTRIBUTION,
  ROUND_THRESHOLDS,
  feesForEntries,
  oddsDisclosure,
  poolForEntries,
  prizeBreakdown,
} from '@gp/shared/pool';

export const usdt = (v: string) => formatUSDT(v);

export const FACTS = {
  minAge: MIN_AGE,
  entryPrice: ENTRY_PRICE,
  platformFee: PLATFORM_FEE_PER_ENTRY,
  entryNetworkFee: ENTRY_NETWORK_FEE,
  withdrawalPlatformFee: PLATFORM_WITHDRAWAL_FEE,
  maxEntries: MAX_ENTRIES_PER_PURCHASE,
  minDeposit: MIN_DEPOSIT,
  minWithdrawal: MIN_WITHDRAWAL,
  addressCooldownHours: NEW_ADDRESS_COOLDOWN_HOURS,
  rgIncreaseCooldownHours: RG_LIMIT_INCREASE_COOLDOWN_HOURS,
  stepUpAttempts: STEP_UP_MAX_ATTEMPTS,
  stepUpLockMinutes: STEP_UP_LOCK_MINUTES,
  minParticipants: ROUND_THRESHOLDS.minParticipants,
  minPool: ROUND_THRESHOLDS.minPool,
  prizes: PRIZES_PER_ROUND,
  confirmations: CHAINS.arbitrum.confirmations,
  network: CHAINS.arbitrum.testnet.name,
  chainId: CHAINS.arbitrum.testnet.chainId,
  /** Scheduled DEMO rounds (the API's public config says `daily 08:00–20:00 UTC`). */
  roundSchedule: 'daily 08:00–20:00 UTC',
  /** docs/GAMES.md §1. */
  demoCreditsStart: '1,000.00',
} as const;

/** `10.05` per entry, shown as the sum of its two lines. */
export const entryTotal = (entries: number): string =>
  add(poolForEntries(entries), feesForEntries(entries)).toFixed(2);

/**
 * A worked example with HYPOTHETICAL numbers (never a real round): the cost lines of a purchase and the odds of that
 * many entries in a round of `totalEntries`. Exact decimal maths via @gp/shared (no floats).
 */
export function workedExample(entries = 35, totalEntries = 18_640) {
  const pool = poolForEntries(totalEntries);
  const odds = oddsDisclosure(entries, totalEntries);
  return {
    entries,
    totalEntries,
    entriesCost: poolForEntries(entries),
    platformFee: feesForEntries(entries),
    total: entryTotal(entries),
    pool,
    totalPlatformFees: feesForEntries(totalEntries),
    prizes: prizeBreakdown(pool),
    anyPrizePercent: odds.anyPrizePercent,
    firstPrizePercent: odds.firstPrizePercent,
    entriesLabel: formatCount(entries),
    totalLabel: formatCount(totalEntries),
  };
}

/** `50% · 20% · 10% · 10 × 2%` */
export const prizeSplitLabel = PRIZE_DISTRIBUTION.map((t) =>
  t.winners > 1 ? `${t.winners} × ${t.sharePercent}%` : `${t.sharePercent}%`,
).join(' · ');

export const KYC_LIMITS = [
  { level: 'Not verified', limit: DAILY_WITHDRAWAL_LIMIT.none },
  { level: 'Level 1 (identity details)', limit: DAILY_WITHDRAWAL_LIMIT.level_1 },
  { level: 'Level 2 (ID document + liveness)', limit: DAILY_WITHDRAWAL_LIMIT.level_2 },
  { level: 'Level 3 (enhanced review)', limit: DAILY_WITHDRAWAL_LIMIT.level_3 },
] as const;
