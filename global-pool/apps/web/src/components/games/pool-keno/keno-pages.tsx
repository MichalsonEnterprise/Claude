'use client';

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
import { netClassOf } from '@/components/games/kit/instant-stage';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import { KenoArt } from './keno-art';
import {
  DRAWN,
  INFO,
  NAME,
  SLUG,
  describeKenoOutcome,
  drawLabel,
  drawSteps,
  fmtMult,
  hitsWord,
  isKenoOutcome,
  joinNumbers,
  outcomeChance,
  sortedAsc,
  tableName,
  type KenoBet,
} from './keno-math';
import { KENO_ROUTES } from './routes';

export const KENO_GAME: InstantGameMeta = {
  slug: SLUG,
  name: NAME,
  noun: 'draw',
  nounPlural: 'draws',
  refPrefix: INFO.refPrefix,
  refExample: 'PK-11872',
  artNode: <KenoArt />,
  gradient: 'amber',
  routes: { play: KENO_ROUTES.play, myBets: KENO_ROUTES.myDraws, fairness: KENO_ROUTES.fairness },
};

const RESULT_TONE = {
  profit: 'border-border-brand bg-brand-tint text-text-brand',
  even: 'border-border-default bg-surface-raised text-text-primary',
  below: 'border-border-danger bg-status-danger-tint text-text-danger',
} as const;

/** How a draw ended ("3 of 6 · 2.50×"), as a pill — or a neutral dash for a row that is not in the published format. */
export function HitsPill({ bet }: { bet: KenoBet }) {
  if (!isKenoOutcome(bet.outcome)) return <span className="text-text-tertiary">—</span>;
  return (
    <span className={cn('inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-label-s tabular-nums', RESULT_TONE[netClassOf(bet.net)])}>
      {bet.outcome.hits.length} of {bet.outcome.picks.length}
      <span aria-hidden>·</span>
      {fmtMult(bet.multiplier ?? bet.outcome.multiplier)}
    </span>
  );
}

const tableOfBet = (b: KenoBet): string => (isKenoOutcome(b.outcome) ? tableName(b.outcome.risk, b.outcome.picks.length) : '—');

/** Numbers of a draw with the hits marked: picks first (hit = bold + check), then the full draw in draw order. */
function NumberChips({ list, hits, label }: { list: readonly number[]; hits: readonly number[]; label: string }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={label}>
      {list.map((n) => {
        const hit = hits.includes(n);
        return (
          <li
            key={n}
            className={cn(
              'inline-flex h-7 min-w-8 items-center justify-center gap-0.5 rounded-md border px-1.5 text-label-s tabular-nums',
              hit ? 'border-brand bg-brand text-text-on-primary' : 'border-border-default bg-surface-raised text-text-primary',
            )}
          >
            {hit && <CircleCheck aria-hidden className="size-3" />}
            {n}
            {hit && <span className="sr-only"> (hit)</span>}
          </li>
        );
      })}
    </ul>
  );
}

