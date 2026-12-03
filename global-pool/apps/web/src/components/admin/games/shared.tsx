'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Ban,
  Check,
  CircleAlert,
  Clock3,
  Scale,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';

import { AdminPageHeader } from '@/components/admin-a/primitives';
import { useAdminSession } from '@/components/admin-a/session';
import { Pill, type Tone } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { GameArt, GAME_TILE_GRADIENT, TILE_GRADIENT_CLASS } from '@/components/brand/game-art';
import { tileArtFor } from '@/components/games/lobby/tile-art';
import { Alert } from '@/components/ui/alert';
import { toast } from '@/components/ui/sonner';
import {
  useDecideRequest,
  useWithdrawRequest,
  type RequestView,
  type GlobalSwitchBanner,
  type TitleState,
} from '@/lib/api/admin-games';
import { apiRequest } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { GAMES_TABS } from './nav';
import { OUTCOMES_NOTE_TITLE, STATE_LABEL, STATE_TONE, clockUtc, dt } from './format';

// ── header + tabs ─────────────────────────────────────────────────────────────────────────────

/** Number of requests waiting for a second approver (the badge on the Configuration tab). */
export function usePendingRequestCount(): number {
  const q = useQuery({
    queryKey: ['admin', 'games', 'requests', 'count'],
    queryFn: () =>
      apiRequest<RequestView[]>('/admin/games/requests', { auth: 'admin' }).then(
        (rows) => rows.filter((r) => r.status === 'pending').length,
      ),
    staleTime: 15_000,
    retry: false,
  });
  return q.data ?? 0;
}

export function GamesTabs() {
  const pathname = usePathname();
  const pending = usePendingRequestCount();
  return (
    <nav
      aria-label="Game Management sections"
      className="-mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0"
    >
      <ul className="flex min-w-max gap-5 border-b border-border-subtle">
        {GAMES_TABS.map((t) => {
          const active = t.prefix ? pathname.startsWith(t.href) : pathname === t.href;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative inline-flex h-11 items-center gap-1.5 whitespace-nowrap text-label-m outline-none focus-visible:shadow-focus-ring',
                  active ? 'text-text-primary' : 'text-text-tertiary hover:text-text-primary',
                )}
              >
                {t.label}
                {t.href === '/admin/games/config' && pending > 0 ? (
                  <span
                    aria-label={`${pending} open change request${pending === 1 ? '' : 's'}`}
                    className="inline-flex size-[18px] items-center justify-center rounded-full bg-status-success-tint text-[11px] font-semibold text-text-success"
                  >
                    {pending}
                  </span>
                ) : null}
                {active ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-brand"
                  />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Page header: breadcrumb › Game Management › page, title (+ badges), description, actions, then the section tabs. */
export function GamesHeader({
  crumb,
  title,
  description,
  actions,
  badges,
}: {
  crumb: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  badges?: React.ReactNode;
}) {
  // Without `games.read` the page says "your role can't open this" and offers nothing to click: no header actions, no tabs
  // (verify2 runner#5). Permissions not known yet count as "no".
  const { can } = useAdminSession();
  const allowed = can('games.read');
  return (
    <>
      <AdminPageHeader
        crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Game Management', href: '/admin/games' },
          { label: crumb },
        ]}
        title={
          badges ? (
            <span className="inline-flex flex-wrap items-center gap-3">
              {title}
              {badges}
            </span>
          ) : (
            title
          )
        }
        description={description}
        actions={allowed ? actions : undefined}
      />
      {allowed ? <GamesTabs /> : null}
    </>
  );
}

// ── small pieces ──────────────────────────────────────────────────────────────────────────────

/** Title art tile (original game art, or the catalogue's own object art). */
export function GameThumb({
  slug,
  name,
  size = 36,
}: {
  slug: string;
  name: string;
  size?: number;
}) {
  const art = tileArtFor(slug);
  const gradient =
    'artKey' in art
      ? TILE_GRADIENT_CLASS[GAME_TILE_GRADIENT[art.artKey]]
      : TILE_GRADIENT_CLASS[art.gradient];
  return (
    <span
      role="img"
      aria-label={`${name} artwork`}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md',
        gradient,
      )}
      style={{ width: size, height: size }}
    >
      {'artKey' in art ? (
        <GameArt game={art.artKey} className="size-[88%]" />
      ) : (
        <span aria-hidden className="block size-[88%] [&>svg]:size-full">
          {art.art}
        </span>
      )}
    </span>
  );
}

/**
 * The Games console while the global games switch (S6) is OFF: every title refuses NEW stakes, whatever its own state says (fx14,
 * verify3 power#2). The console cannot flip the switch — it is a four-eyes request in System > Configuration — so it only says what
 * the switch does and where it is changed. Renders nothing while games are on (and on an older server that sends no banner).
 */
