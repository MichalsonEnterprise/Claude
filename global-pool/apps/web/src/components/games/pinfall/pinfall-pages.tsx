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
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import {
  INFO,
  NAME,
  RISK_LABEL,
  SLUG,
  ballLabel,
  ballResult,
  betMult,
  bucketChance,
  describePinfallOutcome,
  isPinfallOutcome,
  pathText,
  rowDecisions,
  rtpLabel,
  tableMultiplier,
  tableOf,
  u32Hex,
  type PinfallBet,
} from './pinfall-math';
import { PINFALL_ROUTES } from './routes';

export const PINFALL_GAME: InstantGameMeta = {
  slug: SLUG,
  name: NAME,
  noun: 'ball',
  nounPlural: 'balls',
  refPrefix: INFO.refPrefix,
  refExample: 'PF-71206',
  art: 'pinfall',
  routes: { play: PINFALL_ROUTES.play, myBets: PINFALL_ROUTES.myBalls, fairness: PINFALL_ROUTES.fairness },
};

const RESULT_TONE = {
  profit: 'border-border-brand bg-brand-tint text-text-brand',
  even: 'border-border-default bg-surface-raised text-text-primary',
  below: 'border-status-warning bg-status-warning-tint text-text-warning',
} as const;

/** The bucket a ball landed in, as a pill — or a neutral dash for a row that is not in the published format. */
export function BucketPill({ bet }: { bet: PinfallBet }) {
  if (!isPinfallOutcome(bet.outcome)) return <span className="text-text-tertiary">—</span>;
  const r = ballResult(bet.net);
  return (
    <span className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-label-s tabular-nums', RESULT_TONE[r])}>
      #{bet.outcome.bucket + 1}
      <span aria-hidden>·</span>
      {ballLabel(bet)}
    </span>
  );
}

const boardOf = (b: PinfallBet): string =>
  isPinfallOutcome(b.outcome) ? `${b.outcome.rows} rows · ${RISK_LABEL[b.outcome.risk]}` : '—';

function BallDetail({ bet }: { bet: PinfallBet }) {
  const o = isPinfallOutcome(bet.outcome) ? bet.outcome : null;
  if (!o) {
    return (
      <p className="text-body-s text-text-secondary" data-testid="ball-detail">
        Not replayable (legacy demo record) — it was written before the Pinfall engine and has no recorded path.
      </p>
    );
  }
  const rights = o.path.reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-2" data-testid="ball-detail">
      <p className="text-body-s text-text-primary">
        {o.rows} rows · {RISK_LABEL[o.risk]} · {rights} right bounce{rights === 1 ? '' : 's'} and {o.rows - rights} left → bucket {o.bucket + 1} of {o.rows + 1} → {betMult(o.multiplier)}
        <span className="text-text-secondary"> · chance {bucketChance(o.rows, o.bucket)}%</span>
      </p>
      <p className="break-words font-mono text-mono-s text-text-secondary">path {pathText(o.path)}</p>
    </div>
  );
}

const outcomeWord = (net: string) => RESULT_WORD[ballResult(net)];
const RESULT_WORD = { profit: 'Profit', even: 'Bet back', below: 'Less than bet' } as const;

const HISTORY: InstantHistoryConfig<PinfallBet> = {
  game: PINFALL_GAME,
  outcomes: [
    { id: 'win', label: 'Profit' },
    { id: 'push', label: 'Bet back' },
    { id: 'lose', label: 'Less than bet' },
  ],
  extraHeader: 'Board',
  extraCell: boardOf,
  resultHeader: 'Landed',
  resultCell: (b) => <BucketPill bet={b} />,
  multiplierCell: (b) => betMult(b.multiplier),
  rowDisc: (b) => (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md border text-label-s tabular-nums',
        RESULT_TONE[ballResult(b.net)],
      )}
    >
      {isPinfallOutcome(b.outcome) ? betMult(b.multiplier).replace('×', '') : '—'}
    </span>
  ),
  rowSummary: (b) =>
    isPinfallOutcome(b.outcome)
      ? `${boardOf(b)} · bucket ${b.outcome.bucket + 1} → ${betMult(b.multiplier)}`
      : 'Legacy demo record · not replayable',
  rowResult: (b) => ({ label: outcomeWord(b.net), tone: ballResult(b.net) }),
  detail: (b) => <BallDetail bet={b} />,
  detailText: (b) =>
    isPinfallOutcome(b.outcome)
      ? [
          `board: ${b.outcome.rows} rows · ${b.outcome.risk}`,
          `path: ${pathText(b.outcome.path)}`,
          `bucket: ${b.outcome.bucket + 1} of ${b.outcome.rows + 1} → ${betMult(b.outcome.multiplier)}`,
        ]
      : ['legacy demo record — not replayable'],
  kpis: (s, period) => {
    const wagered = money(s.wagered);
    const share = wagered.isZero() ? null : money(s.returned).div(wagered).times(100).toDecimalPlaces(2, 1).toFixed(2);
    return [
      { label: `Balls · ${period}`, value: String(s.bets), sub: 'Pinfall only' },
      { label: 'Wagered', value: <CreditsAmount value={s.wagered} />, sub: `${s.bets} ball${s.bets === 1 ? '' : 's'} · Fees 0.00` },
      {
        label: 'Net result',
        value: <CreditsAmount value={s.net} signed />,
        sub: s.outcomes ? `${s.outcomes.win} profit · ${s.outcomes.push} bet back · ${s.outcomes.lose} less than bet` : '—',
        tone: money(s.net).gt(0) ? 'text-text-success' : money(s.net).lt(0) ? 'text-text-danger' : undefined,
      },
      {
        label: 'Returned',
        value: <CreditsAmount value={s.returned} />,
        sub: share === null ? 'No balls in this view' : `${share}% of wagered · published RTP is a long-run figure`,
      },
    ];
  },
  footnote: `History is a record, not a strategy: a ball never "owes" you a bucket. Every row is a fair left / right (50 % each), so most balls land in the centre buckets that pay under 1×.`,
  searchPlaceholder: 'Search ball ID or nonce',
  searchHint: 'Use a ball ID like PF-71206 or a nonce like 418.',
};

