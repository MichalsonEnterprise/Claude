'use client';

import { Eye, Fingerprint, Flag, History, Lock } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import {
  DataTable,
  KpiTile,
  PageSkeleton,
  Panel,
  Pill,
  QueryView,
  RevealRegion,
  liveCaption,
  liveState,
  useRevealToken,
  type Column,
} from '@/components/admin-b/primitives';
import { useAdminSession } from '@/components/admin-a/session';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from '@/components/ui/sonner';
import { useFlagRound, useOpenRounds, useRounds, type RoundsResponse } from '@/lib/api/admin-games';
import { cn } from '@/lib/utils';

import { MultiplierCurve } from './charts';
import { clock, clockUtc, count, credits, dt } from './format';
import { GameThumb, GamesHeader, NotAvailableStrip, OutcomesNote } from './shared';

type Row = RoundsResponse['rows'][number];

function PhasePill({ row }: { row: Row }) {
  const tone =
    row.phase.kind === 'running' ? 'success' : row.phase.kind === 'betting' ? 'info' : 'neutral';
  return <Pill tone={tone}>{row.phase.label}</Pill>;
}

/** What the "flag" control really is (fx8, truth#6): an audited note — there is no Compliance case, queue or notification. */
const FLAG_CONTROL = {
  label: 'Add an audited note',
  detail:
    'A note with your reason, written to the audit log. Changes nothing; no Compliance queue exists yet, so nobody is notified.',
} as const;

function FlagDialog({
  game,
  refText,
  open,
  onOpenChange,
}: {
  game: string;
  refText?: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const flag = useFlagRound();
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add an audited note"
      description="Writes your note to the audit log, where it stays visible. It changes nothing: no round, bet, seed or balance is touched. No Compliance queue exists yet, so nobody is notified automatically."
      mfa={false}
      summary={
        <p className="text-label-m text-text-primary">
          {game}
          {refText ? ` · ${refText}` : ''}
        </p>
      }
      confirmLabel="Add audited note"
      reasonPlaceholder="What should be followed up? (stored in the audit log)"
      onSubmit={async (v) => {
        const res = await flag.mutateAsync({
          game,
          ...(refText ? { ref: refText } : {}),
          reason: v.reason,
        });
        toast({
          type: 'success',
          title: 'Audited note added',
          description: `${res.note} (audit #${res.auditSeq})`,
        });
      }}
    />
  );
}

function OpenRoundsPanel({ slug, name }: { slug: string; name: string }) {
  const q = useOpenRounds(slug);
  return (
    <Panel
      title={`${name} · open rounds`}
      description="Read-only: reference, player, stake and idle time. Board, cards and mine positions stay hidden until the round ends."
      demo
      flush
    >
      <QueryView
        query={q}
        skeleton={
          <div className="p-5">
            <PageSkeleton tiles={0} rows={3} />
          </div>
        }
      >
        {(d) =>
          d.items.length === 0 ? (
            <EmptyState
              type="no-data"
              title="No open rounds"
              description="Rounds appear here while a player is mid-round."
            />
          ) : (
            <DataTable
              caption={`${name} open rounds`}
              rows={d.items}
              rowKey={(r) => r.id}
              columns={[
                {
                  key: 'ref',
                  header: 'Round',
                  cell: (r) => <span className="font-mono text-mono-s">{r.ref}</span>,
                },
                {
                  key: 'p',
                  header: 'Player',
                  cell: (r) => (r.player.handle ? `@${r.player.handle}` : r.player.publicId),
                },
                { key: 's', header: 'Stake', align: 'right', cell: (r) => credits(r.stake) },
                { key: 'st', header: 'Started', cell: (r) => clock(r.startedAt) },
                { key: 'i', header: 'Idle', align: 'right', cell: (r) => `${r.idleMinutes} min` },
              ]}
              mobileCard={(r) => (
                <div className="flex items-center justify-between gap-3 text-body-s">
                  <span className="font-mono text-mono-s">{r.ref}</span>
                  <span>{r.player.handle ? `@${r.player.handle}` : r.player.publicId}</span>
                  <span className="tabular-nums">{credits(r.stake)}</span>
                </div>
              )}
            />
          )
        }
      </QueryView>
    </Panel>
  );
}