export function GlobalSwitchNotice({ banner }: { banner: GlobalSwitchBanner | null | undefined }) {
  if (!banner) return null;
  return (
    <Alert
      type="warning"
      title={banner.title}
      data-testid="global-switch-banner"
      actions={
        <Link
          href="/admin/system/config"
          className="inline-flex min-h-11 items-center text-label-m text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-6"
        >
          Open System configuration
        </Link>
      }
    >
      {banner.detail}
    </Alert>
  );
}

/** Status pill: icon + words (colour is never the only signal). */
export function StatePill({ state, label }: { state: TitleState; label?: string }) {
  const tone: Tone = STATE_TONE[state];
  const Icon =
    state === 'live'
      ? Check
      : state === 'paused' || state === 'paused_global'
        ? Clock3
        : state === 'disabled'
          ? Ban
          : undefined;
  return (
    <Pill tone={tone} icon={Icon}>
      {label ?? STATE_LABEL[state]}
    </Pill>
  );
}

/** The "Outcomes cannot be changed by admins" panel every Game Management screen carries. */
export function OutcomesNote({
  children,
  linkLabel,
  href,
}: {
  children: React.ReactNode;
  linkLabel?: string;
  href?: string;
}) {
  return (
    <aside
      aria-label={OUTCOMES_NOTE_TITLE}
      className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-default p-5"
    >
      <h2 className="flex items-center gap-2 text-h5 text-text-primary">
        <Scale aria-hidden className="size-[18px] text-icon-muted" />
        {OUTCOMES_NOTE_TITLE}
      </h2>
      <p className="max-w-[1000px] text-body-s text-text-secondary">{children}</p>
      {linkLabel && href ? (
        <Link
          href={href}
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-label-m text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-6"
        >
          {linkLabel}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </aside>
  );
}

/** "Not available by design" strip (what nobody can do here). */
export function NotAvailableStrip({
  items,
  title = 'Not available by design',
}: {
  items: readonly string[];
  title?: string;
}) {
  return (
    <div
      role="group"
      aria-label={title}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-status-danger-tint px-4 py-3"
    >
      <span className="text-label-m text-text-danger">{title}:</span>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {items.map((it) => (
          <li key={it} className="inline-flex items-center gap-1.5 text-body-s text-text-primary">
            <Ban aria-hidden className="size-3.5 shrink-0 text-text-danger" />
            {it}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── four-eyes request pieces ──────────────────────────────────────────────────────────────────

const STEPS = ['Drafted', '2FA', 'Approval', 'In force'] as const;

/** Drafted → 2FA → Approval → in force. A pending request is at "Approval"; a refused one stops there. */
export function ApprovalSteps({ status }: { status: RequestView['status'] }) {
  type StepState = 'done' | 'current' | 'failed' | 'todo';
  const stateOf = (i: number): StepState => {
    if (i < 2) return 'done';
    if (i === 2)
      return status === 'approved' ? 'done' : status === 'pending' ? 'current' : 'failed';
    return status === 'approved' ? 'done' : 'todo';
  };
  return (
    <ol aria-label="Approval progress" className="grid grid-cols-4 gap-1">
      {STEPS.map((s, i) => {
        const st = stateOf(i);
        return (
          <li key={s} className="flex flex-col items-center gap-1 text-center">
            <span
              aria-current={st === 'current' ? 'step' : undefined}
              className={cn(
                'inline-flex size-6 items-center justify-center rounded-full border text-label-s',
                st === 'failed' && 'border-status-danger bg-status-danger-tint text-text-danger',
                st === 'done' && 'border-border-brand bg-brand-tint text-text-brand',
                st === 'current' && 'border-border-brand bg-brand text-text-on-brand',
                st === 'todo' && 'border-border-default text-text-tertiary',
              )}
            >
              {st === 'failed' ? (
                <X aria-hidden className="size-3.5" />
              ) : st === 'done' ? (
                <Check aria-hidden className="size-3.5" />
              ) : (
                i + 1
              )}
            </span>
            <span
              className={cn(
                'text-caption',
                st === 'current' ? 'text-text-primary' : 'text-text-tertiary',
              )}
            >
              {s}
              <span className="sr-only">
                {st === 'done'
                  ? ' (done)'
                  : st === 'current'
                    ? ' (waiting)'
                    : st === 'failed'
                      ? ' (stopped)'
                      : ''}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function RequestStatusPill({ status }: { status: RequestView['status'] }) {
  const map: Record<RequestView['status'], { tone: Tone; label: string }> = {
    pending: { tone: 'info', label: 'Awaiting 2nd approver' },
    approved: { tone: 'success', label: 'Approved' },
    rejected: { tone: 'danger', label: 'Rejected' },
    cancelled: { tone: 'neutral', label: 'Withdrawn' },
    expired: { tone: 'neutral', label: 'Expired' },
  };
  return <Pill tone={map[status].tone}>{map[status].label}</Pill>;
}

/** Approve / reject dialog (reason + fresh 2FA + the four-eyes note; the API refuses the requester and non-approvers). */
export function DecideDialog({
  request,
  decision,
  open,
  onOpenChange,
}: {
  request: RequestView;
  decision: 'approve' | 'reject';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const decide = useDecideRequest(request.approvalId);
  const approve = decision === 'approve';
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${approve ? 'Approve' : 'Reject'} ${request.ref ?? request.approvalRef}`}
      description={
        approve
          ? 'Your own reason and a fresh authenticator code are required. The change is applied in the same step.'
          : 'Nothing changes. Your reason is shown to the requester and kept in the audit log.'
      }
      summary={
        <div className="flex flex-col gap-1">
          <p className="text-label-m text-text-primary">
            {request.game.name} · {request.summary}
          </p>
          <p className="text-caption text-text-tertiary">
            Requested by {request.requestedBy.name} · {dt(request.requestedAt)}
          </p>
          <p className="text-caption text-text-secondary">“{request.reason}”</p>
        </div>
      }
      fourEyes="Four-eyes rule: you are the second admin. A request can never be approved by the person who raised it."
      confirmLabel={approve ? 'Approve and apply' : 'Reject request'}
      confirmVariant={approve ? 'primary' : 'danger'}
      onSubmit={async (v) => {
        const res = await decide.mutateAsync({
          decision,
          reason: v.reason,
          mfaCode: v.mfaCode ?? '',
          reasonCategory: v.reasonCategory,
        });
        toast({
          type: 'success',
          title: approve
            ? `${request.ref ?? request.approvalRef} approved`
            : `${request.ref ?? request.approvalRef} rejected`,
          description: `Recorded in the audit log (#${res.auditSeq}).`,
        });
      }}
    />
  );
}

export function WithdrawDialog({
  request,
  open,
  onOpenChange,
}: {
  request: RequestView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const withdraw = useWithdrawRequest(request.approvalId);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Withdraw ${request.ref ?? request.approvalRef}`}
      description="Take your own request back. Nothing in force changes."
      mfa={false}
      confirmLabel="Withdraw request"
      confirmVariant="secondary"
      onSubmit={async (v) => {
        const res = await withdraw.mutateAsync({ reason: v.reason });
        toast({
          type: 'success',
          title: 'Request withdrawn',
          description: `Recorded in the audit log (#${res.auditSeq}).`,
        });
      }}
    />
  );
}

/** Who can act on a request: requester → withdraw; another admin with games.configure → approve / reject. */
export function RequestFacts({ request }: { request: RequestView }) {
  const exp = request.expiresAt;
  return (
    <dl className="grid gap-x-6 text-body-s">
      {[
        [
          'Requested by',
          `${request.requestedBy.name}${request.requestedBy.title ? ` · ${request.requestedBy.title}` : ''}`,
        ],
        ['Requested', dt(request.requestedAt)],
        [
          request.status === 'pending'
            ? 'Second approver'
            : request.status === 'approved'
              ? 'Approved by'
              : 'Decided by',
          request.status === 'pending'
            ? 'Any other admin with games.configure'
            : (request.decidedBy?.name ?? '—'),
        ],
        [
          request.status === 'pending' ? 'Request expires' : 'Decided',
          request.status === 'pending' ? dt(exp) : dt(request.decidedAt),
        ],
      ].map(([k, v]) => (
        <div
          key={k}
          className="flex items-start justify-between gap-4 border-b border-border-subtle py-2 last:border-0"
        >
          <dt className="text-text-tertiary">{k}</dt>
          <dd className="min-w-0 text-right text-body-s-strong text-text-primary">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReasonQuote({
  label = 'Reason',
  children,
}: {
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md bg-bg-secondary p-3">
      <p className="text-overline uppercase text-text-tertiary">{label}</p>
      <p className="mt-1 text-body-s text-text-primary">“{children}”</p>
    </div>
  );
}

/** Inline error banner (validation / refusal). role=alert so it is announced. */
export function ErrorBanner({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-status-danger/35 bg-status-danger-tint p-4"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-label-m text-text-primary">{title}</p>
        {children ? <div className="text-body-s text-text-secondary">{children}</div> : null}
      </div>
    </div>
  );
}

export function EffectNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-status-info-tint p-3 text-caption text-text-info">
      <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function FourEyesHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-caption text-text-tertiary">
      <Users aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function AuditHint() {
  return (
    <p className="flex items-start gap-2 text-caption text-text-tertiary">
      <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        Every step is written to the hash-chained audit log with the admin, reason, IP and time.
      </span>
    </p>
  );
}

export { clockUtc };