function DrawDetail({ bet }: { bet: KenoBet }) {
  const o = isKenoOutcome(bet.outcome) ? bet.outcome : null;
  if (!o) {
    return (
      <p className="text-body-s text-text-secondary" data-testid="draw-detail">
        Not replayable (legacy demo record) — it was written before the Pool Keno engine and has no recorded numbers.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="draw-detail">
      <p className="text-body-s text-text-primary">
        {tableName(o.risk, o.picks.length)} · {hitsWord(o.hits.length)} → {fmtMult(o.multiplier)}
        <span className="text-text-secondary"> · chance {outcomeChance(o)}%</span>
      </p>
      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-text-tertiary">Your picks</span>
        <NumberChips list={sortedAsc(o.picks)} hits={o.hits} label="Your picks, hits marked" />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-text-tertiary">Drawn, in draw order</span>
        <NumberChips list={o.drawn} hits={o.hits} label="Drawn numbers, hits marked" />
      </div>
    </div>
  );
}

const WORD = { profit: 'Profit', even: 'Bet back', below: 'No win' } as const;
const wordOf = (b: KenoBet) => WORD[netClassOf(b.net)];

const HISTORY: InstantHistoryConfig<KenoBet> = {
  game: KENO_GAME,
  outcomes: [
    { id: 'win', label: 'Profit' },
    { id: 'push', label: 'Bet back' },
    { id: 'lose', label: 'No win' },
  ],
  extraHeader: 'Table',
  extraCell: tableOfBet,
  resultHeader: 'Hits',
  resultCell: (b) => <HitsPill bet={b} />,
  multiplierCell: (b) => fmtMult(b.multiplier),
  rowDisc: (b) => (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md border text-label-s tabular-nums',
        RESULT_TONE[netClassOf(b.net)],
      )}
    >
      {isKenoOutcome(b.outcome) ? `${b.outcome.hits.length}/${b.outcome.picks.length}` : '—'}
    </span>
  ),
  rowSummary: (b) =>
    isKenoOutcome(b.outcome) ? `${tableOfBet(b)} · ${drawLabel(b)}` : 'Legacy demo record · not replayable',
  rowResult: (b) => ({ label: wordOf(b), tone: netClassOf(b.net) }),
  detail: (b) => <DrawDetail bet={b} />,
  detailText: (b) =>
    isKenoOutcome(b.outcome)
      ? [
          `table: ${b.outcome.picks.length} picks · ${b.outcome.risk}`,
          `picks: ${joinNumbers(sortedAsc(b.outcome.picks))}`,
          `drawn (in order): ${joinNumbers(b.outcome.drawn)}`,
          `hits: ${b.outcome.hits.length} → ${fmtMult(b.outcome.multiplier)}`,
        ]
      : ['legacy demo record — not replayable'],
  kpis: (s, period) => {
    const wagered = money(s.wagered);
    const share = wagered.isZero() ? null : money(s.returned).div(wagered).times(100).toDecimalPlaces(2, 1).toFixed(2);
    return [
      { label: `Draws · ${period}`, value: String(s.bets), sub: 'Pool Keno only' },
      { label: 'Wagered', value: <CreditsAmount value={s.wagered} />, sub: `${s.bets} draw${s.bets === 1 ? '' : 's'} · Fees 0.00` },
      {
        label: 'Net result',
        value: <CreditsAmount value={s.net} signed />,
        sub: s.outcomes ? `${s.outcomes.win} profit · ${s.outcomes.push} bet back · ${s.outcomes.lose} no win` : '—',
        tone: money(s.net).gt(0) ? 'text-text-success' : money(s.net).lt(0) ? 'text-text-danger' : undefined,
      },
      {
        label: 'Returned',
        value: <CreditsAmount value={s.returned} />,
        sub: share === null ? 'No draws in this view' : `${share}% of wagered · published RTP is a long-run figure`,
      },
    ];
  },
  footnote:
    'History is a record, not a strategy: a number is never "due". Every draw is a fresh shuffle fixed by your seeds, and the published paytable does not change with your bet size or your last result.',
  searchPlaceholder: 'Search draw ID or nonce',
  searchHint: 'Use a draw ID like PK-11872 or a nonce like 418.',
};

/** My draws — period, outcome, search, KPIs, table / cards with an expandable detail row. */
export function MyKenoDrawsPage() {
  return <InstantHistoryPage cfg={HISTORY} />;
}

// ── fairness ───────────────────────────────────────────────────────────────────────────────────

