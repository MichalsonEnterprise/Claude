/**
 * High Card pure helpers (no React): card names, the offer for the current card, the exact run multiplier, what a right
 * call would pay, the stat tiles of every state, copy for results and history rows and the verifier's one-liner.
 * Chances, multipliers and cards come from `@gp/shared/fair` (the same code the server settles with) — nothing here can
 * choose or change a card. Amounts: decimal.js only. DEMO credits only (no cash value).
 */
import { fairGame, hilo, type FairGameInfo, type HiloStep } from '@gp/shared/fair';
import { formatAmount, money, type Money } from '@gp/shared/money';

import { cardFace } from '@/components/games/blackjack/bj-math';
import { payoutPreview, returnWords } from '@/components/games/kit/amount';
import type { HiloAction, HiloBetView, HiloOffer, HiloRoundView } from '@/lib/api/high-card';

export const SLUG = 'high-card';
export const INFO = fairGame(SLUG) as FairGameInfo;
export const CALLS = ['higher_or_same', 'lower_or_same'] as const;
export type Call = (typeof CALLS)[number];

export const CALL_LABEL: Record<HiloAction, string> = {
  higher_or_same: 'Higher or same',
  lower_or_same: 'Lower or same',
  skip: 'Skip this card',
};

const RANK_WORD = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_WORD: Record<string, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };

/** Rank 1 (Ace, low) … 13 (King, high) of a card code ("7C"). */
export const rankOf = (code: string): number => hilo.rankOf(code);

/** "Four of spades" — the name shown under the card and read by screen readers. */
export function cardWords(code: string): string {
  const rank = rankOf(code);
  return `${RANK_WORD[rank - 1]} of ${SUIT_WORD[code.slice(-1)] ?? code.slice(-1)}`;
}

/** "Four of spades · rank 4 of 13" (Ace low, King high). */
export function cardCaption(code: string): string {
  return `${cardWords(code)} · rank ${rankOf(code)} of 13`;
}

/** The draw n (0–51) a card code stands for — the value `uniformInt(0, 51)` produced: rank = n mod 13 + 1, suit S H D C = n div 13. */
export function cardIndex(code: string): number {
  return ['S', 'H', 'D', 'C'].indexOf(code.slice(-1)) * 13 + rankOf(code) - 1;
}

/** "7♣" for compact rows. */
export const cardShort = (code: string): string => cardFace(code).short;

// ── odds ───────────────────────────────────────────────────────────────────────────────────────

/** The offer for a card straight from the published rules (null = the call cannot lose: not offered). */
export function offerFor(code: string) {
  return hilo.hiloOffer(rankOf(code));
}

/** Why a call is not offered (it cannot lose, so it would pay nothing). */
export function notOfferedReason(code: string, call: Call): string {
  const word = RANK_WORD[rankOf(code) - 1]!;
  const article = /^[AEIOU]/.test(word) ? 'an' : 'a';
  const dir = call === 'higher_or_same' ? 'higher' : 'lower';
  return `Not offered — every card is the same or ${dir} than ${article} ${word}, so the call can’t lose.`;
}

/**
 * The exact (untruncated) run multiplier of a run: the product of every right call's step multiplier, re-derived with the
 * shared rule function from the cards the server showed (never typed here).
 */
export function runExact(round: Pick<HiloRoundView, 'start' | 'steps'>): Money {
  let exact = money(1);
  let prev = round.start;
  for (const s of round.steps) {
    if (s.action !== 'skip' && s.win === true) exact = exact.times(hilo.hiloStepMultiplier(rankOf(prev), s.action));
    prev = s.card;
  }
  return exact;
}

/**
 * What the run would be worth if the next call is right (stake × run multiplier × step, truncated like the server does),
 * capped at the max payout. A preview — the server's `cashOutValue` is what a cash-out actually pays.
 */
