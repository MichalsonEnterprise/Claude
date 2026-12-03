'use client';

import {
  AFFILIATE_STATUS_LABEL,
  type AffiliateAdminStatus,
  type FraudCaseStatus,
} from '@gp/shared/schemas';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Ban, Check, CircleAlert, Clock3, Download, Eye, Minus, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';

import { AdminPageHeader } from '@/components/admin-a/primitives';
import { useAdminSession } from '@/components/admin-a/session';
import { Pill, type Tone } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { toast } from '@/components/ui/sonner';
import {
  growthKeys,
  useGrowthExport,
  type AffiliatesResponse,
  type FraudResponse,
  type PayoutsResponse,
  type Series,
} from '@/lib/api/admin-growth';
import { apiRequest } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { count, deltaText, deltaTone } from './format';
import { AFFILIATE_TABS, type GrowthTab } from './nav';

// ── tabs (shared with Marketing) ──────────────────────────────────────────────────────────────

/** Section tabs under the page header: active tab underlined, optional live count badge. */
export function SectionTabs({
  tabs,
  label,
  badges,
}: {
  tabs: readonly GrowthTab[];
  label: string;
  badges?: Partial<Record<NonNullable<GrowthTab['badge']>, number | undefined>>;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0">
      <ul className="flex min-w-max gap-5 border-b border-border-subtle">
        {tabs.map((t) => {
          const active = t.prefix ? pathname.startsWith(t.href) : pathname === t.href;
          const n = t.badge ? badges?.[t.badge] : undefined;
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
                {n !== undefined && n > 0 ? (
                  <span
                    aria-label={`${n} ${t.badge === 'fraud' ? 'open cases' : t.badge === 'payouts' ? 'requests to decide' : 'items'}`}
                    className={cn(
                      'inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold',
                      active ? 'bg-brand text-text-on-brand' : 'bg-status-success-tint text-text-success',
                    )}
                  >
                    {count(n)}
                  </span>
                ) : null}
                {active ? <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-brand" /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const admin = <T,>(path: string, query?: Record<string, string | number>) => apiRequest<T>(path, { auth: 'admin', query });

/** Live counts for the tab badges (cheap one-row queries; they degrade to no badge when a role cannot read them). */
export function useAffiliateBadges(enabled = true) {
  const a = useQuery({
    queryKey: growthKeys.affiliates({ page: 1, pageSize: 1 }),
    queryFn: () => admin<AffiliatesResponse>('/admin/affiliates/overview', { page: 1, pageSize: 1 }),
    staleTime: 30_000,
    retry: false,
    enabled,
  });
  const p = useQuery({
    queryKey: growthKeys.payouts({ page: 1, pageSize: 1, status: 'requested' }),
    queryFn: () => admin<PayoutsResponse>('/admin/affiliates/payouts', { page: 1, pageSize: 1, status: 'requested' }),
    staleTime: 30_000,
    retry: false,
    enabled,
  });
  const f = useQuery({
    queryKey: growthKeys.fraud({ page: 1, pageSize: 1, group: 'active' }),
    queryFn: () => admin<FraudResponse>('/admin/affiliates/fraud', { page: 1, pageSize: 1, group: 'active' }),
    staleTime: 30_000,
    retry: false,
    enabled,
  });
  return { affiliates: a.data?.allTotal, payouts: p.data?.kpis.toDecide.count, fraud: f.data?.kpis.open };
}

/** Page header: breadcrumb › Affiliate Management › page, title (+ badges), description, actions, then the section tabs. */
export function AffiliatesHeader({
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
  // A role without `affiliates.read` gets the page's "can't open this page" state and NOTHING to click: no header actions and
  // no section tabs (verify2 runner#5). Permissions not known yet count as "no".
  const { can } = useAdminSession();
  const allowed = can('affiliates.read');
  const counts = useAffiliateBadges(allowed);
  return (
    <>
      <AdminPageHeader
        crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Affiliate Management', href: '/admin/affiliates' }, { label: crumb }]}
        title={badges ? <span className="inline-flex flex-wrap items-center gap-3">{title}{badges}</span> : title}
        description={description}
        actions={allowed ? actions : undefined}
      />
      {allowed ? <SectionTabs tabs={AFFILIATE_TABS} label="Affiliate Management sections" badges={counts} /> : null}
    </>
  );
}

// ── small pieces ──────────────────────────────────────────────────────────────────────────────

/** A daily series as a tiny line chart (drawing only: the values are never added up here). */
export function Sparkline({ series, tone = 'success', label }: { series: Series | null; tone?: Tone; label: string }) {
  if (!series || series.points.length < 2) return <div aria-hidden className="h-10" />;
  const vals = series.points.map((p) => Number(p.value));
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  const span = max - min || 1;
  const W = 200;
  const H = 40;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * W).toFixed(1)},${(H - 4 - ((v - min) / span) * (H - 8)).toFixed(1)}`);
  const stroke = tone === 'danger' ? 'stroke-status-danger' : tone === 'neutral' ? 'stroke-text-tertiary' : 'stroke-status-success';
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full">
      <polyline points={pts.join(' ')} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={stroke} />
    </svg>
  );
}

/** KPI tile with the change against the previous period and a sparkline (Admin/KPI Tile). */
export function GrowthKpi({
  label,
  value,
  unit,
  delta,
  versus,
  note,
  series,
  demo = true,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string | null;
  delta?: string | null;
  versus?: string;
  note?: React.ReactNode;
  series?: Series | null;
  demo?: boolean;
}) {
  const tone = deltaTone(delta);
  const Icon = tone === 'danger' ? ArrowDown : tone === 'success' ? ArrowUp : Minus;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border-subtle bg-surface-default p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <p className="min-w-0 max-w-full break-words text-label-s text-text-tertiary">{label}</p>
        {demo ? <DemoBadge size="xs" className="ml-auto shrink-0" /> : null}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-1 gap-y-0 text-number-m text-text-primary tabular-nums">
        <span className="min-w-0 break-words">{value}</span>
        {unit ? <span className="text-label-s text-text-tertiary">{unit}</span> : null}
      </p>
      {delta !== undefined || versus ? (
        <p className="flex flex-wrap items-center gap-1.5 text-caption">
          {delta !== undefined ? (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-label-s',
                tone === 'success' && 'bg-status-success-tint text-text-success',
                tone === 'danger' && 'bg-status-danger-tint text-text-danger',
                tone === 'neutral' && 'bg-surface-raised text-text-secondary',
              )}
            >
              <Icon aria-hidden className="size-3" />
              {deltaText(delta)}
            </span>
          ) : null}
          {versus ? <span className="text-text-tertiary">{versus}</span> : null}
        </p>
      ) : null}
      {series !== undefined ? <Sparkline series={series} tone={tone} label={`${label}, last ${series?.points.length ?? 0} days`} /> : null}
      {note ? <p className="text-caption text-text-tertiary">{note}</p> : null}
    </div>
  );
}

const AFFILIATE_TONE: Record<AffiliateAdminStatus, { tone: Tone; icon: typeof Check }> = {
  active: { tone: 'success', icon: Check },
  under_review: { tone: 'warning', icon: Eye },
  suspended: { tone: 'danger', icon: Ban },
};
export function AffiliateStatusPill({ status, held }: { status: AffiliateAdminStatus; held?: number }) {
  if (status === 'active' && held && held > 0) {
    return (
      <Pill tone="danger" icon={ShieldAlert}>
        Commission on hold · {held}
      </Pill>
    );
  }
  const s = AFFILIATE_TONE[status];
  return (
    <Pill tone={s.tone} icon={s.icon}>
      {AFFILIATE_STATUS_LABEL[status]}
    </Pill>
  );
}

const CASE_TONE: Record<FraudCaseStatus, { tone: Tone; icon: typeof Check; label: string }> = {
  open: { tone: 'info', icon: Clock3, label: 'Open' },
  monitoring: { tone: 'neutral', icon: Eye, label: 'Monitoring' },
  escalated: { tone: 'warning', icon: CircleAlert, label: 'Escalated' },
  dismissed: { tone: 'neutral', icon: Check, label: 'Dismissed' },
  confirmed: { tone: 'danger', icon: ShieldAlert, label: 'Confirmed' },
};
export function CaseStatusPill({ status }: { status: FraudCaseStatus }) {
  const s = CASE_TONE[status];
  return (
    <Pill tone={s.tone} icon={s.icon}>
      {s.label}
    </Pill>
  );
}

/** The affiliate (or invited player) in a table cell: handle, public id and code. */
export function PersonCell({ handle, publicId, sub }: { handle: string | null; publicId: string; sub?: React.ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-label-l text-text-primary">{handle ? `@${handle}` : publicId}</span>
      <span className="truncate text-caption text-text-tertiary">{sub ?? publicId}</span>
    </span>
  );
}

/** "DEMO credits · no cash value" line every money screen carries. */
export function DemoCreditsNote({ children }: { children?: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-caption text-text-tertiary">
      <DemoBadge size="xs" className="mt-0.5" />
      <span>{children ?? 'Amounts are DEMO credits: a play balance with no cash value, never bought, withdrawn or converted, and never touching the USDT ledger, wallets, pool or fee ledgers.'}</span>
    </p>
  );
}

/** "What nobody can do here" strip (the guardrails the screens promise). */
export function NotAvailableStrip({ items, title = 'Not available by design' }: { items: readonly string[]; title?: string }) {
  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-status-danger-tint px-4 py-3">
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

// ── export ────────────────────────────────────────────────────────────────────────────────────

/** Browser download of an export (Blob + anchor). Exposed for tests. */
export function downloadCsv(res: { content: string; filename: string }): void {
  const blob = new Blob([res.content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = res.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * Export button + reason dialog. Needs `reports.export` and a written reason; the file is watermarked with the admin, hashed
 * and written to the audit log. Handles are masked.
 */
export function ExportButton({
  dataset,
  month,
  label = 'Export CSV',
  noun,
  disabled,
}: {
  dataset: 'affiliates' | 'commissions' | 'payouts' | 'fraud' | 'consent';
  month?: string;
  label?: string;
  noun: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const exp = useGrowthExport();
  return (
    <>
      <Button variant="secondary" size="m" disabled={disabled} onClick={() => setOpen(true)} className="max-tablet:min-h-11">
        <Download aria-hidden />
        {label}
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Export ${noun}`}
        description="CSV file · handles are masked to their first character · DEMO credits · at most 2,000 rows (a longer result is cut and says so) · watermarked with your name and logged with the time."
        mfa={false}
        confirmLabel="Export CSV"
        reasonPlaceholder="Why do you need this export? (for example: monthly statement check)"
        onSubmit={async (v) => {
          const res = await exp.mutateAsync({ dataset, ...(month ? { month } : {}), reason: v.reason });
          downloadCsv(res);
          // a file cut at the hard row cap says so (never a partial file that looks complete)
          const cut = res.truncated ? ` · TRUNCATED: the first ${res.rows.toLocaleString('en-US')} of ${(res.totalRows ?? res.rows).toLocaleString('en-US')} rows — narrow the filter` : '';
          toast({
            type: res.truncated ? 'warning' : 'success',
            title: `${res.filename} downloaded${res.truncated ? ' (truncated)' : ''}`,
            description: `${res.rows.toLocaleString('en-US')} rows${cut} · SHA-256 ${res.sha256.slice(0, 12)}… · audit #${res.auditSeq}`,
          });
        }}
      />
    </>
  );
}