/** "How the 10 numbers are drawn": the 4 bytes and the swap behind every step, recomputed in the browser from the stream. */
export function DrawStepsTable({
  seed,
  recordedDrawn,
  picks,
}: {
  seed: { serverSeed: string; clientSeed: string; nonce: number };
  recordedDrawn: readonly number[];
  picks: readonly number[];
}) {
  const steps = React.useMemo(() => {
    try {
      return drawSteps(seed);
    } catch {
      return null;
    }
  }, [seed]);
  if (!steps) return null;
  const all = steps.every((s, i) => s.number === recordedDrawn[i]);
  return (
    <div className="flex flex-col gap-3" data-testid="draw-steps">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-body-m-strong text-text-primary">How the {DRAWN} numbers are drawn</h3>
          <p className="text-caption text-text-tertiary">
            Shuffle 1…40; step n swaps position n with a random position among the numbers left. The first {DRAWN} positions are the draw.
          </p>
        </div>
        <DemoBadge size="xs" />
      </div>
      <div className="no-scrollbar relative overflow-x-auto rounded-lg border border-border-subtle">
        <table className="w-full border-collapse text-left text-body-s">
          <caption className="sr-only">Pool Keno draw steps recomputed from the revealed seeds</caption>
          <thead className="bg-bg-secondary text-overline text-text-tertiary uppercase">
            <tr>
              <th scope="col" className="h-9 px-3 font-semibold">Step</th>
              <th scope="col" className="px-3 font-semibold">4 bytes</th>
              <th scope="col" className="px-3 font-semibold">Numbers left</th>
              <th scope="col" className="px-3 font-semibold">Value mod left</th>
              <th scope="col" className="px-3 font-semibold">Swapped with position</th>
              <th scope="col" className="px-3 font-semibold">Drawn</th>
              <th scope="col" className="px-3 font-semibold"><span className="sr-only">Matches the recorded draw</span></th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => {
              const ok = s.number === recordedDrawn[i];
              const hit = picks.includes(s.number);
              return (
                <tr key={s.step} className="border-t border-border-subtle">
                  <td className="h-9 px-3 tabular-nums">{s.step}</td>
                  <td className="px-3 font-mono text-mono-s text-text-primary">
                    {s.hex}
                    {s.rejected > 0 && <span className="text-text-tertiary"> (+{s.rejected} rejected)</span>}
                  </td>
                  <td className="px-3 tabular-nums text-text-secondary">{s.range}</td>
                  <td className="px-3 tabular-nums text-text-secondary">{s.offset}</td>
                  <td className="px-3 tabular-nums text-text-secondary">
                    {s.step} + {s.offset} = {s.from}
                  </td>
                  <td className={cn('px-3 text-label-m tabular-nums', hit ? 'text-text-brand' : 'text-text-primary')}>
                    {s.number}
                    {hit && <span className="ml-1 text-caption">· your pick</span>}
                  </td>
                  <td className="px-3">
                    {ok ? (
                      <CircleCheck aria-label="matches the recorded draw" className="size-4 text-icon-brand" />
                    ) : (
                      <CircleX aria-label="does not match the recorded draw" className="size-4 text-text-danger" />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p
        className={cn('text-body-s', all ? 'text-text-secondary' : 'text-text-danger')}
        role={all ? undefined : 'alert'}
        data-testid="draw-steps-summary"
      >
        {all
          ? `All ${steps.length} drawn numbers reproduce the recorded draw: ${joinNumbers(steps.map((s) => s.number))}.`
          : 'At least one drawn number does not reproduce the recorded draw.'}
      </p>
    </div>
  );
}

const FAIRNESS: InstantFairnessConfig<KenoBet> = {
  game: KENO_GAME,
  recorded: (b) => (isKenoOutcome(b.outcome) ? describeKenoOutcome(b.outcome) : null),
  computed: (o) => describeKenoOutcome(o),
  stepsTitle: 'How a draw is decided',
  steps: (b) => {
    const o = b && isKenoOutcome(b.outcome) ? b.outcome : null;
    return [
      ['Commit', 'Before you bet, we show SHA-256 of the server seed. It can’t change afterwards.'],
      [
        'Combine',
        `HMAC-SHA256(server seed, client seed : nonce : cursor) gives 32 bytes per block${b ? ` — your client seed and nonce ${b.fairness.nonce} are mixed in` : ''}. Each step of the shuffle reads 4 bytes.`,
      ],
      [
        'Shuffle 1…40',
        'Forward Fisher–Yates: step n swaps position n with uniformInt(n, 40) of the numbers left — no number can come up twice and every number has the same chance.',
      ],
      [
        'Take the first 10',
        o ? `The first ${DRAWN} positions are the draw, in this order: ${joinNumbers(o.drawn)}.` : `The first ${DRAWN} positions of the shuffled 1…40 are the draw.`,
      ],
      [
        'Count your hits & pay',
        o && b
          ? `${hitsWord(o.hits.length)} of your ${o.picks.length} picks (${o.hits.length ? joinNumbers(sortedAsc(o.hits)) : 'none'}) → ${fmtMult(o.multiplier)} on the published ${tableName(o.risk, o.picks.length)} table: ${formatAmount(b.stake)} → ${formatAmount(b.payout)} DEMO.`
          : 'Payout = bet × the multiplier the table publishes for your number of hits (chance of each count shown before you bet).',
      ],
    ];
  },
  toolLines: (v, check, bet) => {
    const seed = v.verify.serverSeed;
    const o = isKenoOutcome(bet.outcome) ? bet.outcome : null;
    return [
      [`server_seed = "${seed ? shortHash(seed, 8, 7) : '(secret until you rotate)'}"`, '# revealed at rotation'],
      [`sha256(server_seed) == "${shortHash(v.verify.serverSeedHash, 8, 8)}"`, seed && check?.commitmentValid ? '# ✓ matches commitment' : '# commitment'],
      [`stream = HMAC_SHA256(server_seed, "${v.verify.clientSeed}:${v.verify.nonce}:" + block) …`, '# 32 bytes per block'],
      ['a = [1, 2, …, 40]; for i in 0..9: j = i + u32() % (40 - i); swap(a[i], a[j])', '# u32 = next 4 bytes, rejecting the biased tail'],
      ['drawn = a[0:10]', o ? `# ${joinNumbers(o.drawn)}` : ''],
      ['hits = [p for p in picks if p in drawn]; payout = bet × TABLE[risk][len(picks)][len(hits)]', o ? `# ${o.hits.length} hits → ${fmtMult(o.multiplier)}` : ''],
    ];
  },
  toolNote: 'The paytables are published in the rules; they never depend on your bet size or your previous draws.',
  verifiedBody: (b) =>
    isKenoOutcome(b.outcome)
      ? `the shuffle of 1…40 reproduces all ${DRAWN} drawn numbers (${joinNumbers(b.outcome.drawn)}) → ${hitsWord(b.outcome.hits.length)} → ${fmtMult(b.outcome.multiplier)} — the recorded result.`
      : 'the recorded result is reproduced.',
  extra: (_v, bet, _check, seed) => {
    if (!isKenoOutcome(bet.outcome)) return null;
    return <DrawStepsTable seed={seed} recordedDrawn={bet.outcome.drawn} picks={bet.outcome.picks} />;
  },
};

/** Provably fair: verify a draw in the browser (the shuffle behind the 10 numbers), your seeds, the published steps. */
export function PoolKenoFairnessPage() {
  return <InstantFairnessPage cfg={FAIRNESS} />;
}