export function ifRight(round: Pick<HiloRoundView, 'start' | 'steps' | 'current'>, stake: string, call: Call): string | null {
  const c = hilo.hiloChance13(rankOf(round.current), call);
  if (c >= 13 || c <= 0) return null;
  const next = runExact(round).times(hilo.hiloStepMultiplier(rankOf(round.current), call));
  const m = next.toDecimalPlaces(hilo.HILO_RULES.multiplierDecimals, 1).toFixed(hilo.HILO_RULES.multiplierDecimals);
  const pay = money(payoutPreview(stake, m));
  const cap = money(hilo.HILO_RULES.maxPayout);
  return (pay.gt(cap) ? cap : pay).toFixed(2);
}

export interface CallRow {
  call: Call;
  label: string;
  offered: boolean;
  chance: string | null;
  multiplier: string | null;
  ifRight: string | null;
  /** Why it is not offered. */
  note: string | null;
}

/** Both calls for the card showing now, with what each pays. */
export function callRows(input: {
  start: string;
  steps: HiloStep[];
  current: string;
  offer: Record<Call, HiloOffer | null> | null;
  stake: string;
}): CallRow[] {
  const offer = input.offer ?? offerFor(input.current);
  return CALLS.map((call) => {
    const o = offer[call];
    return {
      call,
      label: CALL_LABEL[call],
      offered: !!o,
      chance: o?.chance ?? null,
      multiplier: o?.multiplier ?? null,
      ifRight: o ? ifRight(input, input.stake, call) : null,
      note: o ? null : notOfferedReason(input.current, call),
    };
  });
}

// ── run strip ──────────────────────────────────────────────────────────────────────────────────

export interface StripCard {
  code: string;
  title: string;
  caption: string;
  tone: 'start' | 'win' | 'lose' | 'skip';
}

/** "This run": the start card, then every card the run has shown with the call that led to it. */
export function runStrip(round: Pick<HiloRoundView, 'start' | 'steps'>): StripCard[] {
  const out: StripCard[] = [{ code: round.start, title: cardWords(round.start), caption: 'Start', tone: 'start' }];
  for (const s of round.steps) {
    if (s.action === 'skip') {
      out.push({ code: s.card, title: cardWords(s.card), caption: 'Skipped', tone: 'skip' });
      continue;
    }
    const word = s.action === 'higher_or_same' ? 'Higher' : 'Lower';
    out.push(
      s.win
        ? { code: s.card, title: cardWords(s.card), caption: `${word} ✓ · ${money(s.stepMultiplier ?? '0').toFixed(2)}×`, tone: 'win' }
        : { code: s.card, title: cardWords(s.card), caption: `${word} ✗ · run lost`, tone: 'lose' },
    );
  }
  return out;
}

// ── stat tiles ────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'brand' | 'danger';
export interface StatTile {
  id: 'multiplier' | 'cashout' | 'calls' | 'skips' | 'result' | 'paid';
  label: string;
  value: string;
  tone: Tone;
  credits?: boolean;
  signed?: boolean;
  short?: string;
}

const x = (m: string) => `${m}×`;

/** Right calls in words: "2 in a row" · "None yet" · "2, then 1 wrong". */
export function callsLine(round: Pick<HiloRoundView, 'rightCalls' | 'status'>): string {
  if (round.status === 'lost') return round.rightCalls ? `${round.rightCalls}, then 1 wrong` : '1 wrong call';
  return round.rightCalls ? `${round.rightCalls} in a row` : 'None yet';
}

/**
 * The four stat tiles above the cards (GM-08): open run → multiplier · cash-out value · right calls · skips; settled →
 * run result · paid to balance · right calls · skips. With no run the tiles say so — nothing is invented.
 */