export function RoundsPageView() {
  const query = useRounds();
  const live = liveState(query);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [revealTick, bumpReveal] = useRevealToken();
  const [flag, setFlag] = React.useState<{ game: string; ref?: string } | null>(null);
  // Adding a note appends to the hash-chained audit log, so it is a write (fx8: games.configure, never games.read).
  const { can } = useAdminSession();
  const canFlag = can('games.configure');

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <QueryView
        query={query}
        skeleton={
          <>
            <GamesHeader crumb="Round management" title="Round management" />
            <PageSkeleton tiles={5} rows={4} />
          </>
        }
      >
        {(d) => {
          const rows = d.rows;
          const sel = rows.find((r) => r.key === selected) ?? rows[0] ?? null;
          const columns: Column<Row>[] = [
            {
              key: 'game',
              header: 'Game',
              cell: (r) => (
                <span className="flex items-center gap-3">
                  <GameThumb slug={r.game.slug} name={r.game.name} />
                  <span className="flex flex-col">
                    <span className="text-label-l text-text-primary">{r.game.name}</span>
                    <span className="text-caption text-text-tertiary">
                      {r.game.category} · {r.game.mechanic}
                    </span>
                  </span>
                </span>
              ),
            },
            {
              key: 'round',
              header: 'Round',
              cell: (r) => <span className="text-label-l">{r.round}</span>,
            },
            { key: 'phase', header: 'Phase', cell: (r) => <PhasePill row={r} /> },
            {
              key: 'started',
              header: 'Started',
              hideBelow: 'laptop',
              cell: (r) => (r.startedAt ? clock(r.startedAt) : '—'),
            },
            { key: 'bets', header: 'Bets', align: 'right', cell: (r) => count(r.bets) },
            {
              key: 'staked',
              header: 'Staked (DEMO credits)',
              align: 'right',
              cell: (r) => credits(r.staked),
            },
            {
              key: 'seed',
              header: 'Seed commit',
              hideBelow: 'laptop',
              cell: (r) => (
                // A commitment is SHOWN here, not checked: a neutral icon, never a green "verified" shield (verify2 truth#17).
                // A row with only a label ("Per-player seeds") has no hash and no icon.
                <span className="inline-flex items-center gap-1.5 font-mono text-mono-s text-text-secondary">
                  {r.seedCommit.short ? (
                    <Fingerprint aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
                  ) : null}
                  {r.seedCommit.short ?? r.seedCommit.label}
                  {r.seedCommit.short ? <span className="sr-only"> (commitment shown, not checked)</span> : null}
                </span>
              ),
            },
            {
              key: 'view',
              header: <span className="sr-only">Select</span>,
              align: 'right',
              className: 'relative',
              cell: (r) => (
                <Button
                  variant="ghost"
                  size="s"
                  aria-label={`Show ${r.game.name} ${r.round}`}
                  aria-pressed={sel?.key === r.key}
                  onClick={() => {
                    setSelected(r.key);
                    bumpReveal();
                  }}
                  className="max-tablet:min-h-11 max-tablet:min-w-11"
                >
                  <Eye aria-hidden />
                </Button>
              ),
            },
          ];
          return (
            <>
              <GamesHeader
                crumb="Round management"
                title="Round management"
                badges={
                  live === 'live' ? (
                    <span className="inline-flex items-center gap-1.5 text-label-s text-text-brand">
                      <span
                        aria-hidden
                        className="size-2 rounded-full bg-brand motion-safe:animate-pulse"
                      />
                      Live feed
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-label-s text-text-warning">
                      <span aria-hidden className="size-2 rounded-full bg-status-warning" />
                      {live === 'offline' ? 'Not live: offline' : 'Not live: refresh failed'}
                    </span>
                  )
                }
                description="Read-only monitoring of rounds in progress across every title. The only round-level controls are the ones the game rules define: add an audited note to a round (it only writes to the audit log) and pause new bets on a title (Game status, dual-approved). Nothing here can set, change, replay or settle a result."
                actions={
                  <>
                    <Button asChild variant="secondary">
                      <Link href="/admin/games/history">
                        <History aria-hidden />
                        Open game history
                      </Link>
                    </Button>
                    <Button asChild variant="secondary">
                      <Link href="/admin/audit">Open audit log</Link>
                    </Button>
                  </>
                }
              />

              <div className="grid grid-cols-2 gap-3 laptop:grid-cols-5">
                <KpiTile label="Rounds in progress" value={count(d.kpis.inProgress)} demo />
                <KpiTile
                  label="Settled · last hour"
                  value={count(d.kpis.settledLastHour)}
                  sub="bets settled"
                />
                <KpiTile
                  label="Median round length"
                  value={
                    d.kpis.medianRoundSeconds === null ? '—' : `${d.kpis.medianRoundSeconds} s`
                  }
                  sub={
                    d.kpis.medianSample
                      ? `${count(d.kpis.medianSample)} stateful rounds · 24 h`
                      : 'no finished stateful rounds'
                  }
                />
                <KpiTile
                  label={`Idle open rounds · ${d.kpis.idleHours} h+`}
                  value={
                    <span className={cn(d.kpis.idleOpenRounds > 0 && 'text-text-warning')}>
                      {count(d.kpis.idleOpenRounds)}
                    </span>
                  }
                  sub="no activity for 6 hours"
                />
                <KpiTile
                  label="Audit notes · 30 d"
                  value={count(d.kpis.flags30d)}
                  sub="added to rounds, in the audit log"
                />
              </div>

              <Panel
                title="Rounds in progress"
                demo
                description={`${liveCaption(live, clockUtc(d.generatedAt))} · instant games settle in the bet request and have no open round`}
                flush
              >
                <DataTable
                  caption="Rounds in progress"
                  columns={columns}
                  rows={rows}
                  rowKey={(r) => r.key}
                  selectedKey={sel?.key ?? null}
                  onRowClick={(r) => {
                    setSelected(r.key);
                    bumpReveal();
                  }}
                  rowAction="none"
                  empty={
                    <EmptyState
                      type="no-data"
                      title="No round is open right now"
                      description="Orbit Rush rounds appear while the loop runs; Twenty-One hands, Vault Sweeper boards and High Card runs appear while a player is mid-round."
                    />
                  }
                  mobileCard={(r) => (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-3">
                          <GameThumb slug={r.game.slug} name={r.game.name} />
                          <span className="truncate text-label-l text-text-primary">
                            {r.game.name} · {r.round}
                          </span>
                        </span>
                        <PhasePill row={r} />
                      </div>
                      <p className="text-caption text-text-tertiary tabular-nums">
                        {count(r.bets)} bets · {credits(r.staked)} DEMO credits staked
                      </p>
                    </div>
                  )}
                />
              </Panel>

              {sel ? (
                <RevealRegion label={`Open round detail: ${sel.game.name}`} token={revealTick}>
                {sel.game.slug === 'orbit-rush' && d.liveCrash ? (
                  <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,1fr)_380px]">
                    <Panel
                      title="Multiplier curve"
                      description={`Orbit Rush · round #${d.liveCrash.number} · ${dt(d.generatedAt)}`}
                      demo
                      actions={<Pill tone={live === 'live' ? 'success' : 'neutral'}>{live === 'live' ? 'Live' : 'Not live'}</Pill>}
                    >
                      <div className="flex flex-col gap-2">
                        <p className="flex items-baseline gap-3">
                          <span className="text-h1 tabular-nums text-text-primary">
                            {d.liveCrash.multiplier}×
                          </span>
                          <span className="text-body-s text-text-secondary">
                            {d.liveCrash.phase === 'running'
                              ? `Running · ${d.liveCrash.elapsedSeconds} s`
                              : 'Betting open — not started'}
                          </span>
                        </p>
                        <MultiplierCurve
                          points={d.liveCrash.curve.points}
                          maxSeconds={d.liveCrash.curve.maxSeconds}
                          cap={d.liveCrash.curve.cap}
                          label={`Orbit Rush round ${d.liveCrash.number}: multiplier ${d.liveCrash.multiplier}× after ${d.liveCrash.elapsedSeconds} seconds`}
                        />
                        <p className="flex items-start gap-2 text-caption text-text-tertiary">
                          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                          Live round — the crash point is already fixed (commit–reveal) and is
                          revealed at the end; admins cannot see it either. House edge{' '}
                          {d.liveCrash.houseEdgePercent}% · max 1,000.00×.
                        </p>
                      </div>
                    </Panel>
                    <Panel title={`Orbit Rush #${d.liveCrash.number}`} demo>
                      <dl className="grid grid-cols-2 gap-4 text-body-s">
                        <div className="col-span-2">
                          <dt className="text-caption text-text-tertiary">Seed commit (SHA-256)</dt>
                          <dd
                            className="font-mono text-mono-s text-text-primary"
                            title={d.liveCrash.commitment}
                          >
                            {d.liveCrash.commitmentShort}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-caption text-text-tertiary">
                            Committed · before bets
                          </dt>
                          <dd className="text-label-l text-text-brand">
                            {clockUtc(d.liveCrash.committedAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-caption text-text-tertiary">Bets · cashed out</dt>
                          <dd className="text-label-l tabular-nums">
                            {count(d.liveCrash.bets)} · {count(d.liveCrash.cashedOut)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-caption text-text-tertiary">Staked</dt>
                          <dd className="text-label-l tabular-nums">
                            {credits(d.liveCrash.staked)} DEMO credits
                          </dd>
                        </div>
                        <div>
                          <dt className="text-caption text-text-tertiary">Config in force</dt>
                          <dd className="text-label-l">
                            {d.liveCrash.configVersion === 0
                              ? 'Published rules'
                              : `v${d.liveCrash.configVersion}`}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-caption text-text-tertiary">Reveal</dt>
                          <dd className="text-label-l">{d.liveCrash.reveal}</dd>
                        </div>
                      </dl>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {canFlag ? (
                          <Button
                            variant="secondary"
                            size="s"
                            onClick={() =>
                              setFlag({ game: 'orbit-rush', ref: `CR-${d.liveCrash!.number}` })
                            }
                            className="max-tablet:min-h-11"
                          >
                            <Flag aria-hidden />
                            Add audit note
                          </Button>
                        ) : null}
                        <Button asChild variant="ghost" size="s" className="max-tablet:min-h-11">
                          <Link href="/admin/games/pf-logs?game=orbit-rush">Open fairness log</Link>
                        </Button>
                      </div>
                    </Panel>
                  </div>
                ) : sel.game.slug !== 'orbit-rush' ? (
                  <div className="flex flex-col gap-3">
                    <OpenRoundsPanel slug={sel.game.slug} name={sel.game.name} />
                    {canFlag ? (
                      <div>
                        <Button
                          variant="secondary"
                          size="s"
                          onClick={() => setFlag({ game: sel.game.slug })}
                          className="max-tablet:min-h-11"
                        >
                          <Flag aria-hidden />
                          Add an audit note for {sel.game.name}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                </RevealRegion>
              ) : null}

              <Panel title="Permitted controls · audited" description={d.controls.settlement}>
                <div className="flex flex-col gap-4">
                  <ul className="grid gap-3 tablet:grid-cols-2">
                    {d.controls.permitted.map((c) => (
                      <li
                        key={c.key}
                        className="rounded-md border border-border-subtle bg-bg-secondary p-3"
                      >
                        <p className="text-label-l text-text-primary">
                          {c.key === 'flag' ? FLAG_CONTROL.label : c.label}
                        </p>
                        <p className="text-caption text-text-tertiary">
                          {c.key === 'flag' ? FLAG_CONTROL.detail : c.detail}
                        </p>
                        {c.key === 'pause' ? (
                          <Button
                            asChild
                            variant="secondary"
                            size="s"
                            className="mt-2 max-tablet:min-h-11"
                          >
                            <Link href="/admin/games/status">Open Game status</Link>
                          </Button>
                        ) : canFlag ? (
                          <Button
                            variant="secondary"
                            size="s"
                            className="mt-2 max-tablet:min-h-11"
                            onClick={() => setFlag({ game: sel?.game.slug ?? 'orbit-rush' })}
                          >
                            <Flag aria-hidden />
                            Add audit note…
                          </Button>
                        ) : (
                          <p className="mt-2 text-caption text-text-tertiary">
                            Your role can read rounds but not add notes (needs games.configure).
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                  <NotAvailableStrip items={d.controls.notAvailable} />
                  {d.flags.length > 0 ? (
                    <div>
                      <h3 className="mb-2 text-overline uppercase text-text-tertiary">
                        Recent audit notes
                      </h3>
                      <ul className="flex flex-col divide-y divide-border-subtle">
                        {d.flags.map((f) => (
                          <li
                            key={f.seq}
                            className="flex flex-wrap items-start justify-between gap-2 py-2 text-body-s"
                          >
                            <span className="min-w-0">
                              <span className="text-label-l text-text-primary">
                                {f.game ?? 'Game'}
                                {f.ref ? ` · ${f.ref}` : ''}
                              </span>
                              <span className="block text-caption text-text-tertiary">
                                {f.by} · {dt(f.at)} · “{f.reason}”
                              </span>
                            </span>
                            <span className="font-mono text-mono-s text-text-tertiary">
                              audit #{f.seq}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </Panel>

              <OutcomesNote linkLabel="Read the game rules" href="/provably-fair">
                Round results are produced by the engine from a seed committed before betting opens.
                Nothing on this page moves money or touches a result; the controls here are
                reason-coded and hash-chained in the audit log, and a note is only a note.
              </OutcomesNote>

              {flag ? (
                <FlagDialog
                  game={flag.game}
                  refText={flag.ref}
                  open
                  onOpenChange={(o) => !o && setFlag(null)}
                />
              ) : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
