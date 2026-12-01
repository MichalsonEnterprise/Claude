'use client';

import { VIP_REWARDS, type VipRewardView, type VipRewardsView, type VipUpcomingView } from '@gp/shared/vip';
import { Award, CalendarDays, CheckCircle2, Clock, Crown, Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { toast } from '@/components/ui/sonner';
import { failedQueries } from '@/lib/api/errors';
import { useClaimMutation, useVipRewards } from '@/lib/api/vip';
import { cn } from '@/lib/utils';

import {
  EXPIRY,
  REWARD_STATE_LABEL,
  compactRemaining,
  dateTime,
  dateOnly,
  fmt,
  weekdayDateTime,
} from './format';
import {
  BlockedNotice,
  ClaimErrorNote,
  Credits,
  ProgressBar,
  VIP_ROUTES,
  VipFrame,
  VipSkeleton,
  useServerNow,
} from './parts';

const PAGE = 20;

function KindTile({ kind, size = 48 }: { kind: VipRewardView['kind']; size?: 40 | 48 }) {
  const Icon = kind === 'level_up' ? Award : kind === 'monthly' ? CalendarDays : Crown;
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg bg-gold-tint text-icon-gold',
        size === 48 ? 'size-12 [&_svg]:size-6' : 'size-10 [&_svg]:size-5',
      )}
    >
      <Icon />
    </span>
  );
}

const KIND_OVERLINE: Record<VipRewardView['kind'], string> = {
  weekly: 'Weekly reward',
  monthly: 'Monthly reward',
  level_up: 'Level-up reward',
};

/** The expiry line next to a reward's claim button: real, server-defined dates only. */
function ExpiryLine({ r }: { r: VipRewardView }) {
  return (
    <p className="flex items-center gap-1.5 text-caption text-text-tertiary">
      <Clock aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
      {r.expiresAt
        ? `Claim before ${dateTime(r.expiresAt)}`
        : `${r.kind === 'level_up' ? `Reached ${dateTime(r.availableAt)}` : `Calculated ${weekdayDateTime(r.availableAt)}`} · ${EXPIRY.never ? `${EXPIRY.one} — ${EXPIRY.claim}` : EXPIRY.claim}`}
    </p>
  );
}

function ReadyItem({
  r,
  canClaim,
  claim,
  busyId,
}: {
  r: VipRewardView;
  canClaim: boolean;
  claim: ReturnType<typeof useClaimMutation>;
  busyId: string | null | undefined;
}) {
  const busy = claim.isPending && busyId === r.id;
  return (
    <li
      data-testid={`reward-${r.kind}`}
      data-reward-id={r.id}
      data-state={r.state}
      className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-raised p-4 tablet:flex-row tablet:items-center tablet:gap-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 tablet:items-center tablet:gap-4">
        <KindTile kind={r.kind} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-overline uppercase text-text-tertiary">{KIND_OVERLINE[r.kind]}</p>
          <p className="text-body-m-strong">{r.title}</p>
          <p className="text-caption text-text-secondary">{r.detail}</p>
          <ExpiryLine r={r} />
          {r.source === 'demo_seed' && <DemoBadge size="xs" label="Demo history" className="mt-1 self-start" />}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 tablet:justify-end">
        <Credits value={r.amount} className="text-number-m text-text-primary" />
        <Button
          className="max-tablet:min-h-11"
          size="m"
          loading={busy}
          disabled={!canClaim || claim.isPending}
          data-testid="vip-claim"
          aria-label={`Claim ${r.title}, ${fmt(r.amount)} DEMO credits`}
          onClick={() =>
            claim.mutate(
              { id: r.id },
              {
                onSuccess: (res) =>
                  toast({
                    type: 'success',
                    title: 'Reward claimed',
                    description: `+${fmt(res.total)} DEMO credits added to your play balance (${fmt(res.playBalance)}).`,
                  }),
              },
            )
          }
        >
          Claim
        </Button>
      </div>
    </li>
  );
}

