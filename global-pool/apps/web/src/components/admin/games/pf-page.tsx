'use client';

import { CircleCheck, Clock3, Lock, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  CopyHash,
  DataTable,
  KpiTile,
  PageSkeleton,
  Pagination,
  Panel,
  Pill,
  QueryError,
  QueryView,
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
import {
  usePfLogs,
  usePfSummary,
  usePfVrf,
  useVerifyRef,
  type BetDetail,
  type PfLogs,
  type RoundVerify,
} from '@/lib/api/admin-games';
import { ApiRequestError } from '@/lib/api/client';

import { ExportButton } from './export-dialog';
import { clock, count, countChange, dt } from './format';
import { GameThumb, GamesHeader, OutcomesNote } from './shared';

type Item = PfLogs['items'][number];

const EVENT_OPTIONS = [
  { value: 'all', label: 'All events' },
  { value: 'seed_committed', label: 'New seed committed' },
  { value: 'seed_revealed', label: 'Seed pair revealed' },
  { value: 'round_committed', label: 'Round committed' },
  { value: 'round_revealed', label: 'Round revealed' },
];

export function StatusCell({ item }: { item: Item }) {
  if (item.status === 'active')
    return (
      <Pill tone="brand" icon={Lock}>
        Active · sealed
      </Pill>
    );
  if (item.status === 'rotated')
    return (
      <Pill tone="neutral" icon={CircleCheck}>
        Rotated
      </Pill>
    );
  return (
    <Pill tone="success" icon={CircleCheck}>
      Revealed
    </Pill>
  );
}

/** The Revealed seed cell: a revealed seed's hash, or — for anything still active — an explicit "Sealed" label, never a value. */
export function SeedCell({ item }: { item: Item }) {
  if (item.revealedSeed) return <CopyHash value={item.revealedSeed} label="revealed seed" />;
  return (
    <span className="inline-flex items-center gap-1.5 text-caption text-text-tertiary">
      <Lock aria-hidden className="size-3.5" />
      {item.kind === 'round_committed' ? 'Reveals at crash' : 'Sealed — no admin can read it'}
    </span>
  );
}

type Verified = BetDetail | RoundVerify;
const isRound = (v: Verified): v is RoundVerify => v.kind === 'round';

function VerifyPanel({
  initialGame,
  initialRef,
  games,
}: {
  initialGame: string;
  initialRef: string;
  games: { slug: string; name: string }[];
}) {
  const [game, setGame] = React.useState(initialGame);
  const [ref, setRef] = React.useState(initialRef);
  const verify = useVerifyRef();
  const run = React.useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      if (ref.trim().length < 2) return;
      verify.mutate({ game, ref: ref.trim() });
    },
    [game, ref, verify],
  );
  const auto = React.useRef(false);
  React.useEffect(() => {
    if (!auto.current && initialRef) {
      auto.current = true;
      verify.mutate({ game: initialGame, ref: initialRef });
    }
  }, [initialGame, initialRef, verify]);
  const result = verify.data;
  const f = result?.fairness;
  return (
    <section id="verify" aria-label="Re-verify a bet" className="flex min-w-0 flex-col gap-3">
      <h2 className="flex items-center gap-2 text-h4 text-text-primary">
        <ShieldCheck aria-hidden className="size-5 text-text-brand" />
        Re-verify any bet — the same public maths players use
      </h2>
      <form
        onSubmit={run}
        noValidate
        className="flex flex-col gap-4 rounded-lg border border-border-brand bg-surface-default p-5"
      >
        <div>
          <p className="text-h5 text-text-primary">Verify a result</p>
          <p className="text-caption text-text-tertiary">
            Re-derived by the API with the published rules (@gp/shared/fair). Only revealed seeds
            can be verified.
          </p>
        </div>
        <div className="grid gap-4 tablet:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="Game">
            <Select value={game} onValueChange={setGame}>
              <SelectTrigger aria-label="Game">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {games.map((g) => (
                  <SelectItem key={g.slug} value={g.slug}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={game === 'orbit-rush' ? 'Round number or bet reference' : 'Bet reference'}
            helper={
              game === 'orbit-rush' ? 'For example CR-55102 or CRB-77' : 'For example D-10482'
            }
          >
            <Input
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder="D-88213"
              aria-label="Bet or round reference"
              className="font-mono"
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            loading={verify.isPending}
            disabled={ref.trim().length < 2}
          >
            <ShieldCheck aria-hidden />
            {result ? 'Verify again' : 'Verify'}
          </Button>
          <Link
            href="/provably-fair"
            className="inline-flex min-h-11 items-center text-label-m text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-6"
          >
            How verification works
          </Link>
        </div>
        {verify.isError ? (
          <div
            role="alert"
            className="rounded-md bg-status-danger-tint p-3 text-body-s text-text-danger"
          >
            {verify.error instanceof ApiRequestError && verify.error.status === 404
              ? 'No bet or round with that reference. Check the game and the reference.'
              : verify.error instanceof ApiRequestError
                ? verify.error.message
                : 'The check could not run. Nothing was changed — try again.'}
          </div>
        ) : null}
        {result && f ? (
          <div className="flex flex-col gap-3 rounded-md bg-bg-secondary p-4" aria-live="polite">
            <dl className="grid gap-3 text-body-s">
              <div>
                <dt className="text-caption text-text-tertiary">
                  Commitment (SHA-256, shown before the bet)
                </dt>
                <dd className="break-all font-mono text-mono-s text-text-primary">
                  {f.serverSeedHash}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-text-tertiary">
                  Server seed {f.revealed ? '(revealed)' : ''}
                </dt>
                <dd className="break-all font-mono text-mono-s text-text-primary">
                  {f.serverSeed ??
                    'Sealed — revealed when the player rotates the pair (or the round crashes)'}
                </dd>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-caption text-text-tertiary">Client seed</dt>
                  <dd className="font-mono text-mono-s text-text-primary">{f.clientSeed ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-caption text-text-tertiary">Nonce</dt>
                  <dd className="font-mono text-mono-s text-text-primary">
                    {f.nonce === null ? '—' : f.nonce}
                  </dd>
                </div>
              </div>
              {!isRound(result) ? (
                <div>
                  <dt className="text-caption text-text-tertiary">Recorded result</dt>
                  <dd className="text-label-l text-text-primary">
                    {result.result.text}
                    {result.result.caption ? ` · ${result.result.caption}` : ''}
                  </dd>
                </div>
              ) : (
                <div>
                  <dt className="text-caption text-text-tertiary">Recorded crash point</dt>
                  <dd className="text-label-l text-text-primary">
                    {f.recorded ? `${f.recorded}×` : 'Not crashed yet'}
                  </dd>
                </div>
              )}
            </dl>
            {f.revealed ? (
              !isRound(result) ? (
                f.matches === true ? (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-md border border-border-brand bg-brand-tint p-3 text-body-s text-text-primary"
                  >
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-brand" />
                    <span>
                      <strong>Verified — the result was fixed before the bet.</strong> The revealed
                      seed hashes to the commitment and the published rules reproduce the recorded
                      result.
                    </span>
                  </p>
                ) : (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-md bg-status-danger-tint p-3 text-body-s text-text-danger"
                  >
                    <X aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>
                      {f.replayable === false
                        ? 'This bet cannot be re-derived: '
                        : 'Verification failed: '}
                      {f.message}
                    </span>
                  </p>
                )
              ) : (
                <p className="flex items-start gap-2 rounded-md bg-surface-raised p-3 text-body-s text-text-secondary">
                  <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {f.message} Chain commitment:{' '}
                    <span className="font-mono text-mono-s">
                      {result.fairness.chainCommitment.slice(0, 12)}…
                    </span>
                  </span>
                </p>
              )
            ) : (
              <p className="flex items-start gap-2 rounded-md bg-status-info-tint p-3 text-body-s text-text-info">
                <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{f.message}</span>
              </p>
            )}
          </div>
        ) : null}
      </form>
    </section>
  );
}

function VrfPanel() {
  const q = usePfVrf();
  if (q.isPending) return <Skeleton className="h-64 rounded-lg" />;
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  const v = q.data;
  return (
    <Panel
      title={
        <span className="flex items-center gap-3">
          <GameThumb slug="global-pool" name="Global Pool" size={40} />
          Chainlink VRF · Global Pool
        </span>
      }
      description={`${v.provider === 'mock' ? 'Mock provider (DEV)' : 'Chainlink VRF v2.5'} · ${v.network}${v.contract ? ` · ${v.contract.slice(0, 6)}…${v.contract.slice(-4)}` : ' · contract not deployed in this build'}`}
      demo
    >
      <ul className="flex flex-col divide-y divide-border-subtle">
        {v.nextDraw ? (
          <li className="py-3 first:pt-0">
            <p className="flex flex-wrap items-center gap-2 text-label-l text-text-primary">
              Round #{v.nextDraw.roundNumber.toLocaleString('en-US')}
              <Pill tone={v.nextDraw.requested ? 'success' : 'neutral'}>
                {v.nextDraw.requested ? 'Requested' : 'Not requested yet'}
              </Pill>
            </p>
            <p className="text-caption text-text-tertiary">
              Closes {dt(v.nextDraw.closesAt)} · {v.nextDraw.status} · {count(v.nextDraw.entries)}{' '}
              entries · auto-request at close
            </p>
          </li>
        ) : null}
        {v.items.length === 0 && !v.nextDraw ? (
          <li className="py-3 text-body-s text-text-secondary">No randomness request yet.</li>
        ) : null}
        {v.items.map((r) => (
          <li key={`${r.roundNumber}-${r.requestId}`} className="py-3">
            <p className="flex flex-wrap items-center gap-2 text-label-l text-text-primary">
              Round #{r.roundNumber.toLocaleString('en-US')}
              <Pill
                tone={
                  r.status === 'fulfilled'
                    ? 'success'
                    : r.status === 'requested'
                      ? 'info'
                      : 'warning'
                }
              >
                {r.status.replace('_', ' ')}
              </Pill>
            </p>
            <p className="text-caption text-text-tertiary">
              Requested {dt(r.requestedAt)}
              {r.fulfilledAt ? ` · fulfilled ${clock(r.fulfilledAt)}` : ''}
              {r.confirmations !== null ? ` · ${r.confirmations} conf.` : ''}
            </p>
            {r.randomWord ? (
              <p className="font-mono text-mono-s text-text-secondary">
                {r.randomWord.slice(0, 10)}…{r.randomWord.slice(-6)}
              </p>
            ) : null}
            {r.failureReason ? (
              <p className="text-caption text-text-warning">{r.failureReason}</p>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-start gap-2 rounded-md bg-surface-raised p-3 text-caption text-text-secondary">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
        {v.note}
      </p>
      <Link
        href="/admin/pool/vrf"
        className="mt-3 inline-flex min-h-11 items-center text-label-m text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-6"
      >
        Open VRF status in Global Pool Management
      </Link>
    </Panel>
  );
}

export function PfPageView() {
  const params = useSearchParams();
  const initialGame = params.get('game');
  const initialRef = params.get('ref') ?? '';
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [game, setGame] = React.useState(initialGame ?? 'all');
  const [event, setEvent] = React.useState('all');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  React.useEffect(() => setPage(1), [debounced, game, event]);

  const summary = usePfSummary();
  const logs = usePfLogs({
    page,
    pageSize: 8,
    ...(debounced ? { q: debounced } : {}),
    ...(game !== 'all' ? { game } : {}),
    ...(event !== 'all' ? { event: event as PfLogs['items'][number]['kind'] } : {}),
  });

  const cols: Column<Item>[] = [
    {
      key: 'at',
      header: 'Time (UTC)',
      cell: (r) => <span className="tabular-nums text-label-l">{clock(r.at)}</span>,
    },
    {
      key: 'event',
      header: 'Event',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          {r.kind.endsWith('revealed') ? (
            <CircleCheck aria-hidden className="size-4 text-text-success" />
          ) : (
            <Lock aria-hidden className="size-4 text-icon-muted" />
          )}
          {r.event}
        </span>
      ),
    },
    {
      key: 'game',
      header: 'Game · scope',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="flex items-center gap-3">
          <GameThumb slug={r.game.slug} name={r.game.name} size={32} />
          <span className="flex flex-col">
            <span className="text-label-l text-text-primary">{r.game.name}</span>
            <span className="text-caption text-text-tertiary">{r.scope}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'commit',
      header: 'Commitment (SHA-256)',
      hideBelow: 'laptop',
      cell: (r) => <CopyHash value={r.commitment} label="commitment" />,
    },
    {
      key: 'seed',
      header: 'Revealed seed',
      hideBelow: 'laptop',
      className: 'whitespace-normal',
      cell: (r) => <SeedCell item={r} />,
    },
    {
      key: 'nonce',
      header: 'Nonce',
      hideBelow: 'desktop',
      cell: (r) => (
        <span className="font-mono text-mono-s text-text-secondary">{r.nonce ?? '—'}</span>
      ),
    },
    { key: 'status', header: 'Status', className: 'whitespace-normal', cell: (r) => <StatusCell item={r} /> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <GamesHeader
        crumb="Provably fair logs"
        title="Provably fair logs"
        description="Append-only log of every server-seed commitment, rotation and reveal, Orbit Rush round commit and reveal, and the Chainlink VRF requests of Global Pool. Admins see hashes and revealed seeds only — unrevealed seeds stay encrypted until the player rotates them or the round ends."
        actions={
          <>
            <ExportButton
              dataset="pf_logs"
              label="Export proofs (JSON)"
              noun="provably fair proofs"
              json
            />
            <Button asChild variant="secondary">
              <Link href="/provably-fair">Public verifier</Link>
            </Button>
          </>
        }
      />

      <QueryView query={summary} skeleton={<PageSkeleton tiles={4} rows={0} />}>
        {(s) => (
          <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
            <KpiTile
              label="Seed pairs committed · 30 d"
              demo
              value={count(s.seedPairsCommitted.value)}
              unit="pairs"
              sub={`${countChange(s.seedPairsCommitted.value, s.seedPairsCommitted.previous)} vs previous 30 d`}
              definition={
                s.committedBeforeFirstBet.violations === 0
                  ? `Every bet was placed after its commitment existed (${count(s.committedBeforeFirstBet.total)} checked)`
                  : `${s.committedBeforeFirstBet.violations} bets precede their commitment — review`
              }
            />
            <KpiTile
              label="Seeds revealed · 30 d"
              demo
              value={count(s.seedsRevealed.value)}
              unit="seeds"
              sub={`${count(s.seedsRevealed.stillActive)} pairs still active (sealed)`}
              definition={`${count(s.seedsRevealed.pairs)} player pairs · ${count(s.seedsRevealed.rounds)} Orbit Rush rounds`}
            />
            <KpiTile
              label="Re-derivation check"
              demo
              value={`${count(s.integrity.matches)} / ${count(s.integrity.sample)}`}
              unit="bets"
              sub={`latest ${s.integrity.sampleSize} revealed bets, re-derived by the API`}
              definition={
                s.integrity.notReplayable
                  ? `${s.integrity.notReplayable} older records cannot be replayed with the published rules`
                  : undefined
              }
            />
            <KpiTile
              label="Confirmed mismatches"
              demo
              value={count(s.integrity.mismatches)}
              unit={`of ${count(s.integrity.sample)}`}
              subTone={s.integrity.mismatches === 0 ? 'neutral' : 'danger'}
              sub={s.integrity.mismatches === 0 ? 'none in the sample' : 're-check them with the verify tool below'}
            />
          </div>
        )}
      </QueryView>

      <Panel
        title="Commit · reveal · verify log"
        demo
        actions={
          <span className="text-caption text-text-tertiary">Append-only · newest first</span>
        }
        flush
      >
        <div className="grid gap-3 border-b border-border-subtle p-4 laptop:grid-cols-[minmax(0,1fr)_190px_190px]">
          <SearchInput
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ('')}
            placeholder="Player, round number or hash prefix"
            aria-label="Search the log by player, round number or hash"
          />
          <Select value={game} onValueChange={setGame}>
            <SelectTrigger aria-label="Game">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All games</SelectItem>
              {(logs.data?.games ?? []).map((g) => (
                <SelectItem key={g.slug} value={g.slug}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={event} onValueChange={setEvent}>
            <SelectTrigger aria-label="Event">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EVENT_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <QueryView
          query={logs}
          skeleton={
            <div className="p-5">
              <PageSkeleton tiles={0} rows={6} />
            </div>
          }
        >
          {(d) => (
            <DataTable
              caption="Commit, reveal and verify log"
              columns={cols}
              rows={d.items}
              rowKey={(r) => `${r.kind}-${r.at}-${r.commitment}-${r.scope}`}
              empty={
                <EmptyState
                  type="no-results"
                  title="No log entries match"
                  description="Change the search or the filters. Entries appear as players bet and rotate seeds, and as Orbit Rush rounds start and end."
                />
              }
              mobileCard={(r) => (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-label-l text-text-primary">{r.event}</span>
                    <StatusCell item={r} />
                  </div>
                  <p className="text-caption text-text-secondary">
                    {r.game.name} · {r.scope} · {clock(r.at)} UTC
                  </p>
                  <p className="break-all font-mono text-mono-s text-text-tertiary">
                    {r.commitmentShort}
                  </p>
                  <SeedCell item={r} />
                </div>
              )}
              footer={
                <Pagination
                  page={d.page}
                  totalPages={d.totalPages}
                  total={d.total}
                  pageSize={d.pageSize}
                  onPage={setPage}
                  noun="entries"
                  demo
                />
              }
            />
          )}
        </QueryView>
      </Panel>

      <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <VerifyPanel
          initialGame={initialGame ?? 'pool-dice'}
          initialRef={initialRef}
          games={logs.data?.games ?? [{ slug: 'pool-dice', name: 'Pool Dice' }]}
        />
        <VrfPanel />
      </div>

      <OutcomesNote linkLabel="How seeds and the encryption work" href="/provably-fair">
        Every result is fixed by a seed committed before betting opens (or by Chainlink VRF for
        Global Pool). Unrevealed server seeds are generated and kept encrypted: no admin role can
        read them, this log is append-only, and every entry can be re-verified by players and
        auditors without our help.
      </OutcomesNote>
    </div>
  );
}
