/**
 * PROMOTIONS — pure calculations shared by the API (which settles claims with them) and the web (which previews
 * them). Money is decimal.js only (never JS floats); outcomes of games are NOT touched here.
 */
import { money, roundDown, type MoneyInput } from '../money';
import { FAIR_GAMES } from '../fair/catalogue';
import {
  CASHBACK,
  DAILY_REWARD,
  MISSIONS,
  RAKEBACK,
  TOURNAMENT,
  WELCOME_OFFER,
  type MissionDef,
  type WelcomeContributionGroup,
} from './terms';

const DAY_MS = 86_400_000;

// ── UTC time ────────────────────────────────────────────────────────────────────────────────────────────────────

/** '2026-11-30' */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
/** The next 00:00 UTC strictly after `d` — the daily reset the UI shows. */
export function nextUtcMidnight(d: Date): Date {
  return new Date(startOfUtcDay(d).getTime() + DAY_MS);
}
/** Monday 00:00 UTC of the week containing `d`. */
export function weekStartUtc(d: Date): Date {
  const day = startOfUtcDay(d);
  const dow = (day.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(day.getTime() - dow * DAY_MS);
}
/** The Monday 00:00 UTC that ends the week starting at `start` (exclusive end of the window). */
export function weekEndUtc(start: Date): Date {
  return new Date(start.getTime() + 7 * DAY_MS);
}
/** First moment the cashback of the week starting at `start` can be claimed (Mon 10:00 UTC after it). */
export function cashbackClaimableAt(start: Date): Date {
  return new Date(
    weekEndUtc(start).getTime() +
      (CASHBACK.claimableHourUtc * 60 + 0) * 60_000 +
      (CASHBACK.claimableWeekday - 1) * DAY_MS,
  );
}

// ── Daily reward streak ─────────────────────────────────────────────────────────────────────────────────────────

export interface DailyLast {
  /** UTC day ('2026-11-29') of the last daily claim, and the streak day (1…7) it paid. */
  day: string;
  streakDay: number;
}

export interface DailyState {
  /** True when today's reward was already claimed. */
  claimedToday: boolean;
  /** Streak day (1…7) that is claimable now, or that was claimed today. */
  day: number;
  /** Days in a row claimed up to today (0 when the streak was broken or never started). */
  streakLength: number;
  amount: string;
  /** Today's UTC day. */
  today: string;
}

/** The streak day a claim on `today` would pay, given the last claim (null = never claimed). Pure. */
export function dailyState(last: DailyLast | null, now: Date): DailyState {
  const today = utcDay(now);
  const cycle = DAILY_REWARD.streak.length;
  if (!last) {
    return { claimedToday: false, day: 1, streakLength: 0, amount: DAILY_REWARD.streak[0], today };
  }
  if (last.day === today) {
    return {
      claimedToday: true,
      day: last.streakDay,
      streakLength: last.streakDay,
      amount: DAILY_REWARD.streak[last.streakDay - 1]!,
      today,
    };
  }
  const yesterday = utcDay(new Date(startOfUtcDay(now).getTime() - DAY_MS));
  if (last.day === yesterday) {
    const next = (last.streakDay % cycle) + 1;
    return {
      claimedToday: false,
      day: next,
      streakLength: last.streakDay,
      amount: DAILY_REWARD.streak[next - 1]!,
      today,
    };
  }
  // A missed day restarts the streak at day 1 (nothing already claimed is lost).
  return { claimedToday: false, day: 1, streakLength: 0, amount: DAILY_REWARD.streak[0], today };
}

// ── Missions ────────────────────────────────────────────────────────────────────────────────────────────────────

export function missionByKey(key: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.key === key);
}

export interface MissionProgress {
  /** Rounds (integer string) or DEMO credits wagered (2-decimal string), capped at the target. */
  value: string;
  target: string;
  complete: boolean;
  /** 0–100, rounded down. */
  percent: number;
}

