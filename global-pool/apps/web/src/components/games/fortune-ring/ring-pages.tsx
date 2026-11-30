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

import {
  INFO,
  NAME,
  SLUG,
  describeWheelOutcome,
  fmtMult,
  isWheelOutcome,
  layoutMultiplier,
  ringName,
  segmentDerivation,
  spinLabel,
  tierChance,
  type FortuneBet,
} from './ring-math';
import { RING_ROUTES } from './routes';

export const RING_GAME: InstantGameMeta = {
  slug: SLUG,
  name: NAME,
  noun: 'spin',
  nounPlural: 'spins',
  refPrefix: INFO.refPrefix,
  refExample: 'FR-20934',
  art: 'fortune-ring',
  routes: { play: RING_ROUTES.play, myBets: RING_ROUTES.mySpins, fairness: RING_ROUTES.fairness },
};

const RESULT_TONE = {
  profit: 'border-border-brand bg-brand-tint text-text-brand',
  even: 'border-border-default bg-surface-raised text-text-primary',
  below: 'border-border-danger bg-status-danger-tint text-text-danger',
} as const;

/** The segment a spin landed on, as a pill — or a neutral dash for a row that is not in the published format. */
export function SegmentPill({ bet }: { bet: FortuneBet }) {
  if (!isWheelOutcome(bet.outcome)) return <span className="text-text-tertiary">—</span>;
  return (
    <span className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-label-s tabular-nums', RESULT_TONE[netClassOf(bet.net)])}>
      #{bet.outcome.segment + 1}
      <span aria-hidden>·</span>
      {spinLabel(bet)}
    </span>
  );
}

const ringOf = (b: FortuneBet): string => (isWheelOutcome(b.outcome) ? ringName(b.outcome.risk, b.outcome.segments) : '—');

function SpinDetail({ bet }: { bet: FortuneBet }) {
  const o = isWheelOutcome(bet.outcome) ? bet.outcome : null;
  if (!o) {
    return (
      <p className="text-body-s text-text-secondary" data-testid="spin-detail">
        Not replayable (legacy demo record) — it was written before the Fortune Ring engine and has no recorded segment.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="spin-detail">
      <p className="text-body-s text-text-primary">
        {ringName(o.risk, o.segments)} · pointer landed on segment {o.segment + 1} of {o.segments} → {fmtMult(o.multiplier)}
        <span className="text-text-secondary"> · chance {tierChance(o)}%</span>
      </p>
      <p className="break-words font-mono text-mono-s text-text-secondary">
        segment = u32 mod {o.segments} = {o.segment} → segment {o.segment + 1}
      </p>
    </div>
  );
}

const WORD = { profit: 'Profit', even: 'Bet back', below: 'No win' } as const;
const wordOf = (b: FortuneBet) => WORD[netClassOf(b.net)];

const HISTORY: InstantHistoryConfig<FortuneBet> = {
  game: RING_GAME,
  outcomes: [
    { id: 'win', label: 'Profit' },
    { id: 'lose', label: 'No win' },
  ],
  extraHeader: 'Ring',
  extraCell: ringOf,
  resultHeader: 'Landed',
  resultCell: (b) => <SegmentPill bet={b} />,
  multiplierCell: (b) => fmtMult(b.multiplier),
  rowDisc: (b) => (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md border text-label-s tabular-nums',
        RESULT_TONE[netClassOf(b.net)],
      )}
    >
      {isWheelOutcome(b.outcome) ? fmtMult(b.multiplier).replace('×', '') : '—'}
    </span>
  ),
  rowSummary: (b) =>
    isWheelOutcome(b.outcome)
      ? `${ringOf(b)} · segment ${b.outcome.segment + 1} → ${fmtMult(b.multiplier)}`
      : 'Legacy demo record · not replayable',
  rowResult: (b) => ({ label: wordOf(b), tone: netClassOf(b.net) }),
  detail: (b) => <SpinDetail bet={b} />,
  detailText: (b) =>
    isWheelOutcome(b.outcome)
      ? [
          `ring: ${b.outcome.risk} · ${b.outcome.segments} segments`,
          `segment: ${b.outcome.segment + 1} of ${b.outcome.segments} → ${fmtMult(b.outcome.multiplier)}`,
        ]
      : ['legacy demo record — not replayable'],
  kpis: (s, period) => {
    const wagered = money(s.wagered);
    const share = wagered.isZero() ? null : money(s.returned).div(wagered).times(100).toDecimalPlaces(2, 1).toFixed(2);
    return [
      { label: `Spins · ${period}`, value: String(s.bets), sub: 'Fortune Ring only' },
      { label: 'Wagered', value: <CreditsAmount value={s.wagered} />, sub: `${s.bets} spin${s.bets === 1 ? '' : 's'} · Fees 0.00` },
      {
        label: 'Net result',
        value: <CreditsAmount value={s.net} signed />,
        sub: s.outcomes ? `${s.outcomes.win} profit · ${s.outcomes.lose} no win` : '—',
        tone: money(s.net).gt(0) ? 'text-text-success' : money(s.net).lt(0) ? 'text-text-danger' : undefined,
      },
      {
        label: 'Returned',
        value: <CreditsAmount value={s.returned} />,
        sub: share === null ? 'No spins in this view' : `${share}% of wagered · published RTP is a long-run figure`,
      },
    ];
  },
  footnote:
    'History is a record, not a strategy: a spin never "owes" you a win. Every segment of a ring is equally likely on every spin, and the published layout does not change with your bet size or your last result.',
  searchPlaceholder: 'Search spin ID or nonce',
  searchHint: 'Use a spin ID like FR-20934 or a nonce like 418.',
};