export function statTiles(input: {
  round: HiloRoundView | null;
  bet: Pick<HiloBetView, 'payout'> | null;
  settled: boolean;
}): StatTile[] {
  const { round, bet, settled } = input;
  // games#0: after the card limit skipping is closed — the tile says so instead of "Free"
  const skips: StatTile =
    round && !settled && round.skipAllowed === false
      ? { id: 'skips', label: 'Skips', value: 'Closed · card limit', tone: 'neutral', short: 'Closed' }
      : { id: 'skips', label: 'Skips', value: 'Free · no payout change', tone: 'neutral', short: 'Free' };
  if (round && settled && bet) {
    return [
      { id: 'result', label: 'Run result', value: x(round.multiplier), tone: round.status === 'lost' ? 'danger' : 'brand' },
      { id: 'paid', label: 'Paid to balance', value: bet.payout, tone: 'neutral', credits: true },
      { id: 'calls', label: 'Right calls', value: callsLine(round), tone: 'neutral' },
      skips,
    ];
  }
  if (round) {
    return [
      { id: 'multiplier', label: 'Run multiplier', value: x(round.multiplier), tone: round.rightCalls > 0 ? 'brand' : 'neutral' },
      {
        id: 'cashout',
        label: 'Cash-out value',
        value: round.cashOutValue ?? '—',
        tone: 'neutral',
        credits: !!round.cashOutValue,
      },
      { id: 'calls', label: 'Right calls', value: callsLine(round), tone: 'neutral', short: String(round.rightCalls) },
      skips,
    ];
  }
  return [
    { id: 'multiplier', label: 'Run multiplier', value: x('1.00'), tone: 'neutral' },
    { id: 'cashout', label: 'Cash-out value', value: '—', tone: 'neutral' },
    { id: 'calls', label: 'Right calls', value: 'None yet', tone: 'neutral', short: '0' },
    skips,
  ];
}

const profitOf = (payout: string, stake: string) => money(payout).minus(money(stake)).toFixed(2);

export interface ProfitBox {
  label: string;
  /** DEMO credits (raw decimal string), shown signed. */
  value: string;
  tone: Tone;
  sub: string;
}

/** "Run profit" tile of the bet panel (open run: what a cash-out pays; settled: how the last run ended). */
export function profitBox(input: {
  round: HiloRoundView | null;
  bet: Pick<HiloBetView, 'stake' | 'payout' | 'net'> | null;
  settled: boolean;
  stake: string | null;
}): ProfitBox {
  const { round, bet, settled, stake } = input;
  if (round && settled && bet) {
    const lost = round.status === 'lost';
    return {
      label: lost ? `Last run · ended on call ${round.rightCalls + 1}` : `Last run · cashed out at ${x(round.multiplier)}`,
      value: bet.net,
      tone: lost ? 'danger' : 'brand',
      sub: lost
        ? `Stake lost · the run ended after ${round.rightCalls} right call${round.rightCalls === 1 ? '' : 's'}`
        : `${formatAmount(bet.payout)} DEMO paid to your balance`,
    };
  }
  if (round && round.status === 'active') {
    if (round.cashOutValue && bet) {
      return {
        label: `Run profit (${x(round.multiplier)})`,
        value: profitOf(round.cashOutValue, bet.stake),
        tone: 'brand',
        sub: `Cash out now to receive ${formatAmount(round.cashOutValue)} DEMO`,
      };
    }
    return {
      label: 'Run profit (1.00×)',
      value: '0.00',
      tone: 'neutral',
      sub: 'Make a right call — you can cash out after your first one.',
    };
  }
  return {
    label: 'Run profit',
    value: '0.00',
    tone: 'neutral',
    sub: stake ? `Your ${formatAmount(stake)} DEMO stake rides on every call until you cash out.` : 'Enter a bet amount to start a run.',
  };
}