/** My balls — period, outcome, search, KPIs, table / cards with an expandable detail row. */
export function MyBallsPage() {
  return <InstantHistoryPage cfg={HISTORY} />;
}

// ── fairness ───────────────────────────────────────────────────────────────────────────────────

/** "Every row decision": the 4 bytes behind each left / right, recomputed in the browser from the stream. */
export function RowDecisionTable({
  seed,
  recordedPath,
  recomputedPath,
}: {
  seed: { serverSeed: string; clientSeed: string; nonce: number };
  recordedPath: readonly number[];
  recomputedPath: readonly number[] | null;
}) {
  const path = recomputedPath ?? recordedPath;
  const decisions = React.useMemo(() => {
    try {
      return rowDecisions(seed, path);
    } catch {
      return null;
    }
  }, [seed, path]);
  if (!decisions) return null;
  const all = decisions.every((d, i) => d.bit === d.decision && d.decision === recordedPath[i]);
  return (
    <div className="flex flex-col gap-3" data-testid="row-decisions">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-body-m-strong text-text-primary">Every row decision</h3>
          <p className="text-caption text-text-tertiary">
            Row r reads 4 bytes of the stream: even → left, odd → right.
          </p>
        </div>
        <DemoBadge size="xs" />
      </div>
      <div className="no-scrollbar relative overflow-x-auto rounded-lg border border-border-subtle">
        <table className="w-full border-collapse text-left text-body-s">
          <caption className="sr-only">Pinfall row decisions recomputed from the revealed seeds</caption>
          <thead className="bg-bg-secondary text-overline text-text-tertiary uppercase">
            <tr>
              <th scope="col" className="h-9 px-3 font-semibold">Row</th>
              <th scope="col" className="px-3 font-semibold">HMAC block</th>
              <th scope="col" className="px-3 font-semibold">4 bytes</th>
              <th scope="col" className="px-3 font-semibold">mod 2</th>
              <th scope="col" className="px-3 font-semibold">Decision</th>
              <th scope="col" className="px-3 text-right font-semibold">Rights</th>
              <th scope="col" className="px-3 font-semibold"><span className="sr-only">Matches the recorded ball</span></th>
            </tr>
          </thead>
          <tbody>
            {decisions.map((d, i) => {
              const ok = d.bit === d.decision && d.decision === recordedPath[i];
              return (
                <tr key={d.row} className="border-t border-border-subtle">
                  <td className="h-9 px-3 tabular-nums">{d.row}</td>
                  <td className="px-3 tabular-nums text-text-secondary">{d.block}</td>
                  <td className="px-3 font-mono text-mono-s text-text-primary">{u32Hex(d.u32)}</td>
                  <td className="px-3 tabular-nums text-text-secondary">{d.bit}</td>
                  <td className={cn('px-3 text-label-m', d.decision === 1 ? 'text-text-brand' : 'text-text-primary')}>
                    {d.decision === 1 ? 'Right' : 'Left'}
                  </td>
                  <td className="px-3 text-right tabular-nums text-text-secondary">{d.rights}</td>
                  <td className="px-3">
                    {ok ? (
                      <CircleCheck aria-label="matches the recorded ball" className="size-4 text-icon-brand" />
                    ) : (
                      <CircleX aria-label="does not match the recorded ball" className="size-4 text-text-danger" />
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
        data-testid="row-decisions-summary"
      >
        {all
          ? `All ${decisions.length} row decisions reproduce the recorded ball.`
          : 'At least one row decision does not reproduce the recorded ball.'}
      </p>
    </div>
  );
}

const FAIRNESS: InstantFairnessConfig<PinfallBet> = {
  game: PINFALL_GAME,
  recorded: (b) => (isPinfallOutcome(b.outcome) ? describePinfallOutcome(b.outcome) : null),
  computed: (o) => describePinfallOutcome(o),
  stepsTitle: 'How a ball is decided',
  steps: (b) => {
    const o = b && isPinfallOutcome(b.outcome) ? b.outcome : null;
    const rights = o ? o.path.reduce((a, c) => a + c, 0) : null;
    return [
      ['Commit', 'Before you drop, we show SHA-256 of the server seed. It can’t change afterwards.'],
      [
        'Combine',
        `HMAC-SHA256(server seed, client seed : nonce : cursor) gives 32 bytes per block${b ? ` — your client seed and nonce ${b.fairness.nonce} are mixed in` : ''}. Each row uses 4 bytes, so 8 rows per block.`,
      ],
      [
        'Decide every row',
        `uniformInt(0, 1) on the next 4 bytes: even → left, odd → right.${o ? ` Here: ${pathText(o.path)}.` : ''}`,
      ],
      [
        'Count the rights',
        o && rights !== null
          ? `${rights} right bounce${rights === 1 ? '' : 's'} in ${o.rows} rows → bucket ${o.bucket + 1} of ${o.rows + 1} (chance ${bucketChance(o.rows, o.bucket)}%).`
          : 'The bucket is the number of rights; bucket k has chance C(rows, k) ÷ 2^rows.',
      ],
      [
        'Pay',
        o && b
          ? `Payout = bet × the board’s bucket multiplier: ${o.rows} rows · ${RISK_LABEL[o.risk]} bucket ${o.bucket + 1} pays ${betMult(tableMultiplier(o))} → ${formatAmount(b.stake)} → ${formatAmount(b.payout)} DEMO.`
          : 'Payout = bet × the multiplier printed in the bucket (published for every board, RTP shown on the game).',
      ],
    ];
  },
  toolLines: (v, check, bet) => {
    const seed = v.verify.serverSeed;
    const o = isPinfallOutcome(bet.outcome) ? bet.outcome : null;
    const rows = o?.rows ?? 16;
    const blocks = Math.ceil((rows * 4) / 32);
    const lines: [string, string][] = [
      [`server_seed = "${seed ? shortHash(seed, 8, 7) : '(secret until you rotate)'}"`, '# revealed at rotation'],
      [`sha256(server_seed) == "${shortHash(v.verify.serverSeedHash, 8, 8)}"`, seed && check?.commitmentValid ? '# ✓ matches commitment' : '# commitment'],
      [
        `stream = ${Array.from({ length: Math.min(blocks, 3) }, (_, i) => `HMAC_SHA256(server_seed, "${v.verify.clientSeed}:${v.verify.nonce}:${i}")`).join(' + ')}${blocks > 3 ? ' + …' : ''}`,
        `# ${blocks} blocks · ${rows * 4} bytes`,
      ],
      ['path[r] = int(stream[4r : 4r+4], "big") % 2', '# 0 = left, 1 = right'],
      ['bucket = sum(path)', o ? `# ${pathText(o.path)} → ${o.path.reduce((a, c) => a + c, 0)} rights` : ''],
      [`payout = bet × TABLE["${o?.risk ?? 'medium'}"][${rows}][bucket]`, o ? `# → ${betMult(tableMultiplier(o))}` : ''],
    ];
    return lines;
  },
  toolNote: 'The byte order and the multiplier table are published in the rules; they never depend on your bet size.',
  verifiedBody: (b) =>
    isPinfallOutcome(b.outcome)
      ? `HMAC-SHA256(server seed, client seed:nonce:cursor) reproduces every one of the ${b.outcome.rows} row decisions → bucket ${b.outcome.bucket + 1} → ${betMult(b.outcome.multiplier)} — the recorded result.`
      : 'the recorded result is reproduced.',
  extra: (_v, bet, check, seed) => {
    const recorded = isPinfallOutcome(bet.outcome) ? bet.outcome.path : null;
    const recomputed = check.result && isPinfallOutcome(check.result.outcome) ? check.result.outcome.path : null;
    if (!recorded) return null;
    return <RowDecisionTable seed={seed} recordedPath={recorded} recomputedPath={recomputed} />;
  },
};

/** Provably fair: verify a ball in the browser (every row decision), your seeds, the published steps. */
export function PinfallFairnessPage() {
  return <InstantFairnessPage cfg={FAIRNESS} />;
}

/** Published numbers of a board for the rules page / tests (RTP exact, table). */
export function boardFacts(rows: number, risk: 'low' | 'medium' | 'high') {
  return { table: tableOf(rows, risk), rtp: rtpLabel({ rows, risk }), buckets: formatCount(rows + 1) };
}