/** My spins — period, outcome, search, KPIs, table / cards with an expandable detail row. */
export function MyRingSpinsPage() {
  return <InstantHistoryPage cfg={HISTORY} />;
}

// ── fairness ───────────────────────────────────────────────────────────────────────────────────

/** "How the segment is drawn": the 4 bytes behind the pointer, recomputed in the browser from the revealed seeds. */
export function SegmentDerivationTable({
  seed,
  recorded,
}: {
  seed: { serverSeed: string; clientSeed: string; nonce: number };
  recorded: { segments: number; segment: number; risk: 'low' | 'medium' | 'high'; multiplier: string };
}) {
  const d = React.useMemo(() => {
    try {
      return segmentDerivation(seed, recorded.segments);
    } catch {
      return null;
    }
  }, [seed, recorded.segments]);
  if (!d) return null;
  const published = layoutMultiplier({ ...recorded, risk: recorded.risk });
  const ok = d.index === recorded.segment && money(published).eq(money(recorded.multiplier));
  return (
    <div className="flex flex-col gap-3" data-testid="segment-derivation">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-body-m-strong text-text-primary">How the segment is drawn</h3>
          <p className="text-caption text-text-tertiary">
            The first 4 bytes of the stream, taken mod {d.range} — values at or above {d.limit.toLocaleString('en-US')} are rejected so no segment is favoured.
          </p>
        </div>
        <DemoBadge size="xs" />
      </div>
      <div className="no-scrollbar relative overflow-x-auto rounded-lg border border-border-subtle">
        <table className="w-full border-collapse text-left text-body-s">
          <caption className="sr-only">Fortune Ring segment draw recomputed from the revealed seeds</caption>
          <thead className="bg-bg-secondary text-overline text-text-tertiary uppercase">
            <tr>
              <th scope="col" className="h-9 px-3 font-semibold">Draw</th>
              <th scope="col" className="px-3 font-semibold">4 bytes</th>
              <th scope="col" className="px-3 font-semibold">As a number</th>
              <th scope="col" className="px-3 font-semibold">Accepted</th>
            </tr>
          </thead>
          <tbody>
            {d.draws.map((x, i) => (
              <tr key={i} className="border-t border-border-subtle">
                <td className="h-9 px-3 tabular-nums">{i + 1}</td>
                <td className="px-3 font-mono text-mono-s text-text-primary">{x.hex}</td>
                <td className="px-3 tabular-nums text-text-secondary">{x.u32.toLocaleString('en-US')}</td>
                <td className="px-3 text-text-secondary">{x.accepted ? 'Yes' : 'No — read the next 4 bytes'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-2 rounded-lg border border-border-subtle bg-bg-secondary p-3 text-body-s tablet:grid-cols-3">
        <div className="flex flex-col">
          <dt className="text-caption text-text-tertiary">Value mod {d.range}</dt>
          <dd className="tabular-nums text-text-primary">
            {d.draws[d.draws.length - 1]!.u32.toLocaleString('en-US')} mod {d.range} = {d.index}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-caption text-text-tertiary">Segment (clockwise from the pointer)</dt>
          <dd className="tabular-nums text-text-primary">
            {d.index} + 1 = {d.index + 1}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-caption text-text-tertiary">Published multiplier of that segment</dt>
          <dd className="tabular-nums text-text-primary">{fmtMult(published)}</dd>
        </div>
      </dl>
      <p
        className={cn('flex items-center gap-2 text-body-s', ok ? 'text-text-secondary' : 'text-text-danger')}
        role={ok ? undefined : 'alert'}
        data-testid="segment-derivation-summary"
      >
        {ok ? (
          <CircleCheck aria-hidden className="size-4 shrink-0 text-icon-brand" />
        ) : (
          <CircleX aria-hidden className="size-4 shrink-0" />
        )}
        {ok
          ? `Segment ${d.index + 1} of ${d.range} with ${fmtMult(published)} reproduces the recorded spin.`
          : 'The recomputed segment does not reproduce the recorded spin.'}
      </p>
    </div>
  );
}

const FAIRNESS: InstantFairnessConfig<FortuneBet> = {
  game: RING_GAME,
  recorded: (b) => (isWheelOutcome(b.outcome) ? describeWheelOutcome(b.outcome) : null),
  computed: (o) => describeWheelOutcome(o),
  stepsTitle: 'How a spin is decided',
  steps: (b) => {
    const o = b && isWheelOutcome(b.outcome) ? b.outcome : null;
    return [
      ['Commit', 'Before you spin, we show SHA-256 of the server seed. It can’t change afterwards.'],
      [
        'Combine',
        `HMAC-SHA256(server seed, client seed : nonce : 0) gives 32 bytes${b ? ` — your client seed and nonce ${b.fairness.nonce} are mixed in` : ''}. The first 4 bytes are one 32-bit number.`,
      ],
      [
        'Pick the segment',
        `uniformInt(0, n − 1): the number mod n, rejecting the top 2³² mod n values so every segment has exactly the same chance.${o ? ` Here: n = ${o.segments} → segment index ${o.segment}.` : ''}`,
      ],
      [
        'Read the ring',
        o
          ? `Segment ${o.segment + 1} (clockwise from the pointer) of the published ${ringName(o.risk, o.segments)} layout pays ${fmtMult(layoutMultiplier(o))} — chance of that multiplier ${tierChance(o)}%.`
          : 'The multiplier is the one published for that segment of your ring; every ring returns 99.00 %.',
      ],
      [
        'Pay',
        o && b
          ? `Payout = bet × multiplier: ${formatAmount(b.stake)} × ${fmtMult(o.multiplier)} → ${formatAmount(b.payout)} DEMO.`
          : 'Payout = bet × the multiplier of the segment under the pointer.',
      ],
    ];
  },
  toolLines: (v, check, bet) => {
    const seed = v.verify.serverSeed;
    const o = isWheelOutcome(bet.outcome) ? bet.outcome : null;
    const n = o?.segments ?? 30;
    return [
      [`server_seed = "${seed ? shortHash(seed, 8, 7) : '(secret until you rotate)'}"`, '# revealed at rotation'],
      [`sha256(server_seed) == "${shortHash(v.verify.serverSeedHash, 8, 8)}"`, seed && check?.commitmentValid ? '# ✓ matches commitment' : '# commitment'],
      [`block0 = HMAC_SHA256(server_seed, "${v.verify.clientSeed}:${v.verify.nonce}:0")`, '# 32 bytes'],
      [`u = int(block0[0:4], "big")        # while u >= 2**32 - (2**32 % ${n}): read the next 4 bytes`, '# rejection sampling'],
      [`segment = u % ${n} + 1`, o ? `# → ${o.segment + 1}` : ''],
      [`payout = bet × LAYOUT["${o?.risk ?? 'medium'}"][${n}][segment − 1]`, o ? `# → ${fmtMult(layoutMultiplier(o))}` : ''],
    ];
  },
  toolNote: 'The ring layouts are published in the rules; they never depend on your bet size or your previous spins.',
  verifiedBody: (b) =>
    isWheelOutcome(b.outcome)
      ? `HMAC-SHA256(server seed, client seed:nonce:0) reproduces segment ${b.outcome.segment + 1} of ${b.outcome.segments} → ${fmtMult(b.outcome.multiplier)} — the recorded result.`
      : 'the recorded result is reproduced.',
  extra: (_v, bet, _check, seed) => {
    if (!isWheelOutcome(bet.outcome)) return null;
    return <SegmentDerivationTable seed={seed} recorded={bet.outcome} />;
  },
};

/** Provably fair: verify a spin in the browser (the 4 bytes behind the pointer), your seeds, the published steps. */
export function FortuneRingFairnessPage() {
  return <InstantFairnessPage cfg={FAIRNESS} />;
}

