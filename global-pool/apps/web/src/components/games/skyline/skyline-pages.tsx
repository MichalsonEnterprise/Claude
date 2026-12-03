'use client';

import { formatCount } from '@gp/shared/format';
import { formatAmount, money } from '@gp/shared/money';
import { CircleCheck, CircleX } from 'lucide-react';
import * as React from 'react';

import { CreditsAmount, shortHash } from '@/components/games/kit';
import {
  InstantFairnessPage,
  InstantHistoryPage,
  type InstantFairnessConfig,
  type InstantGameMeta,
  type InstantHistoryConfig,
} from '@/components/games/kit/instant-pages';
import { cn } from '@/lib/utils';

import {
  INFO,
  NAME,
  SLUG,
  describeSkylineOutcome,
  isSkylineOutcome,
  limboDraw,
  multLabel,
  resultLabel,
  winChanceLabel,
  type SkylineBet,
} from './skyline-math';
import { SKYLINE_ROUTES } from './routes';

export const SKYLINE_GAME: InstantGameMeta = {
  slug: SLUG,
  name: NAME,
  noun: 'round',
  nounPlural: 'rounds',
  refPrefix: INFO.refPrefix,
  refExample: 'SK-55871',
  art: 'skyline',
  routes: { play: SKYLINE_ROUTES.play, myBets: SKYLINE_ROUTES.myRounds, fairness: SKYLINE_ROUTES.fairness },
};

/** The result of a round next to Win / Lose (icon + word, never colour alone). */
export function ResultPill({ bet }: { bet: SkylineBet }) {
  if (!isSkylineOutcome(bet.outcome)) return <span className="text-text-tertiary">—</span>;
  const win = bet.win === true;
  return (
    <span
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-label-s tabular-nums',
        win ? 'border-border-brand bg-brand-tint text-text-brand' : 'border-border-danger bg-status-danger-tint text-text-danger',
      )}
    >
      {win ? <CircleCheck aria-hidden className="size-3.5" /> : <CircleX aria-hidden className="size-3.5" />}
      {resultLabel(bet)}
      <span className="sr-only">{win ? ' win' : ' no win'}</span>
    </span>
  );
}

function RoundDetail({ bet }: { bet: SkylineBet }) {
  if (!isSkylineOutcome(bet.outcome)) {
    return (
      <p className="text-body-s text-text-secondary" data-testid="round-detail">
        Not replayable (legacy demo record) — it was written before the Skyline engine and has no recorded result.
      </p>
    );
  }
  const o = bet.outcome;
  return (
    <div className="flex flex-col gap-2" data-testid="round-detail">
      <p className="text-body-s text-text-primary">
        {describeSkylineOutcome(o)}
        <span className="text-text-secondary"> · win chance {winChanceLabel(o.target)}% · {bet.win ? `paid ${formatAmount(bet.payout)} DEMO` : 'stake lost'}</span>
      </p>
    </div>
  );
}

const HISTORY: InstantHistoryConfig<SkylineBet> = {
  game: SKYLINE_GAME,
  outcomes: [
    { id: 'win', label: 'Wins' },
    { id: 'lose', label: 'Losses' },
  ],
  extraHeader: 'Target',
  extraCell: (b) => (isSkylineOutcome(b.outcome) ? `${multLabel(b.outcome.target)} · ${winChanceLabel(b.outcome.target)}%` : '—'),
  resultHeader: 'Result',
  resultCell: (b) => <ResultPill bet={b} />,
  multiplierCell: (b) => (b.win && isSkylineOutcome(b.outcome) ? multLabel(b.outcome.target) : '—'),
  rowDisc: (b) => (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md',
        b.win ? 'bg-brand-tint text-icon-brand' : 'bg-status-danger-tint text-text-danger',
      )}
    >
      {b.win ? <CircleCheck aria-hidden className="size-5" /> : <CircleX aria-hidden className="size-5" />}
    </span>
  ),
  rowSummary: (b) =>
    isSkylineOutcome(b.outcome) ? `result ${multLabel(b.outcome.result)} · target ${multLabel(b.outcome.target)}` : 'Legacy demo record · not replayable',
  rowResult: (b) => ({ label: b.win ? 'Win' : 'Lose', tone: b.win ? 'profit' : 'below' }),
  detail: (b) => <RoundDetail bet={b} />,
  detailText: (b) => (isSkylineOutcome(b.outcome) ? [`result: ${b.outcome.result}× · target: ${b.outcome.target}×`] : ['legacy demo record — not replayable']),
  kpis: (s, period) => [
    { label: `Rounds · ${period}`, value: String(s.bets), sub: 'Skyline only' },
    { label: 'Wagered', value: <CreditsAmount value={s.wagered} />, sub: `${s.bets} round${s.bets === 1 ? '' : 's'} · Fees 0.00` },
    {
      label: 'Net result',
      value: <CreditsAmount value={s.net} signed />,
      sub: `${s.wins ?? 0} win${s.wins === 1 ? '' : 's'} · ${s.losses ?? 0} loss${s.losses === 1 ? '' : 'es'}`,
      tone: money(s.net).gt(0) ? 'text-text-success' : money(s.net).lt(0) ? 'text-text-danger' : undefined,
    },
    {
      label: 'Wins',
      value: s.bets ? `${s.wins ?? 0} of ${s.bets}` : '—',
      sub: 'Your chance depends on each target — 99 ÷ target',
    },
  ],
  footnote: 'History is a record, not a strategy: past results never predict the next one. Every round has the win chance of its own target (99 ÷ target) and a 1.00 % house edge.',
  searchPlaceholder: 'Search round ID or nonce',
  searchHint: 'Use a round ID like SK-55871 or a nonce like 418.',
};

