'use client';

import { CircleCheck, Clock3, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  PageSkeleton,
  Pagination,
  Panel,
  Pill,
  QueryError,
  QueryView,
  RevealRegion,
  useRevealToken,
  type Column,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useBetDetail, useHistory, type BetDetail, type HistoryItem } from '@/lib/api/admin-games';
import { cn } from '@/lib/utils';

import { ExportButton } from './export-dialog';
import { clock, credits, dt, signedCredits } from './format';
import { GameThumb, GamesHeader, OutcomesNote } from './shared';

const PAGE_SIZE = 10;
const PERIODS = [
  { value: 'all', label: 'All time', ms: 0 },
  { value: '24h', label: 'Last 24 h', ms: 86_400_000 },
  { value: '7d', label: 'Last 7 days', ms: 7 * 86_400_000 },
  { value: '30d', label: 'Last 30 days', ms: 30 * 86_400_000 },
] as const;

/** The proof cell: "Seed revealed" with the hash, or the honest reason it is not yet (never a hidden seed). */
export function ProofCell({ proof }: { proof: HistoryItem['proof'] }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-mono-s text-text-secondary">
      {proof.revealed ? (
        <CircleCheck aria-hidden className="size-3.5 text-text-success" />
      ) : (
        <Clock3 aria-hidden className="size-3.5 text-text-info" />
      )}
      {proof.revealed ? (
        (proof.shortHash ?? proof.label)
      ) : (
        <span className="font-sans text-caption">{proof.label}</span>
      )}
    </span>
  );
}

export function NetCell({ net }: { net: string | null }) {
  if (net === null) return <span className="text-text-tertiary">—</span>;
  const negative = net.startsWith('-');
  const zero = Number(net) === 0;
  return (
    <span
      className={cn(
        'tabular-nums',
        zero ? 'text-text-secondary' : negative ? 'text-text-danger' : 'text-text-success',
      )}
    >
      {signedCredits(net)}
    </span>
  );
}