/** The line under the cards: what to do now, or what just happened. */
export function statusLine(input: {
  round: HiloRoundView | null;
  settled: boolean;
  landing: boolean;
  offline: boolean;
  starting: boolean;
}): { tone: 'info' | 'win' | 'lose' | 'offline'; text: string } | null {
  const { round, settled, landing, offline, starting } = input;
  if (offline) return { tone: 'offline', text: 'Offline — reconnecting… your last move was saved on the server.' };
  if (starting) return { tone: 'info', text: 'Starting the run — drawing the first card from a fresh 52-card deck.' };
  if (landing) return { tone: 'info', text: 'Turning the card…' };
  if (!round) return null;
  if (settled && round.status === 'lost')
    return { tone: 'lose', text: 'Every card is independent — a losing run does not make the next one more likely to win.' };
  if (settled && round.status === 'cashed_out')
    return { tone: 'win', text: `Cashed out at ${x(round.multiplier)} after ${round.rightCalls} right call${round.rightCalls === 1 ? '' : 's'}.` };
  if (round.status === 'active')
    return {
      tone: 'info',
      text: round.rightCalls
        ? 'Call the next card, skip it for free, or cash out.'
        : 'Call higher or lower, or skip the card for free — you can cash out after your first right call.',
    };
  return null;
}

// ── results & history ─────────────────────────────────────────────────────────────────────────

/** The step that ended a lost run (the wrong call) with the card it was made on. */
export function lostStep(round: Pick<HiloRoundView, 'start' | 'steps'>): { call: Call; from: string; card: string } | null {
  let prev = round.start;
  for (const s of round.steps) {
    if (s.action !== 'skip' && s.win === false) return { call: s.action, from: prev, card: s.card };
    prev = s.card;
  }
  return null;
}

/**
 * A settled run read back by id (`GET /games/bets/:id`, e.g. after it was finished in another tab or on another device)
 * has no `round` view. Rebuild it from the stored outcome (start card, steps, status, multiplier) so the card, the stat
 * tiles and the "This run" strip match the banner. Anything missing or unexpected returns the bet unchanged.
 */
export function withSettledRound(bet: HiloBetView): HiloBetView {
  if (bet.round || bet.status !== 'settled') return bet;
  const o = bet.outcome ?? {};
  const status = o.status;
  if ((status !== 'lost' && status !== 'cashed_out') || typeof o.start !== 'string' || !Array.isArray(o.steps)) return bet;
  const last = o.steps[o.steps.length - 1];
  const round: HiloRoundView = {
    status,
    start: o.start,
    current: last ? last.card : o.start,
    steps: o.steps,
    multiplier: o.multiplier ?? bet.multiplier ?? '0.00',
    rightCalls: o.steps.filter((s) => s.win === true).length,
    offer: null,
    cashOutValue: null,
    maxPayout: hilo.HILO_RULES.maxPayout,
  };
  return { ...bet, round };
}

/** Copy of the result banner (real settled run only). */
export function resultCopy(bet: HiloBetView): { headline: string; detail: string } {
  const round = bet.round;
  if (!round) return { headline: 'Run settled', detail: 'High Card' };
  if (round.status === 'lost') {
    const l = lostStep(round);
    if (!l) return { headline: 'Wrong call — the run ended', detail: 'High Card' };
    const word = l.call === 'higher_or_same' ? 'higher or same' : 'lower or same';
    const rel = rankOf(l.card) > rankOf(l.from) ? 'higher than' : 'lower than';
    const o = offerFor(l.from)[l.call];
    const mult = runMultiplierBefore(round);
    return {
      headline: `Wrong call — ${cardWords(l.card).toLowerCase()} is ${rel} ${RANK_WORD[rankOf(l.from) - 1]!.toLowerCase()}`,
      detail: `High Card · you called ${word}${o ? ` (${o.chance}%)` : ''} · the run was at ${mult}×`,
    };
  }
  return {
    headline: `Cashed out at ${x(round.multiplier)} — ${returnWords(bet.payout, bet.net)}`,
    detail: `High Card · ${round.rightCalls} right call${round.rightCalls === 1 ? '' : 's'} in a row`,
  };
}