/** My rounds — period, outcome, search, KPIs, table / cards with an expandable detail row. */
export function MyRoundsPage() {
  return <InstantHistoryPage cfg={HISTORY} />;
}

// ── fairness ───────────────────────────────────────────────────────────────────────────────────

const FAIRNESS: InstantFairnessConfig<SkylineBet> = {
  game: SKYLINE_GAME,
  recorded: (b) => (isSkylineOutcome(b.outcome) ? describeSkylineOutcome(b.outcome) : null),
  computed: (o) => describeSkylineOutcome(o),
  stepsTitle: 'How a result is decided',
  steps: (b, v) => {
    const o = b && isSkylineOutcome(b.outcome) ? b.outcome : null;
    let draw: ReturnType<typeof limboDraw> | null = null;
    if (v?.verify.serverSeed) {
      try {
        draw = limboDraw({ serverSeed: v.verify.serverSeed, clientSeed: v.verify.clientSeed, nonce: v.verify.nonce });
      } catch {
        draw = null;
      }
    }
    return [
      ['Commit', 'Before you bet, we show SHA-256 of the server seed. It can’t change afterwards.'],
      [
        'Combine',
        `HMAC-SHA256(server seed, client seed : nonce : 0)${b ? ` — your client seed and nonce ${b.fairness.nonce} are mixed in` : ''}. The first 7 bytes are used.`,
      ],
      [
        'Take 52 bits',
        draw
          ? `H = the top 52 bits of those 7 bytes = ${formatCount(draw.h)} (a whole number from 0 to 2⁵² − 1).`
          : 'H = the top 52 bits of those 7 bytes, a whole number from 0 to 2⁵² − 1 (revealed once you rotate your seed pair).',
      ],
      [
        'Map to a result',
        `result = floor(99 · 2⁵² ÷ (2⁵² − H)) ÷ 100, never below 1.00×.${o ? ` Here: ${multLabel(o.result)}.` : ''}`,
      ],
      [
        'Compare and pay',
        o && b
          ? `${multLabel(o.result)} ${b.win ? '≥' : '<'} ${multLabel(o.target)} → ${b.win ? `win: ${formatAmount(b.stake)} × ${o.target} = ${formatAmount(b.payout)} DEMO` : 'no win — the stake is lost'}.`
          : 'A result at or above your target wins bet × target; below it the stake is lost. Win chance = 99 ÷ target.',
      ],
    ];
  },
  toolLines: (v, check, bet) => {
    const seed = v.verify.serverSeed;
    const o = isSkylineOutcome(bet.outcome) ? bet.outcome : null;
    let draw: ReturnType<typeof limboDraw> | null = null;
    if (seed) {
      try {
        draw = limboDraw({ serverSeed: seed, clientSeed: v.verify.clientSeed, nonce: v.verify.nonce });
      } catch {
        draw = null;
      }
    }
    return [
      [`server_seed = "${seed ? shortHash(seed, 8, 7) : '(secret until you rotate)'}"`, '# revealed at rotation'],
      [`sha256(server_seed) == "${shortHash(v.verify.serverSeedHash, 8, 8)}"`, seed && check?.commitmentValid ? '# ✓ matches commitment' : '# commitment'],
      [`h = HMAC_SHA256(key=server_seed, msg="${v.verify.clientSeed}:${v.verify.nonce}:0")`, ''],
      ['H = int(h[0:7], "big") >> 4', draw ? `# 52 bits → ${draw.h.toString()}` : '# 52 bits'],
      ['result = floor(99 * 2**52 / (2**52 - H)) / 100  # min 1.00', o ? `# → ${o.result}` : ''],
      [`win = result >= ${o?.target ?? 'target'}`, o ? `# → ${bet.win ? 'true' : 'false'}` : ''],
    ];
  },
  toolNote: 'The byte order and the formula are published in the rules; they never depend on your bet size or your target.',
  verifiedBody: (b) =>
    isSkylineOutcome(b.outcome)
      ? `HMAC-SHA256(server seed, client seed:nonce:0) reproduces ${multLabel(b.outcome.result)} against the ${multLabel(b.outcome.target)} target — the recorded result.`
      : 'the recorded result is reproduced.',
};

/** Provably fair: verify a round in the browser, your seeds, the published steps. */
export function SkylineFairnessPage() {
  return <InstantFairnessPage cfg={FAIRNESS} />;
}