/** `rounds` = settled bets; `wagered` = Σ settled stakes. Progress is capped at the target. */
export function missionProgress(
  def: MissionDef,
  rounds: number,
  wagered: MoneyInput,
): MissionProgress {
  const raw = def.metric === 'rounds' ? money(rounds) : roundDown(wagered, 2);
  const target = money(def.target);
  const capped = raw.gt(target) ? target : raw;
  const percent = target.isZero()
    ? 100
    : Math.min(100, capped.div(target).times(100).floor().toNumber());
  return {
    value: def.metric === 'rounds' ? capped.toFixed(0) : capped.toFixed(2),
    target: def.metric === 'rounds' ? target.toFixed(0) : target.toFixed(2),
    complete: raw.gte(target),
    percent,
  };
}

// ── Rakeback and cashback ───────────────────────────────────────────────────────────────────────────────────────

/** Published house edge (percent string) of a playable game; unknown slugs have none (and earn nothing). */
export function houseEdgePercentOf(slug: string): string | null {
  const g = (FAIR_GAMES as Record<string, { houseEdgePercent: string } | undefined>)[slug];
  return g ? g.houseEdgePercent : null;
}

export interface RakebackLine {
  slug: string;
  wagered: string;
  /** Published house edge in percent; null = not eligible. */
  edgePercent: string | null;
  /** wagered × edge % (before the rakeback share), 2 decimals rounded down. */
  edgeAmount: string;
}

export interface RakebackResult {
  lines: RakebackLine[];
  totalWagered: string;
  totalEdge: string;
  sharePercent: string;
  /** edge × share %, rounded DOWN to 2 decimals. */
  amount: string;
}

/** `rakeback = Σ wagered × edge % × share %`, rounded down once at the end. */
export function rakebackOf(
  wagers: readonly { slug: string; wagered: MoneyInput }[],
  edgeOf: (slug: string) => string | null = houseEdgePercentOf,
): RakebackResult {
  let edgeTotal = money(0);
  let wageredTotal = money(0);
  const lines: RakebackLine[] = wagers.map((w) => {
    const edge = edgeOf(w.slug);
    const wagered = money(w.wagered);
    wageredTotal = wageredTotal.plus(wagered);
    const edgeAmount = edge === null ? money(0) : wagered.times(money(edge)).div(100);
    edgeTotal = edgeTotal.plus(edgeAmount);
    return {
      slug: w.slug,
      wagered: roundDown(wagered, 2).toFixed(2),
      edgePercent: edge,
      edgeAmount: roundDown(edgeAmount, 2).toFixed(2),
    };
  });
  const amount = roundDown(
    edgeTotal.times(money(RAKEBACK.sharePercent)).div(100),
    RAKEBACK.decimals,
  );
  return {
    lines,
    totalWagered: roundDown(wageredTotal, 2).toFixed(2),
    totalEdge: roundDown(edgeTotal, 2).toFixed(2),
    sharePercent: RAKEBACK.sharePercent,
    amount: amount.toFixed(RAKEBACK.decimals),
  };
}

/** Cashback = percent of the NET LOSS (returned − staked < 0), rounded down; 0 for a winning or even week. */
export function cashbackOf(
  staked: MoneyInput,
  returned: MoneyInput,
): { net: string; amount: string } {
  const net = money(returned).minus(money(staked));
  const amount = net.lt(0)
    ? roundDown(net.abs().times(money(CASHBACK.percent)).div(100), CASHBACK.decimals)
    : money(0);
  return { net: roundDown(net, 2).toFixed(2), amount: amount.toFixed(CASHBACK.decimals) };
}

// ── Welcome offer ───────────────────────────────────────────────────────────────────────────────────────────────

/** Wagering needed to release the bonus: bonus × multiple ('1500.00'). */
export function welcomeWageringRequired(bonus: MoneyInput = WELCOME_OFFER.bonus): string {
  return money(bonus).times(WELCOME_OFFER.wageringMultiple).toFixed(2);
}

export function welcomeGroupOf(slug: string): WelcomeContributionGroup {
  return WELCOME_OFFER.tableGameSlugs.includes(slug) ? 'table' : 'originals';
}