/** The run multiplier the wrong call was made at (truncated like the server). */
function runMultiplierBefore(round: Pick<HiloRoundView, 'start' | 'steps'>): string {
  const wrong = round.steps.findIndex((s) => s.action !== 'skip' && s.win === false);
  const upto = wrong < 0 ? round.steps : round.steps.slice(0, wrong);
  return runExact({ start: round.start, steps: upto }).toDecimalPlaces(2, 1).toFixed(2);
}

/** "2.15×" / "0.00×" — the pill of the recent-results strip and the multiplier column. */
export function multiplierLabel(bet: Pick<HiloBetView, 'outcome' | 'multiplier'>): string {
  const m = bet.outcome?.multiplier ?? (bet.multiplier ? money(bet.multiplier).toFixed(2) : null);
  return m ? `${m}×` : '—';
}

/** The pill text: "Cashed 3.40×" / "Lost 0.00×" (a word as well as the colour). */
export function recentLabel(bet: Pick<HiloBetView, 'outcome' | 'multiplier' | 'win'>): string {
  return `${bet.win ? 'Cashed' : 'Lost'} ${multiplierLabel(bet)}`;
}

/** Right calls of a stored run. */
export const rightCallsOf = (bet: Pick<HiloBetView, 'outcome'>): number =>
  (bet.outcome?.steps ?? []).filter((s) => s.win === true).length;

/** One-line summary of a run for cards ("3 right calls · 2.15×"). */
export function runSummary(bet: HiloBetView): string {
  const n = rightCallsOf(bet);
  return `${n} right call${n === 1 ? '' : 's'} · ${multiplierLabel(bet)}`;
}

/** How the run ended ("Cashed out" / "Wrong call" / "In play"). */
export function endLabel(bet: Pick<HiloBetView, 'status' | 'outcome'>): string {
  if (bet.status === 'active') return 'In play';
  return bet.outcome?.status === 'lost' ? 'Wrong call' : 'Cashed out';
}

/** The verifier's one-line description of a (replayed or recorded) outcome: "7♣ → H✓ J♦ → L✓ 4♠ · cashed out at 2.15×". */
export function describeOutcome(o: Record<string, unknown>): string {
  const s = o as Partial<hilo.HiloState>;
  if (typeof s.start !== 'string' || !Array.isArray(s.steps)) return JSON.stringify(o);
  const parts = [cardShort(s.start)];
  for (const st of s.steps) {
    const tag = st.action === 'skip' ? 'skip' : `${st.action === 'higher_or_same' ? 'higher' : 'lower'} ${st.win ? '✓' : '✗'}`;
    parts.push(`${tag} → ${cardShort(st.card)}`);
  }
  const end = s.status === 'lost' ? 'run lost' : `cashed out at ${s.multiplier}×`;
  return `${parts.join(' · ')} · ${end}`;
}

// ── auto-play ────────────────────────────────────────────────────────────────────────────────

export const AUTO_MAX_CALLS = 20;

/**
 * Auto-play's call: the offered call with the HIGHER chance (a tie → higher or same). It is a fixed, published rule — no
 * call can be made against the odds, and a call that cannot lose is never offered (so never chosen).
 */
export function autoCall(offer: Record<Call, HiloOffer | null> | null): Call | null {
  const hi = offer?.higher_or_same ?? null;
  const lo = offer?.lower_or_same ?? null;
  if (hi && lo) return money(lo.chance).gt(money(hi.chance)) ? 'lower_or_same' : 'higher_or_same';
  if (hi) return 'higher_or_same';
  if (lo) return 'lower_or_same';
  return null;
}

/** Problem with the "right calls per run" auto-play setting (null = fine): a whole number from 1 to AUTO_MAX_CALLS. */
export function autoGoalProblem(value: string): string | null {
  if (!/^\d+$/.test(value)) return 'Enter a whole number of calls.';
  const n = Number(value);
  if (n < 1) return 'Make at least 1 right call per run.';
  if (n > AUTO_MAX_CALLS) return `At most ${AUTO_MAX_CALLS} calls per run.`;
  return null;
}
