/**
 * PROMOTIONS — published terms (typed config shared by the API and the web, so both always agree).
 *
 * EVERY promotion is paid in DEMO credits: a play balance with NO cash value that is never bought, withdrawn or
 * converted to / from USDT and never touches the USDT ledger, wallet balances, pool or fee ledgers. Where the Figma
 * frames (PROMO-01…05) show USDT, the web mirrors the layout and shows DEMO credits instead.
 *
 * THE NUMBERS BELOW ARE DEMO PLACEHOLDERS taken from the Figma frames and demo-data.md. The economics (percentages,
 * wagering multiples, prize amounts, streak amounts) are the OWNER's decision. Rates are fixed, published and the
 * same for every player: there is no per-user rate, no hidden term and no admin override.
 */
import { DEMO_CREDITS_CURRENCY, DEMO_CREDITS_LABEL } from '../fair/credits';
import { money } from '../money';

export const PROMO_CURRENCY = DEMO_CREDITS_CURRENCY;
export const PROMO_CREDITS_LABEL = DEMO_CREDITS_LABEL;
/** Version of the promotion terms a player accepts (stored with the welcome-offer consent). */
export const PROMO_TERMS_VERSION = '2026-12-02.1';
export const PROMO_PLACEHOLDER_NOTE =
  'DEMO placeholder values — the percentages, wagering multiples and prize amounts are the owner’s decision.';

// ── Daily reward ────────────────────────────────────────────────────────────────────────────────────────────────

export const DAILY_REWARD = {
  /** Streak calendar: day 1 … day 7 (DEMO credits). After day 7 the next day starts a new cycle at day 1. */
  streak: ['0.50', '0.75', '1.00', '1.50', '2.00', '3.00', '5.00'],
  /** Sum of one full cycle. */
  cycleTotal: '13.75',
  /** One claim per UTC day; the day resets at this server time. */
  resetTimeUtc: '00:00',
} as const;

// ── Missions (weekly, Mon 00:00 – Sun 23:59:59 UTC; progress counts SETTLED bets only) ───────────────────────

export type MissionMetric = 'rounds' | 'wagered';

export interface MissionDef {
  key: string;
  title: string;
  /** Game the progress counts (one slug). */
  gameSlug: string;
  gameName: string;
  metric: MissionMetric;
  /** Rounds (integer string) or DEMO credits wagered (decimal string). */
  target: string;
  unit: 'hands' | 'rounds' | 'DEMO credits';
  reward: string;
  /** Where "Continue" leads. */
  href: string;
}

export const MISSIONS: readonly MissionDef[] = [
  {
    key: 'twenty-one-hands-20',
    title: 'Play 20 hands of Twenty-One',
    gameSlug: 'twenty-one',
    gameName: 'Twenty-One',
    metric: 'rounds',
    target: '20',
    unit: 'hands',
    reward: '1.00',
    href: '/games/twenty-one',
  },
  {
    key: 'orbit-rush-rounds-50',
    title: 'Play 50 rounds of Orbit Rush',
    gameSlug: 'orbit-rush',
    gameName: 'Orbit Rush',
    metric: 'rounds',
    target: '50',
    unit: 'rounds',
    reward: '2.00',
    href: '/games/orbit-rush',
  },
  {
    // The Figma frame says "Wager 100.00 USDT on GP Studios slots" — slots are not playable yet, so the third
    // mission uses a playable game instead of a mission that could never progress.
    key: 'pool-dice-wager-100',
    title: 'Wager 100.00 DEMO credits on Pool Dice',
    gameSlug: 'pool-dice',
    gameName: 'Pool Dice',
    metric: 'wagered',
    target: '100.00',
    unit: 'DEMO credits',
    reward: '1.50',
    href: '/games/pool-dice',
  },
] as const;

// ── Rakeback and cashback ───────────────────────────────────────────────────────────────────────────────────────

export const RAKEBACK = {
  /** Share of the PUBLISHED house edge of each game that is returned on the player's own settled DEMO wagers. */
  sharePercent: '5',
  /** Amounts are rounded DOWN to this many decimals; claim any time, no minimum above 0.01, no expiry. */
  decimals: 2,
} as const;

export const CASHBACK = {
  /** Share of the net DEMO losses of a UTC week (Mon–Sun) that is returned. Nothing is paid for a winning week. */
  percent: '10',
  /** Claimable from this weekday (1 = Monday) and UTC hour after the week has ended; never expires. */
  claimableWeekday: 1,
  claimableHourUtc: 10,
  decimals: 2,
} as const;

