'use client';

import {
  MARKETING_STATE_LABEL,
  type MarketingCheck,
  type MarketingCheckReport,
  type MarketingItemRow,
  type MarketingItemState,
  type MarketingKind,
  type VersionStatus,
} from '@gp/shared/schemas';
import { Ban, Check, Circle, CircleAlert, Clock3, Eye, Hourglass, Plus, Radio, RotateCcw, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';

import { AdminPageHeader } from '@/components/admin-a/primitives';
import { useAdminSession } from '@/components/admin-a/session';
import { Pill, type Tone } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { useMarketingSummary } from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { dt } from '../affiliates/format';
import { MARKETING_TABS, tabOf } from './nav';

/** Permission that lets a role author a kind (mirrors the API): used only to show or hide buttons — the API enforces it. */
export const AUTHOR_PERMISSION: Record<MarketingKind, string> = {
  banner: 'marketing.promotions.manage',
  promotion: 'marketing.promotions.manage',
  announcement: 'marketing.promotions.manage',
  referral_campaign: 'marketing.promotions.manage',
  notification: 'notifications.send',
  cms_page: 'marketing.cms.manage',
};

/** Page header: breadcrumb › Marketing › page, title (+ badges), description, actions, then the six section tabs. */
export function MarketingHeader({
  crumb,
  title,
  description,
  actions,
  badges,
  tabs = true,
}: {
  crumb: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  badges?: React.ReactNode;
  tabs?: boolean;
}) {
  // No `marketing.promotions.read` → no header actions and no tab row (the page itself says the role can't open it).
  const { can } = useAdminSession();
  const allowed = can('marketing.promotions.read');
  const summary = useMarketingSummary(allowed);
  return (
    <>
      <AdminPageHeader
        crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Marketing', href: '/admin/marketing/banners' }, { label: crumb }]}
        title={badges ? <span className="inline-flex flex-wrap items-center gap-3">{title}{badges}</span> : title}
        description={description}
        actions={allowed ? actions : undefined}
      />
      {tabs && allowed ? (
        <MarketingTabs counts={summary.data ? Object.fromEntries(Object.entries(summary.data.counts).map(([k, v]) => [k, v.inReview])) : {}} />
      ) : null}
    </>
  );
}

export function MarketingTabs({ counts }: { counts: Record<string, number> }) {
  const tabs = MARKETING_TABS.map((t) => ({ href: t.href, label: t.label, key: t.kind }));
  return (
    <nav aria-label="Marketing sections" className="-mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0">
      <PerTabNav tabs={tabs} counts={counts} />
    </nav>
  );
}

function PerTabNav({ tabs, counts }: { tabs: { href: string; label: string; key: string }[]; counts: Record<string, number> }) {
  const pathname = usePathname();
  return (
    <ul className="flex min-w-max gap-5 border-b border-border-subtle">
      {tabs.map((t) => {
        const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
        const n = counts[t.key] ?? 0;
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
              {n > 0 ? (
                <span aria-label={`${n} in compliance review`} className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-warning-tint px-1 text-[11px] font-semibold text-text-warning">
                  {n}
                </span>
              ) : null}
              {active ? <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-brand" /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** "New banner" — only for roles that may author this kind. */
export function NewItemButton({ kind, label }: { kind: MarketingKind; label?: string }) {
  const session = useAdminSession();
  if (!session.can(AUTHOR_PERMISSION[kind] as never)) return null;
  return (
    <Button asChild variant="primary" size="m" className="max-tablet:min-h-11">
      <Link href={`/admin/marketing/items/new?kind=${kind}`}>
        <Plus aria-hidden />
        {label ?? `New ${tabOf(kind).noun}`}
      </Link>
    </Button>
  );
}

// ── status pills ──────────────────────────────────────────────────────────────────────────────

const STATE_PILL: Record<MarketingItemState, { tone: Tone; icon: typeof Check }> = {
  draft: { tone: 'neutral', icon: Clock3 },
  in_review: { tone: 'warning', icon: Eye },
  changes_requested: { tone: 'danger', icon: RotateCcw },
  scheduled: { tone: 'info', icon: Hourglass },
  live: { tone: 'success', icon: Radio },
  ended: { tone: 'neutral', icon: Hourglass },
  retired: { tone: 'neutral', icon: Ban },
};
export function ItemStatePill({ state }: { state: MarketingItemState }) {
  const s = STATE_PILL[state];
  return (
    <Pill tone={s.tone} icon={s.icon}>
      {MARKETING_STATE_LABEL[state]}
    </Pill>
  );
}

export function ReviewPill({ row }: { row: Pick<MarketingItemRow, 'review' | 'liveVersion' | 'latestVersion' | 'ref'> }) {
  const { status, by } = row.review;
  const map: Record<VersionStatus, { tone: Tone; label: string; icon: typeof Check }> = {
    draft: { tone: 'neutral', label: 'Not submitted', icon: Clock3 },
    in_review: { tone: 'warning', label: 'In review', icon: Eye },
    changes_requested: { tone: 'danger', label: 'Changes requested', icon: RotateCcw },
    approved: { tone: 'success', label: `Approved${by ? ` · ${by}` : ''}`, icon: Check },
    superseded: { tone: 'neutral', label: 'Superseded', icon: Check },
  };
  const m = map[status];
  return (
    <Pill tone={m.tone} icon={m.icon}>
      {m.label}
    </Pill>
  );
}

/**
 * Draft → Compliance review → Approved → Scheduled → Live (the workflow every marketing item follows). The flow always
 * describes the LATEST version: while a newer version is in review or sent back, an earlier approved version may be live —
 * `earlierLive` says so instead of showing the later steps as done.
 */
export function StepFlow({ state, review, earlierLive = false }: { state: MarketingItemState; review: VersionStatus; earlierLive?: boolean }) {
  type S = 'done' | 'current' | 'failed' | 'todo';
  const approved = review === 'approved';
  const steps: { label: string; s: S }[] = [
    { label: 'Draft', s: 'done' },
    {
      label: 'Compliance review',
      s: review === 'in_review' ? 'current' : review === 'changes_requested' ? 'failed' : review === 'draft' ? 'todo' : 'done',
    },
    { label: 'Approved', s: approved ? 'done' : 'todo' },
    { label: 'Scheduled', s: !approved ? 'todo' : state === 'live' || state === 'ended' ? 'done' : state === 'scheduled' ? 'current' : 'todo' },
    { label: 'Live', s: !approved ? 'todo' : state === 'live' ? 'current' : state === 'ended' ? 'done' : 'todo' },
  ];
  if (state === 'draft') steps[0]!.s = 'current';
  return (
    <div className="flex flex-col gap-2">
    <ol aria-label="Workflow" className="grid grid-cols-5 gap-1 rounded-lg border border-border-subtle bg-surface-default p-4">
      {steps.map((st, i) => (
        <li key={st.label} className="flex flex-col items-center gap-1.5 text-center">
          <span
            aria-current={st.s === 'current' ? 'step' : undefined}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full border text-label-s',
              st.s === 'failed' && 'border-status-danger bg-status-danger-tint text-text-danger',
              st.s === 'done' && 'border-border-brand bg-brand-tint text-text-brand',
              st.s === 'current' && 'border-border-brand bg-brand text-text-on-brand',
              st.s === 'todo' && 'border-border-default text-text-tertiary',
            )}
          >
            {st.s === 'failed' ? <X aria-hidden className="size-4" /> : st.s === 'done' ? <Check aria-hidden className="size-4" /> : i + 1}
          </span>
          <span className={cn('text-caption', st.s === 'todo' ? 'text-text-tertiary' : st.s === 'failed' ? 'text-text-danger' : 'text-text-primary')}>
            {st.label}
            <span className="sr-only">{st.s === 'done' ? ' (done)' : st.s === 'current' ? ' (now)' : st.s === 'failed' ? ' (changes requested)' : ''}</span>
          </span>
        </li>
      ))}
    </ol>
    {earlierLive && review !== 'approved' ? <p className="px-1 text-caption text-text-tertiary">This flow follows the latest version. An earlier approved version is live until this one is approved.</p> : null}
    </div>
  );
}

// ── automated checks ──────────────────────────────────────────────────────────────────────────

const CHECK_ICON = { pass: Check, fail: X, warn: TriangleAlert } as const;
/**
 * The automated checks. A POLICY row (consent, audience exclusions, who receives a notice) is something the system applies on
 * delivery, not a result this report verified: it is drawn with a neutral shield and the words "Policy", never a green check
 * (verify wave 3, truth#5). The wording scan is advisory — "no match" is not "verified".
 */
export function ChecksList({ checks }: { checks: MarketingCheck[] }) {
  return (
    <ul aria-label="Automated checks" className="flex flex-col gap-2">
      {checks.map((c) => {
        if (c.policy) {
          return (
            <li key={c.key} className="flex items-start justify-between gap-3 text-body-s" data-testid={`policy-${c.key}`}>
              <span className="flex items-start gap-2 text-text-primary">
                <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                <span>
                  {c.label}
                  <span className="sr-only"> — policy applied by the system, not a check of this version</span>
                  {c.detail ? <span className="block text-caption text-text-tertiary">{c.detail}</span> : null}
                </span>
              </span>
              <span className="shrink-0 text-right text-caption text-text-tertiary">{c.result}</span>
            </li>
          );
        }
        const Icon = CHECK_ICON[c.state];
        return (
          <li key={c.key} className="flex items-start justify-between gap-3 text-body-s">
            <span className="flex items-start gap-2 text-text-primary">
              <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', c.state === 'pass' ? 'text-text-success' : c.state === 'warn' ? 'text-text-warning' : 'text-text-danger')} />
              <span>
                {c.label}
                <span className="sr-only"> — {c.state === 'pass' ? 'passed' : c.state === 'warn' ? 'warning' : 'failed'}</span>
                {c.detail ? <span className="block text-caption text-text-tertiary">{c.detail}</span> : null}
              </span>
            </span>
            <span className={cn('shrink-0 text-right text-caption', c.state === 'pass' ? 'text-text-tertiary' : c.state === 'warn' ? 'text-text-warning' : 'text-text-danger')}>{c.result}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function FindingsList({ report }: { report: MarketingCheckReport }) {
  if (report.findings.length === 0) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <h4 className="text-label-m text-text-primary">
        Findings · {report.blocking} blocking{report.warnings ? ` · ${report.warnings} warning${report.warnings === 1 ? '' : 's'}` : ''}
      </h4>
      <ol className="flex flex-col gap-2.5">
        {report.findings.map((f) => (
          <li key={f.n} className="flex items-start gap-2.5">
            <span className={cn('inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold', f.blocking ? 'bg-status-danger text-text-on-danger' : 'bg-status-warning-tint text-text-warning')}>{f.n}</span>
            <span className="flex flex-col">
              <span className="text-body-s-strong text-text-primary">{f.title}</span>
              <span className="text-caption text-text-secondary">{f.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The static "What Compliance checks" panel (the same rules the automated checks apply). */
export const COMPLIANCE_CHECKS = [
  'No “risk-free”, “no risk”, “guaranteed”, “can’t lose” or win-rate claims; no loss-chasing or time-pressure language (the wording scan is advisory: the reviewer’s checklist is the control)',
  'Key terms beside the offer: amount, wagering, expiry, eligibility, game contribution — taken from the programme, never typed',
  '18+ badge and a visible “Terms apply” link; bonus funds shown separately from the real balance',
  'Countdowns count to the real end time — never a looping or resetting timer',
  'Self-excluded, cooling-off, restricted-region and under-18 players are never targeted (applied by the system)',
  'Promotions never change odds, house edge or game outcomes',
] as const;

export function ComplianceChecksList({ items = COMPLIANCE_CHECKS }: { items?: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((c) => (
        <li key={c} className="flex items-start gap-2 text-body-s text-text-primary">
          {/* What a reviewer will look at, not a result: a neutral marker, never a green "verified" check (verify2 truth#17). */}
          <Circle aria-hidden className="mt-1.5 size-2 shrink-0 fill-current text-icon-muted" />
          {c}
        </li>
      ))}
    </ul>
  );
}

export function ScheduleText({ row }: { row: Pick<MarketingItemRow, 'schedule' | 'kind'> }) {
  const { startsAt, endsAt } = row.schedule;
  if (row.kind === 'cms_page') return <span className="text-text-secondary">On approval</span>;
  if (row.kind === 'notification') return <span className="text-text-secondary">{startsAt ? `Send ${dt(startsAt)}` : 'Send on approval'}</span>;
  return (
    <span className="flex flex-col">
      <span className="text-text-primary">{startsAt ? dt(startsAt) : 'On approval'}</span>
      <span className="text-caption text-text-tertiary">{endsAt ? `until ${dt(endsAt)}` : 'ongoing'}</span>
    </span>
  );
}

export function DemoNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-caption text-text-tertiary">
      <DemoBadge size="xs" className="mt-0.5" />
      <span>{children}</span>
    </p>
  );
}

export function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-status-warning-tint p-3 text-caption text-text-warning">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