/** Percent of a stake in `slug` that counts toward wagering (Originals 100 · table games 10 · Global Pool 0). */
export function welcomeContributionPercent(slug: string): number {
  return WELCOME_OFFER.contributionPercent[welcomeGroupOf(slug)];
}

/** Wagering credited by one settled stake. */
export function welcomeContribution(slug: string, stake: MoneyInput): string {
  return roundDown(money(stake).times(welcomeContributionPercent(slug)).div(100), 2).toFixed(2);
}

export interface WageringProgress {
  required: string;
  wagered: string;
  remaining: string;
  /** 0–100 with one decimal ('42.8'). */
  percent: string;
  complete: boolean;
}

export function wageringProgress(wagered: MoneyInput, required: MoneyInput): WageringProgress {
  const w = roundDown(wagered, 2);
  const r = money(required);
  const done = w.gte(r);
  const pct = r.isZero() ? money(100) : roundDown(w.div(r).times(100), 1);
  return {
    required: r.toFixed(2),
    wagered: (done ? r : w).toFixed(2),
    remaining: (done ? money(0) : r.minus(w)).toFixed(2),
    percent: (pct.gt(100) ? money(100) : pct).toFixed(1),
    complete: done,
  };
}

/** Is a stake above the welcome-offer maximum (refused before it is placed while the bonus is active)? */
export function exceedsWelcomeMaxBet(stake: MoneyInput): boolean {
  return money(stake).gt(money(WELCOME_OFFER.maxBet));
}

// ── Tournament ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Points of a player: floor(Σ settled stakes × points per credit). */
export function tournamentPoints(wagered: MoneyInput): number {
  return roundDown(money(wagered).times(TOURNAMENT.pointsPerCredit), 0).toNumber();
}

/** Prize (DEMO credits, 2 decimals) of a rank, '0.00' outside the paid ranks. */
export function tournamentPrizeOf(rank: number): string {
  const tier = TOURNAMENT.prizeTiers.find((t) => rank >= t.from && rank <= t.to);
  return tier ? money(tier.prize).toFixed(2) : '0.00';
}

/** Total of all published tiers — must equal the published pool. */
export function tournamentPrizeTotal(): string {
  return TOURNAMENT.prizeTiers
    .reduce((acc, t) => acc.plus(money(t.prize).times(t.to - t.from + 1)), money(0))
    .toFixed(2);
}

export interface StandingInput {
  userId: string;
  points: number;
  /** When the player's last counted round ended (ms since epoch): the earlier one wins a tie on points. */
  reachedAt: number;
  /** When the player's FIRST counted round ended (ms since epoch) — the second tie-break (missing = equal). */
  firstAt?: number;
  /** When the account was registered (ms since epoch) — the third tie-break (missing = equal). */
  registeredAt?: number;
}
export interface Standing extends StandingInput {
  rank: number;
  prize: string;
}

/**
 * Ranks by the PUBLISHED order (`TOURNAMENT.tieBreak`, the code and the terms say the same thing): points (desc), then
 * the earlier last counted round, then the earlier first counted round, then the older account, then the lower account
 * id (stable; practically never reached). Only points > 0 are ranked; tied prizes are never split.
 */
export function rankStandings(rows: readonly StandingInput[]): Standing[] {
  const cmp = (a: number | undefined, b: number | undefined) => (a ?? 0) - (b ?? 0);
  return rows
    .filter((r) => r.points > 0)
    .slice()
    .sort(
      (a, b) =>
        b.points - a.points ||
        cmp(a.reachedAt, b.reachedAt) ||
        cmp(a.firstAt, b.firstAt) ||
        cmp(a.registeredAt, b.registeredAt) ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    )
    .map((r, i) => ({ ...r, rank: i + 1, prize: tournamentPrizeOf(i + 1) }));
}

/** Monday 00:00 UTC of the tournament week containing `now`, and its end (exclusive). */
export function tournamentWindow(now: Date): { startsAt: Date; endsAt: Date } {
  const startsAt = weekStartUtc(now);
  return { startsAt, endsAt: new Date(startsAt.getTime() + TOURNAMENT.lengthDays * DAY_MS) };
}