function BetPanel({ id }: { id: string }) {
  const q = useBetDetail(id);
  if (q.isPending) return <Skeleton className="h-64 rounded-lg" />;
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  const b: BetDetail = q.data;
  const f = b.fairness;
  const facts: [string, React.ReactNode][] = [
    ['Player', b.player.handle ? `@${b.player.handle} · ${b.player.publicId}` : b.player.publicId],
    ['Result', `${b.result.text}${b.result.caption ? ` · ${b.result.caption}` : ''}`],
    [
      'Stake → payout',
      `${credits(b.stake)} → ${b.payout === null ? '—' : credits(b.payout)} DEMO credits`,
    ],
    [
      'Commitment (SHA-256)',
      <span key="h" className="font-mono text-mono-s break-all">
        {f.serverSeedHash}
      </span>,
    ],
    [
      'Revealed seed',
      f.serverSeed ? (
        <span key="s" className="font-mono text-mono-s break-all">
          {f.serverSeed}
        </span>
      ) : (
        <span key="n" className="text-text-tertiary">
          Sealed — hash only
        </span>
      ),
    ],
    ['Client seed', f.clientSeed ?? '—'],
    ['Nonce', f.nonce === null ? '—' : String(f.nonce)],
    [
      'Ledger entries (DEMO credits)',
      b.ledger.length
        ? b.ledger.map((l) => `${l.ref} ${signedCredits(l.amount)}`).join(' · ')
        : '—',
    ],
  ];
  return (
    <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel
          title={
            <span className="flex flex-wrap items-center gap-2">
              {b.result.tone === 'win'
                ? 'Win'
                : b.result.tone === 'loss'
                  ? 'Loss'
                  : b.result.tone === 'pending'
                    ? 'Open'
                    : 'Push'}
              <span className="text-body-s text-text-secondary">{b.result.text}</span>
            </span>
          }
          demo
        >
          <div className="flex items-start justify-between gap-4">
            <div className="text-body-s text-text-secondary">
              <p>
                {b.game.name} · {b.round ? `round #${b.round.number}` : b.ref}
              </p>
              <p className="text-caption text-text-tertiary">{b.result.caption ?? ''}</p>
            </div>
            <p className="text-right">
              <span className="block text-h3 tabular-nums">
                <NetCell net={b.net} />
              </span>
              <span className="block text-caption text-text-tertiary">Net · DEMO credits</span>
            </p>
          </div>
        </Panel>
        <Panel title="Verification record" demo>
          <ul className="flex flex-col gap-3">
            <li className="flex items-start gap-3">
              {f.revealed ? (
                <CircleCheck aria-hidden className="mt-0.5 size-4 text-text-success" />
              ) : (
                <Clock3 aria-hidden className="mt-0.5 size-4 text-text-info" />
              )}
              <span>
                <span className="block text-label-l text-text-primary">
                  {f.revealed ? 'Seed revealed' : 'Seed still sealed'}
                </span>
                <span className="block text-caption text-text-tertiary">{f.message}</span>
              </span>
            </li>
            <li className="flex items-start gap-3">
              {f.matches === true ? (
                <CircleCheck aria-hidden className="mt-0.5 size-4 text-text-success" />
              ) : f.matches === false ? (
                <X aria-hidden className="mt-0.5 size-4 text-text-danger" />
              ) : (
                <Clock3 aria-hidden className="mt-0.5 size-4 text-icon-muted" />
              )}
              <span>
                <span className="block text-label-l text-text-primary">
                  API re-derivation:{' '}
                  {f.matches === true
                    ? 'matches the recorded result'
                    : f.matches === false
                      ? f.replayable === false
                        ? 'cannot be replayed'
                        : 'does not match'
                      : 'not available yet'}
                </span>
                <span className="block text-caption text-text-tertiary">
                  Recomputed with the published rules ({b.rulesVersion ?? 'rules'}) from the
                  revealed seed — nothing is estimated.
                </span>
              </span>
            </li>
            <li className="flex items-start gap-3">
              <ShieldCheck aria-hidden className="mt-0.5 size-4 text-icon-muted" />
              <span>
                <span className="block text-label-l text-text-primary">
                  Config in force:{' '}
                  {b.configVersion === 0 ? 'published rules' : `v${b.configVersion}`}
                </span>
                <span className="block text-caption text-text-tertiary">
                  The version in force when the bet was placed — bets keep the terms they were
                  placed under.
                </span>
              </span>
            </li>
          </ul>
        </Panel>
      </div>
      <Panel
        title={`Bet ${b.ref} · ${b.game.name}`}
        description={`Placed ${dt(b.createdAt)}${b.settledAt ? ` · settled ${dt(b.settledAt)}` : ''}`}
        demo
      >
        <dl>
          {facts.map(([k, v]) => (
            <div
              key={k}
              className="flex items-start justify-between gap-4 border-b border-border-subtle py-2.5 text-body-s last:border-0"
            >
              <dt className="shrink-0 text-text-tertiary">{k}</dt>
              <dd className="min-w-0 text-right text-body-s-strong text-text-primary">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11">
            <Link
              href={`/admin/games/pf-logs?game=${b.game.slug}&ref=${encodeURIComponent(b.ref)}#verify`}
            >
              <ShieldCheck aria-hidden />
              Verify in fairness log
            </Link>
          </Button>
        </div>
      </Panel>
    </div>
  );
}

export function HistoryPageView() {
  const params = useSearchParams();
  const [q, setQ] = React.useState(params.get('q') ?? '');
  const [debounced, setDebounced] = React.useState(q);
  const [game, setGame] = React.useState(params.get('game') ?? 'all');
  const [result, setResult] = React.useState('all');
  const [status, setStatus] = React.useState('all');
  const [period, setPeriod] = React.useState<(typeof PERIODS)[number]['value']>('all');
  const [minStake, setMinStake] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [revealTick, bumpReveal] = useRevealToken();
  const [nowMs] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  React.useEffect(() => setPage(1), [debounced, game, result, status, period, minStake]);

  const periodMs = PERIODS.find((p) => p.value === period)!.ms;
  const stakeOk = minStake === '' || /^\d{1,7}\.\d{2}$/.test(minStake);
  const query = useHistory({
    page,
    pageSize: PAGE_SIZE,
    ...(debounced ? { q: debounced } : {}),
    ...(game !== 'all' ? { game } : {}),
    ...(result !== 'all' ? { result: result as 'win' | 'loss' } : {}),
    ...(status !== 'all' ? { status: status as 'settled' | 'active' } : {}),
    ...(periodMs ? { from: new Date(nowMs - periodMs).toISOString() } : {}),
    ...(minStake && stakeOk ? { minStake } : {}),
  });

  const applied: { key: string; label: string; clear: () => void }[] = [
    ...(debounced ? [{ key: 'q', label: `Search: ${debounced}`, clear: () => setQ('') }] : []),
    ...(game !== 'all'
      ? [
          {
            key: 'game',
            label: `Game: ${query.data?.games.find((g) => g.slug === game)?.name ?? game}`,
            clear: () => setGame('all'),
          },
        ]
      : []),
    ...(result !== 'all'
      ? [
          {
            key: 'result',
            label: `Result: ${result === 'win' ? 'Wins' : 'Losses'}`,
            clear: () => setResult('all'),
          },
        ]
      : []),
    ...(status !== 'all'
      ? [
          {
            key: 'status',
            label: `Status: ${status === 'active' ? 'Open' : 'Settled'}`,
            clear: () => setStatus('all'),
          },
        ]
      : []),
    ...(period !== 'all'
      ? [
          {
            key: 'period',
            label: PERIODS.find((p) => p.value === period)!.label,
            clear: () => setPeriod('all'),
          },
        ]
      : []),
    ...(minStake && stakeOk
      ? [{ key: 'stake', label: `Stake ≥ ${minStake}`, clear: () => setMinStake('') }]
      : []),
  ];
  const clearAll = () => {
    setQ('');
    setGame('all');
    setResult('all');
    setStatus('all');
    setPeriod('all');
    setMinStake('');
  };

  const cols: Column<HistoryItem>[] = [
    {
      key: 'at',
      header: 'Settled (UTC)',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-label-l tabular-nums text-text-primary">{clock(r.at)}</span>
          <span className="font-mono text-mono-s text-text-tertiary">{r.ref}</span>
        </span>
      ),
    },
    {
      key: 'game',
      header: 'Game',
      cell: (r) => (
        <span className="flex items-center gap-3">
          <GameThumb slug={r.game.slug} name={r.game.name} />
          <span className="flex flex-col">
            <span className="text-label-l text-text-primary">{r.game.name}</span>
            <span className="text-caption text-text-tertiary">{r.round ?? r.ref}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'player',
      header: 'Player',
      hideBelow: 'laptop',
      cell: (r) => (
        <span className="text-text-primary">
          {r.player.handle ? `@${r.player.handle}` : r.player.publicId}
        </span>
      ),
    },
    { key: 'stake', header: 'Stake', align: 'right', cell: (r) => credits(r.stake) },
    {
      key: 'result',
      header: 'Result',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-text-primary">{r.result.text}</span>
          {r.result.caption ? (
            <span className="text-caption text-text-tertiary">{r.result.caption}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'payout',
      header: 'Payout',
      align: 'right',
      hideBelow: 'laptop',
      cell: (r) =>
        r.payout === null ? <span className="text-text-tertiary">—</span> : credits(r.payout),
    },
    { key: 'net', header: 'Net (player)', align: 'right', cell: (r) => <NetCell net={r.net} /> },
    {
      key: 'proof',
      header: 'Proof',
      hideBelow: 'laptop',
      cell: (r) => <ProofCell proof={r.proof} />,
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <GamesHeader
        crumb="Game history"
        title="Game history"
        description="Searchable, read-only record of every settled bet and open round. Rows are append-only and link to their seed reveal, so anyone can re-verify a result. Every export is logged with the admin, the filters and the time."
        actions={
          <ExportButton
            dataset="history"
            filters={{ ...(game !== 'all' ? { game } : {}) }}
            label="Export CSV"
            noun="game history"
          />
        }
      />

      <div className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4">
        <div className="grid gap-3 laptop:grid-cols-[minmax(0,1fr)_170px_170px_150px_150px]">
          <SearchInput
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ('')}
            placeholder="Bet ref, round, player or seed hash"
            aria-label="Search bets by reference, round, player or seed hash"
          />
          <Select value={game} onValueChange={setGame}>
            <SelectTrigger aria-label="Game">
              <SelectValue placeholder="All games" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All games</SelectItem>
              {(query.data?.games ?? []).map((g) => (
                <SelectItem key={g.slug} value={g.slug}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={period} onValueChange={(v) => setPeriod(v as typeof period)}>
            <SelectTrigger aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="settled">Settled</SelectItem>
              <SelectItem value="active">Open rounds</SelectItem>
            </SelectContent>
          </Select>
          <Field
            label="Minimum stake"
            hideLabel
            error={!stakeOk ? 'Use 2 decimals, e.g. 2.00' : undefined}
          >
            <Input
              inputMode="decimal"
              value={minStake}
              onChange={(e) => setMinStake(e.target.value)}
              placeholder="Stake ≥ 0.00"
              aria-label="Minimum stake in DEMO credits"
            />
          </Field>
        </div>
        <FilterChips
          label="Result"
          value={result}
          onChange={setResult}
          options={[
            { value: 'all', label: 'All results' },
            { value: 'win', label: 'Wins' },
            { value: 'loss', label: 'Losses' },
          ]}
        />
        {applied.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" aria-label="Applied filters">
            <span className="text-caption text-text-tertiary">Applied:</span>
            {applied.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={a.clear}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-border-brand bg-brand-tint px-2 text-label-s text-text-primary outline-none focus-visible:shadow-focus-ring tablet:min-h-7"
                aria-label={`Remove filter ${a.label}`}
              >
                {a.label}
                <X aria-hidden className="size-3.5" />
              </button>
            ))}
            <Button variant="ghost" size="s" onClick={clearAll} className="max-tablet:min-h-11">
              Clear all
            </Button>
          </div>
        ) : null}
      </div>

      <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={8} />}>
        {(d) => (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-label-l text-text-primary">
                {d.total.toLocaleString('en-US')} bets match
                <Pill tone="gold">DEMO</Pill>
              </p>
              <p className="text-caption text-text-tertiary tabular-nums">
                Settled in this filter: wagered {credits(d.summary.wagered)} · returned{' '}
                {credits(d.summary.returned)} · net {signedCredits(d.summary.net)} DEMO credits ·
                newest first
              </p>
            </div>
            <Panel flush>
              <DataTable
                caption="Game history"
                columns={cols}
                rows={d.items}
                rowKey={(r) => r.id}
                selectedKey={selected}
                onRowClick={(r) => {
                  setSelected(r.id);
                  bumpReveal();
                }}
                rowLabel={(r) => `Open the proof of bet ${r.ref}`}
                empty={
                  <EmptyState
                    type="no-results"
                    title="No bets match these filters"
                    description="Change or clear the filters. History only shows bets that were really placed."
                    actions={
                      <Button variant="secondary" size="s" onClick={clearAll}>
                        Clear filters
                      </Button>
                    }
                  />
                }
                mobileCard={(r) => (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-3">
                        <GameThumb slug={r.game.slug} name={r.game.name} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-label-l text-text-primary">
                            {r.game.name}
                          </span>
                          <span className="font-mono text-mono-s text-text-tertiary">
                            {r.ref} · {clock(r.at)}
                          </span>
                        </span>
                      </span>
                      <NetCell net={r.net} />
                    </div>
                    <p className="text-caption text-text-secondary">
                      {r.player.handle ? `@${r.player.handle}` : r.player.publicId} · stake{' '}
                      {credits(r.stake)} · {r.result.text}
                    </p>
                  </div>
                )}
                footer={
                  <Pagination
                    page={d.page}
                    totalPages={d.totalPages}
                    total={d.total}
                    pageSize={d.pageSize}
                    onPage={setPage}
                    noun="bets"
                    demo
                  />
                }
              />
            </Panel>
            {selected ? (
              <RevealRegion
                label={`Proof of bet ${d.items.find((x) => x.id === selected)?.ref ?? ''}`.trim()}
                token={revealTick}
              >
                <BetPanel id={selected} />
              </RevealRegion>
            ) : d.items.length > 0 ? (
              <p className="text-caption text-text-tertiary">
                Select a row to see the bet, its proof and the API re-derivation.
              </p>
            ) : null}
            <OutcomesNote linkLabel="How bets are verified" href="/provably-fair">
              History is append-only: no admin can edit, delete, re-settle or hide a bet. The
              original record always stays exactly as it was settled, and any revealed bet can be
              re-derived from its seed in Provably fair logs. This console has no dispute workflow.
            </OutcomesNote>
          </>
        )}
      </QueryView>
    </div>
  );
}