// ── Weekly tournament ──────────────────────────────────────────────────────────────────────────────────────────

export interface PrizeTier {
  from: number;
  to: number;
  /** DEMO credits per rank in the tier. */
  prize: string;
}

export const TOURNAMENT = {
  slug: 'orbit-rush-sprint',
  title: 'Orbit Rush Sprint',
  gameSlug: 'orbit-rush',
  gameName: 'Orbit Rush',
  /** Mon 00:00 UTC → Sun 23:59:59 UTC. */
  lengthDays: 7,
  prizePool: '2500.00',
  topPaid: 20,
  prizeTiers: [
    { from: 1, to: 1, prize: '1000.00' },
    { from: 2, to: 2, prize: '500.00' },
    { from: 3, to: 3, prize: '250.00' },
    { from: 4, to: 10, prize: '75.00' },
    { from: 11, to: 20, prize: '22.50' },
  ] as readonly PrizeTier[],
  /** Published metric: 1 point per 1.00 DEMO credit wagered on Orbit Rush (settled rounds only, rounded down). */
  pointsPerCredit: 1,
  /** Rounds crashed up to the end time count; settlement runs this many minutes after the end. */
  settlementDelayMinutes: 1,
  /**
   * Players are named on the weekly board only when they opted in to PUBLIC BOARDS (Account → Notifications → Public
   * boards, default off): the same single setting as the Winners Hall and the leaderboard. Masked by default.
   */
  publicDisplayDefault: false,
  /**
   * The published, complete order of the ranking. EVERY step is applied in this order and the code (`rankStandings`)
   * implements exactly this list. Tied prizes are NOT split: each rank is paid by its own place in this order.
   */
  tieBreak: [
    'More points rank higher.',
    'Equal points: the player whose last counted round ended earlier (they reached the score first).',
    'Still equal: the player whose first counted round ended earlier.',
    'Still equal: the older account (earlier registration).',
    'Still equal: the lower account id — a fixed, arbitrary order that is practically never reached.',
  ] as readonly string[],
  /** Tied prizes are never shared or averaged (owner decision pending). */
  tiedPrizesSplit: false,
} as const;

// ── Welcome offer (bonus balance) ───────────────────────────────────────────────────────────────────────────────

export type WelcomeContributionGroup = 'originals' | 'table' | 'globalPool';

export const WELCOME_OFFER = {
  key: 'welcome',
  /**
   * The Figma offer is a "100 % match on the first deposit up to 500 USDT". DEMO credits cannot be deposited, so the
   * DEMO offer is a fixed bonus (the Active-state frame's 50.00) the player opts in to with an unticked box.
   */
  bonus: '50.00',
  wageringMultiple: 30,
  durationDays: 14,
  /**
   * Largest OPENING bet of a bet / round while the bonus is active — a larger opening bet is refused BEFORE it is
   * placed. A stake that is added inside a round that is already open (a Twenty-One double or split) is not capped
   * (see `maxBetRule`).
   */
  maxBet: '5.00',
  /** The extra-stake rule, published next to the cap (shown in the terms and stored through the consent text). */
  maxBetRule:
    'The maximum applies to the opening bet of each bet or round. A stake added inside a round that is already open (a Twenty-One double or split) is not capped by the bonus; it counts toward wagering like any other stake and is limited only by your balance and your own limits.',
  /** Share (percent) of each settled stake that counts toward wagering. */
  contributionPercent: { originals: 100, table: 10, globalPool: 0 } as Record<
    WelcomeContributionGroup,
    number
  >,
  /** Table games (the rest of the playable catalogue is "Originals"); Global Pool entries are not DEMO bets. */
  tableGameSlugs: ['pool-roulette', 'twenty-one'] as readonly string[],
} as const;

/**
 * Text shown next to the (unticked) opt-in box and stored with the consent — derived from the published numbers so
 * the text can never disagree with what is enforced.
 */
export function welcomeConsent(): string {
  const required = money(WELCOME_OFFER.bonus).times(WELCOME_OFFER.wageringMultiple).toFixed(2);
  return `I want the welcome offer: ${WELCOME_OFFER.bonus} DEMO credits as a locked bonus balance, ${WELCOME_OFFER.wageringMultiple}× wagering (${required.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} DEMO credits in settled bets), ${WELCOME_OFFER.durationDays} days to complete, maximum opening bet ${WELCOME_OFFER.maxBet} while it is active (a Twenty-One double or split adds a stake inside the round and is not capped). I can forfeit it at any time and only the bonus is lost.`;
}