type ClaimMutation = ReturnType<typeof useClaimMutation>;

/** Claim every reward ready now — the one call to action, shown in the card (≥ 768) and as a sticky bar on phones. */
function claimAll(claim: ClaimMutation) {
  claim.mutate(
    { id: null },
    {
      onSuccess: (res) =>
        toast({
          type: 'success',
          title: `${res.claimed.length} rewards claimed`,
          description: `+${fmt(res.total)} DEMO credits added to your play balance (${fmt(res.playBalance)}).`,
        }),
    },
  );
}

function ReadyCard({ d, claim }: { d: VipRewardsView; claim: ClaimMutation }) {
  const busyId = claim.isPending ? claim.variables?.id : undefined;
  const can = d.eligibility.canClaim;
  return (
    <Card variant="default" radius="xl" padding="m" className="gap-4" data-testid="vip-ready">
      <div className="flex flex-col gap-1 tablet:flex-row tablet:items-start tablet:justify-between tablet:gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-h4">Ready to claim</h2>
          <p className="max-w-[420px] text-body-s text-text-secondary">
            Claim now, or leave it — a calculated reward waits for you{EXPIRY.never ? ' and never expires' : `: ${EXPIRY.claim}`}. Claiming is optional.
          </p>
        </div>
        <p className="flex items-baseline gap-2" data-testid="vip-claimable-total">
          <Credits value={d.claimableTotal} className="text-number-l" />
          <DemoBadge size="s" />
        </p>
      </div>
      {d.claimable.length === 0 ? (
        <EmptyState
          type="no-data"
          className="rounded-lg border border-dashed border-border-subtle py-8"
          title="Nothing to claim right now"
          description="Level-up rewards appear when you reach a new level; weekly and monthly rewards appear once they are calculated. Rewards you claimed are in the history below."
          actions={
            <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m">
              <Link href={VIP_ROUTES.level}>See your level</Link>
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {d.claimable.map((r) => (
            <ReadyItem key={r.id} r={r} canClaim={can} claim={claim} busyId={busyId} />
          ))}
        </ul>
      )}
      <ClaimErrorNote error={claim.error} />
      {!can && d.claimable.length > 0 && (
        <p className="text-caption text-text-secondary" data-testid="vip-claims-paused">
          Claims are paused — see the note above. Your rewards are kept.
        </p>
      )}
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <p className="max-w-[440px] text-caption text-text-tertiary">
          Rewards are DEMO credits for your play balance — no cash value, no wagering. Rakeback and cashback are claimed in{' '}
          <Link href={VIP_ROUTES.rakeback} className="text-text-secondary underline underline-offset-2 hover:text-text-primary">
            Promotions
          </Link>
          .
        </p>
        {d.claimable.length > 1 && (
          <Button
            size="l"
            className="max-tablet:hidden"
            loading={claim.isPending && claim.variables?.id === null}
            disabled={!can || claim.isPending}
            data-testid="vip-claim-all"
            onClick={() => claimAll(claim)}
          >
            Claim all · {fmt(d.claimableTotal)} DEMO credits
          </Button>
        )}
      </div>
    </Card>
  );
}

function UpcomingRow({ u, now }: { u: VipUpcomingView; now: number | null }) {
  return (
    <li className="flex items-start gap-3" data-testid={`upcoming-${u.key}`}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-body-s-strong">{u.title}</p>
        <p className="text-caption text-text-tertiary">
          {u.detail}
          {u.at && (
            <>
              {' '}
              · {weekdayDateTime(u.at)}
              {now !== null && <> · in {compactRemaining(u.at, now)}</>}
            </>
          )}
        </p>
        {u.progress && <ProgressBar percent={u.progress.percent} size="s" label={`Progress: ${u.title}`} className="max-w-[260px]" />}
      </div>
      {u.at ? (
        <StatusBadge status="pending" label="Scheduled" />
      ) : (
        <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-surface-raised px-2 text-[11px] font-semibold text-text-secondary [&_svg]:size-3">
          <Lock aria-hidden />
          {REWARD_STATE_LABEL.locked}
        </span>
      )}
    </li>
  );
}

function ComingUp({ d }: { d: VipRewardsView }) {
  const now = useServerNow(d.serverTime);
  return (
    <Card variant="default" radius="xl" padding="m" className="gap-4" data-testid="vip-upcoming">
      <h2 className="text-h5">Coming up</h2>
      {d.upcoming.length === 0 ? (
        <p className="text-body-s text-text-secondary">Nothing scheduled — you have reached the top of the ladder.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {d.upcoming.map((u) => (
            <UpcomingRow key={u.key} u={u} now={now} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Where a history row went. It follows whether a DEMO credit was actually booked (`credited`, derived from the claim's
 * grant) — never the reward's source: a seeded reward that the player really claimed IS credited.
 */
const paidTo = (r: VipRewardView): string => (r.credited ? 'Play balance' : 'Nothing credited');

function StateBadge({ r }: { r: VipRewardView }) {
  if (r.state === 'claimed') return <StatusBadge status="confirmed" label={REWARD_STATE_LABEL.claimed} />;
  if (r.state === 'expired') return <StatusBadge status="expired" label={REWARD_STATE_LABEL.expired} />;
  if (r.state === 'locked') return <StatusBadge status="pending" label={REWARD_STATE_LABEL.locked} />;
  return <StatusBadge status="new" label={REWARD_STATE_LABEL.available} />;
}

function HistoryCard({
  d,
  onMore,
  loadingMore,
}: {
  d: VipRewardsView;
  onMore: () => void;
  loadingMore: boolean;
}) {
  const items = d.history.items;
  return (
    <Card variant="default" radius="xl" padding="none" className="overflow-hidden" data-testid="vip-reward-history">
      <div className="flex items-center gap-3 p-4 tablet:p-5">
        <h2 className="text-h4">Reward history</h2>
        <DemoBadge size="s" />
      </div>
      {items.length === 0 ? (
        <EmptyState
          type="no-data"
          title="No claimed rewards yet"
          description="Rewards you claim are listed here with the date and the amount added to your play balance."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto border-t border-border-subtle tablet:block">
            <table className="w-full border-collapse text-body-s" data-testid="vip-reward-table">
              <thead className="bg-bg-secondary/60">
                <tr className="text-overline uppercase text-text-tertiary">
                  <th className="h-10 px-5 text-left font-semibold">Date</th>
                  <th className="h-10 px-4 text-left font-semibold">Reward</th>
                  <th className="h-10 px-4 text-right font-semibold">Amount</th>
                  <th className="h-10 px-4 text-left font-semibold">Status</th>
                  <th className="h-10 px-5 text-left font-semibold">Paid to</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} data-testid="vip-reward-row" className="border-t border-border-subtle">
                    <td className="whitespace-nowrap px-5 py-3.5 text-text-secondary">
                      {dateTime(r.claimedAt ?? r.availableAt)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="flex flex-col">
                        <span className="text-body-s-strong">{r.title}</span>
                        <span className="text-caption text-text-tertiary">
                          {r.detail}
                          {r.state === 'claimed' && !r.credited && ' · demo history, nothing credited'}
                        </span>
                      </span>
                    </td>
                    <td className={cn('whitespace-nowrap px-4 py-3.5 text-right', r.credited ? 'text-text-success' : 'text-text-tertiary')}>
                      <Credits value={r.amount} signed={r.credited} />
                    </td>
                    <td className="px-4 py-3.5">
                      <StateBadge r={r} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-text-secondary" data-credited={r.credited ? 'true' : 'false'}>
                      {paidTo(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col border-t border-border-subtle tablet:hidden" data-testid="vip-reward-list">
            {items.map((r) => (
              <li key={r.id} data-testid="vip-reward-item" className="flex items-start gap-3 border-b border-border-subtle px-4 py-3 last:border-0">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="text-body-s-strong">{r.title}</p>
                  <p className="text-caption text-text-tertiary">
                    {dateOnly(r.claimedAt ?? r.availableAt)} · {r.credited ? 'to play balance' : 'nothing credited'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={r.credited ? 'text-text-success' : 'text-text-tertiary'}>
                    <Credits value={r.amount} signed={r.credited} />
                  </span>
                  <StateBadge r={r} />
                </div>
              </li>
            ))}
          </ul>
          {d.history.total > items.length && (
            <div className="flex items-center justify-between gap-3 border-t border-border-subtle px-4 py-3">
              <p className="text-caption text-text-tertiary">
                Showing {items.length} of {d.history.total}
              </p>
              <Button className="max-tablet:min-h-11" variant="secondary" size="m" loading={loadingMore} onClick={onMore}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function TermsStrip() {
  const days = VIP_REWARDS.claimWindowDays;
  const items = [
    'Paid in DEMO credits to your play balance',
    'No wagering requirements',
    days === null ? 'Never expires — nothing is lost by waiting' : `Claim within ${days} days of calculation`,
    'Never changes odds or outcomes',
  ];
  return (
    <Card variant="sunken" padding="s" className="gap-3 tablet:flex-row tablet:items-center" data-testid="vip-terms-strip">
      <ul className="grid flex-1 gap-2 tablet:grid-cols-2 laptop:grid-cols-4">
        {items.map((s) => (
          <li key={s} className="flex items-start gap-2 text-caption text-text-secondary">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-success" />
            {s}
          </li>
        ))}
      </ul>
      <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
        <Link href={VIP_ROUTES.terms}>Terms apply</Link>
      </Button>
    </Card>
  );
}

/** USR-V3 — rewards: ready to claim, coming up and the claimed history (claim states). */
export function VipRewardsPage() {
  const [limit, setLimit] = React.useState(PAGE);
  const q = useVipRewards(limit);
  const claim = useClaimMutation();
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <VipFrame
      tab="rewards"
      title="VIP rewards"
      description={`Paid in DEMO credits to your play balance with no wagering. Calculated rewards wait for you — ${EXPIRY.nothing}.`}
      mobileSub="DEMO credits to play balance · no wagering"
      rewardsCount={d?.claimable.length}
      actions={
        <Button className="max-tablet:min-h-11" asChild variant="ghost" size="m" leadingIcon={<ShieldCheck aria-hidden />}>
          <Link href={VIP_ROUTES.terms}>Reward rules</Link>
        </Button>
      }
    >
      {failure.failed ? (
        <ErrorState error={failure.error} onRetry={failure.retry} retrying={failure.retrying} what="your VIP rewards" />
      ) : !d ? (
        <VipSkeleton rows={2} />
      ) : (
        <>
          <BlockedNotice eligibility={d.eligibility} />
          <div className="grid items-start gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
            <ReadyCard d={d} claim={claim} />
            <ComingUp d={d} />
          </div>
          <HistoryCard
            d={d}
            loadingMore={q.isFetching && limit > PAGE}
            onMore={() => setLimit((l) => l + PAGE)}
          />
          <TermsStrip />
          {d.claimable.length > 1 && (
            <div
              data-testid="vip-sticky-claim"
              className="sticky bottom-[calc(var(--gp-tabbar-h,56px)+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-border-subtle bg-surface-overlay/95 px-4 py-3 shadow-elevation-3 backdrop-blur-md tablet:hidden"
            >
              <Button
                size="l"
                block
                loading={claim.isPending && claim.variables?.id === null}
                disabled={!d.eligibility.canClaim || claim.isPending}
                data-testid="vip-claim-all-sticky"
                onClick={() => claimAll(claim)}
              >
                Claim all · {fmt(d.claimableTotal)} DEMO credits
              </Button>
            </div>
          )}
        </>
      )}
    </VipFrame>
  );
}

