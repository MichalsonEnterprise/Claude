import {
  BadgeCheck,
  Ban,
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Flag,
  Laptop,
  Link2,
  Lock,
  Monitor,
  Minus,
  Pause,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Timer,
  TriangleAlert,
  X,
} from 'lucide-react';
import * as React from 'react';

import { Sparkline } from '@/components/admin/games/charts';
import { RoleChip } from '@/components/admin-a/primitives';
import { AddressChip } from '@/components/domain/address-chip';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import { chartDelta } from './charts/chart-data';
import { DeltaChip } from './charts/chart-parts';

/**
 * CMP-16 User components + CMP-17 Admin components — the spec-level sets of the design file (Figma 23:5438), composed
 * from the real UI kit (Badge, Button, Avatar, AddressChip, RoleChip, Sparkline). Every set shows a Badge/DEMO (the
 * `demo` prop, default on). COMPLIANCE BY DESIGN: no admin component offers result editing, winner selection, arbitrary
 * payouts, ledger edits or silent balance adjustments — sensitive actions go through the confirm-with-reason dialog and the
 * four-eyes approval card; audit rows have no edit or delete affordance; reconciliation mismatches open an investigation
 * and never edit the ledger; the circuit breaker pauses NEW entries only and needs two admins.
 */

const ROLE_FINANCE: string = 'finance';
const ROLE_COMPLIANCE: string = 'compliance';

// ── CMP-16 · User ──────────────────────────────────────────────────────────────────────────────────────────────

export type KycStatus = 'not-started' | 'pending' | 'approved' | 'rejected' | 'expired';

const KYC: Record<KycStatus, { label: string; icon: React.ElementType; cls: string }> = {
  'not-started': { label: 'Not started', icon: Minus, cls: 'text-text-secondary' },
  pending: { label: 'Pending', icon: Clock, cls: 'text-status-pending' },
  approved: { label: 'Approved', icon: BadgeCheck, cls: 'text-text-success' },
  rejected: { label: 'Rejected', icon: CircleX, cls: 'text-text-danger' },
  expired: { label: 'Expired', icon: Timer, cls: 'text-text-warning' },
};

/** User/KYC Status Chip (Status × Level L1 – L3): 24 px pill — status icon + “KYC Lx” + divider + status label. */
export function KycStatusChip({ status, level }: { status: KycStatus; level: 1 | 2 | 3 }) {
  const k = KYC[status];
  const Icon = k.icon;
  return (
    <span
      data-slot="kyc-chip"
      data-status={status}
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border-subtle bg-surface-raised px-2.5 text-label-s text-text-primary"
    >
      <Icon aria-hidden className={cn('size-3.5', k.cls)} />
      KYC L{level}
      <span aria-hidden className="h-3 w-px bg-border-default" />
      <span className={k.cls}>{k.label}</span>
    </span>
  );
}

export type TwoFaState = 'on' | 'off' | 'low';

/** User/2FA Status (On · Off · Backup codes low): icon tile + title + status badge + description + one action. */
export function TwoFactorStatus({ state, demo = true }: { state: TwoFaState; demo?: boolean }) {
  const spec = {
    on: { badge: <StatusBadge status="confirmed" label="On" />, text: 'Authenticator app · enabled 3 Mar 2026. Required for withdrawals, address changes and security settings.', action: 'Manage', icon: ShieldCheck, tile: 'bg-status-success-tint text-text-success' },
    off: { badge: <StatusBadge status="rejected" label="Off" />, text: 'Two-factor authentication is not set up. Withdrawals and security changes need it — turn it on before you move funds.', action: 'Turn on 2FA', icon: ShieldAlert, tile: 'bg-status-danger-tint text-text-danger' },
    low: { badge: <StatusBadge status="under_review" label="Backup codes low" />, text: '2 of 10 backup codes left. Generate a new set and store it offline — the old codes stop working.', action: 'Generate codes', icon: TriangleAlert, tile: 'bg-status-warning-tint text-text-warning' },
  }[state];
  const Icon = spec.icon;
  return (
    <div data-slot="two-factor-status" data-state={state} className="flex w-full max-w-[600px] items-start gap-4 rounded-xl border border-border-subtle bg-surface-default p-4">
      <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg', spec.tile)}>
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-label-l">Two-factor authentication</h4>
          {spec.badge}
          {demo && <DemoBadge size="xs" />}
        </div>
        <p className="text-body-s text-text-secondary">{spec.text}</p>
      </div>
      <Button size="s" variant={state === 'on' ? 'secondary' : 'primary'} className="shrink-0 max-tablet:min-h-11">{spec.action}</Button>
    </div>
  );
}

export type DeviceState = 'current' | 'trusted' | 'new';

/** User/Device Row (Current · Trusted · New × Default · Hover): New is flagged with an amber rule and equal-weight actions. */
export function DeviceRow({ state, hover = false, demo = true }: { state: DeviceState; hover?: boolean; demo?: boolean }) {
  const d = {
    current: { icon: Laptop, name: 'MacBook Pro · Chrome', loc: 'Lisbon, PT', ip: '85.240.•••.•••', last: 'Active now', tag: <StatusBadge status="live" label="This device" /> },
    trusted: { icon: Smartphone, name: 'iPhone 15 · Safari', loc: 'Lisbon, PT', ip: '85.240.•••.•••', last: '24 Nov 2026, 21:07 UTC', tag: <StatusBadge status="confirmed" label="Trusted" /> },
    new: { icon: Monitor, name: 'Windows · Edge', loc: 'Madrid, ES', ip: '88.12.•••.•••', last: 'First seen 25 Nov 2026, 09:12 UTC', tag: <StatusBadge status="under_review" label="New device" /> },
  }[state];
  const Icon = d.icon;
  return (
    <div
      data-slot="device-row"
      data-state={state}
      data-hover={hover || undefined}
      className={cn(
        'relative flex w-full max-w-[800px] flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4 tablet:flex-row tablet:items-center',
        hover && 'bg-surface-hover',
        state === 'new' && 'border-l-4 border-l-status-warning',
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-raised text-icon-muted"><Icon aria-hidden className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-label-m">{d.name}</p>
          {d.tag}
          {demo && <DemoBadge size="xs" />}
        </div>
        <p className="text-caption text-text-tertiary">{d.loc} · IP {d.ip} · {d.last}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {state === 'current' && <Button size="s" variant="secondary" className="max-tablet:min-h-11">Sign out</Button>}
        {state === 'trusted' && <Button size="s" variant="secondary" className="max-tablet:min-h-11">Revoke</Button>}
        {state === 'new' && (
          <>
            <Button size="s" variant="secondary" className="max-tablet:min-h-11">It was me</Button>
            <Button size="s" variant="danger" className="max-tablet:min-h-11">Not you? Revoke</Button>
          </>
        )}
      </div>
    </div>
  );
}

/** User/Session Row (Active · Expired × Default · Hover): Active can be revoked, Expired shows a disabled Revoke. */
export function SessionRow({ status, hover = false, demo = true }: { status: 'active' | 'expired'; hover?: boolean; demo?: boolean }) {
  const active = status === 'active';
  return (
    <div
      data-slot="session-row"
      data-status={status}
      className={cn('flex w-full max-w-[800px] flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4 tablet:flex-row tablet:items-center', hover && 'bg-surface-hover')}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-raised text-icon-muted"><Link2 aria-hidden className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-label-m">{active ? 'Session started 27 Nov 2026, 16:40 UTC' : 'Session ended 20 Nov 2026, 08:15 UTC'}</p>
          <StatusBadge status={active ? 'confirmed' : 'expired'} label={active ? 'Active' : 'Expired'} />
          {demo && <DemoBadge size="xs" />}
        </div>
        <p className="text-caption text-text-tertiary">Idle timeout 30 min · security changes ask for the authenticator code again after 15 min</p>
      </div>
      <Button size="s" variant="secondary" disabled={!active} className="max-tablet:min-h-11">Revoke</Button>
    </div>
  );
}

export type NotificationType = 'security' | 'transaction' | 'round' | 'promotion';

const NOTE = {
  security: { icon: ShieldAlert, title: 'New sign-in from Madrid', body: 'Windows · Edge · 25 Nov 2026, 09:12 UTC. If this was not you, revoke the device and change your security settings.', link: 'Review devices', time: '25 Nov, 09:12' },
  transaction: { icon: CircleCheck, title: 'Deposit credited', body: 'DP-77412 · 1,000.00 USDT on Arbitrum · 12 of 12 confirmations.', link: 'View transaction', time: '27 Nov, 18:39' },
  round: { icon: Flag, title: 'Round #1,248 closes at 20:00 UTC', body: 'You have 35 entries in the round. Entries cannot be changed after the close.', link: 'Open the round', time: '27 Nov, 08:00' },
  promotion: { icon: Check, title: 'Daily reward available', body: 'DEMO credits — no cash value. Terms, wagering and expiry are shown before you claim.', link: 'See terms', time: '27 Nov, 00:00' },
} as const;

/** User/Notification Item (Type × Read No · Yes): unread = raised surface, bold title and a mint dot (never the only signal: a text “Unread” label). */
export function NotificationItem({ type, read, demo = true }: { type: NotificationType; read: boolean; demo?: boolean }) {
  const n = NOTE[type];
  const Icon = n.icon;
  return (
    <article
      data-slot="notification-item"
      data-read={read}
      className={cn('flex w-full max-w-[400px] gap-3 rounded-lg border border-border-subtle p-3', read ? 'bg-surface-default' : 'bg-surface-raised')}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-pressed text-icon-muted"><Icon aria-hidden className="size-4" /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start gap-2">
          <p className={cn('flex-1 text-body-s', read ? 'text-text-primary' : 'font-semibold text-text-primary')}>{n.title}</p>
          {!read && (<><span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" /><span className="sr-only">Unread</span></>)}
        </div>
        <p className="text-caption text-text-secondary">{n.body}</p>
        <div className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
          <span>{n.time} UTC</span>
          {demo && <DemoBadge size="xs" />}
          <a href="#user-components" className="ml-auto inline-flex min-h-11 items-center text-text-brand underline-offset-4 hover:underline tablet:min-h-0">{n.link}</a>
        </div>
      </div>
    </article>
  );
}

// ── CMP-17 · Admin ─────────────────────────────────────────────────────────────────────────────────────────────

export type Trend = 'up' | 'down' | 'flat';

const KPI = {
  up: { label: 'Total deposits', value: '12,846,500.00', unit: 'USDT', delta: '8.4', spark: ['40', '43', '41', '47', '52', '50', '58', '61', '60', '66'], def: 'Credited deposits, all networks, last 30 days.' },
  down: { label: 'Active users', value: '41,206', unit: '', delta: '-2.1', spark: ['68', '66', '67', '63', '60', '61', '57', '55', '56', '52'], def: 'Distinct players with a session in the last 30 days.' },
  flat: { label: 'Platform fees', value: '60,700.00', unit: 'USDT', delta: '0', spark: ['34', '35', '33', '34', '34', '33', '35', '34', '34', '34'], def: '0.05 USDT per qualifying entry — never part of the pool.' },
} as const;

/** Admin/KPI Tile (Trend Up · Down · Flat): label, value + unit, sparkline, signed delta vs a named period, definition. */
export function KpiTileSpec({ trend, demo = true }: { trend: Trend; demo?: boolean }) {
  const k = KPI[trend];
  return (
    <article data-slot="kpi-tile" data-trend={trend} className="flex w-full max-w-[280px] flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-caption uppercase tracking-wide text-text-tertiary">{k.label}</p>
        {demo && <DemoBadge size="xs" />}
      </div>
      <p className="text-number-m tabular-nums">{k.value}{k.unit && <span className="ml-1.5 text-label-m text-text-secondary">{k.unit}</span>}</p>
      <Sparkline values={k.spark} tone={trend === 'up' ? 'brand' : trend === 'down' ? 'danger' : 'muted'} label={`${k.label} trend, 30 days`} className="h-10" />
      <DeltaChip delta={chartDelta(k.delta, '30 d')} className="self-start" />
      <p className="text-caption text-text-tertiary">{k.def}</p>
    </article>
  );
}

export type SlaState = 'on-track' | 'at-risk' | 'breached';

/** Admin/Queue Card (Queue KYC · Withdrawals × SLA On track · At risk · Breached): count, SLA bar, oldest item, ownership, Open queue. */
export function QueueCard({ queue, sla, demo = true }: { queue: 'kyc' | 'withdrawals'; sla: SlaState; demo?: boolean }) {
  const q = queue === 'kyc' ? { name: 'KYC review', count: '214', slaH: 'SLA 48 h', owner: 'Assigned to me · 12' } : { name: 'Withdrawals', count: '37', slaH: 'SLA 4 h', owner: 'Needs 2nd approver · 5' };
  const s = {
    'on-track': { pct: 96, label: 'On track', cls: 'bg-status-success', text: 'text-text-success', icon: CircleCheck, oldest: queue === 'kyc' ? '19 h' : '1 h 12 min' },
    'at-risk': { pct: 78, label: 'At risk', cls: 'bg-status-warning', text: 'text-text-warning', icon: TriangleAlert, oldest: queue === 'kyc' ? '41 h' : '3 h 20 min' },
    breached: { pct: 52, label: 'Breached', cls: 'bg-status-danger', text: 'text-text-danger', icon: CircleX, oldest: queue === 'kyc' ? '63 h' : '5 h 40 min' },
  }[sla];
  const Icon = s.icon;
  return (
    <article data-slot="queue-card" data-sla={sla} className="flex w-full max-w-[360px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <h4 className="flex-1 text-label-l">{q.name}</h4>
        <span className={cn('inline-flex items-center gap-1 text-label-s', s.text)}><Icon aria-hidden className="size-3.5" />{s.label}</span>
        {demo && <DemoBadge size="xs" />}
      </div>
      <p className="text-number-l tabular-nums">{q.count}<span className="ml-2 text-label-m text-text-secondary">pending · {q.slaH}</span></p>
      <div role="progressbar" aria-label={`${s.pct}% within SLA`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.pct} className="h-1.5 overflow-hidden rounded-full bg-surface-pressed">
        <span className={cn('block h-full rounded-full', s.cls)} style={{ width: `${s.pct}%` }} />
      </div>
      <p className="text-caption text-text-secondary">{s.pct}% within SLA · oldest item {s.oldest}</p>
      <p className="text-caption text-text-tertiary">{q.owner}</p>
      <Button size="s" variant="secondary" className="self-start max-tablet:min-h-11">Open queue</Button>
    </article>
  );
}

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

/** Admin/Risk Score Meter (Low · Medium · High · Critical): a READ-ONLY model output — 4 bands (0–29, 30–59, 60–84, 85+) with a marker, top factors and the policy outcome. */
export function RiskScoreMeter({ level, demo = true }: { level: RiskLevel; demo?: boolean }) {
  const m = {
    low: { score: 18, factors: 'Verified identity · single device · no chargebacks', outcome: 'No action required.', text: 'text-text-success' },
    medium: { score: 46, factors: 'New device · deposit velocity above average', outcome: 'Monitor — included in the weekly review.', text: 'text-text-warning' },
    high: { score: 72, factors: 'Shared device · rapid deposit → withdrawal pattern', outcome: 'Withdrawals need a second approver (four-eyes).', text: 'text-text-warning' },
    critical: { score: 91, factors: 'Sanctions-list near match · multiple accounts on one device', outcome: 'Hold and open an AML case — compliance decides; support cannot release.', text: 'text-text-danger' },
  }[level];
  const bands = [
    ['Low', 30, 'bg-status-success'],
    ['Medium', 30, 'bg-status-warning'],
    ['High', 25, 'bg-gold-500'],
    ['Critical', 15, 'bg-status-danger'],
  ] as const;
  return (
    <article data-slot="risk-meter" data-level={level} className="flex w-full max-w-[320px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <h4 className="flex-1 text-label-l">Risk score</h4>
        {demo && <DemoBadge size="xs" />}
      </div>
      <p className={cn('text-number-l tabular-nums', m.text)}>{m.score}<span className="ml-2 text-label-m capitalize text-text-secondary">{level}</span></p>
      <div className="relative" role="meter" aria-label={`Risk score ${m.score} of 100, ${level}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.score}>
        <div className="flex gap-0.5 overflow-hidden rounded-full">
          {bands.map(([n, w, c]) => <span key={n} className={cn('h-2', c)} style={{ flexBasis: `${w}%` }} />)}
        </div>
        <span aria-hidden className="absolute -top-1 h-4 w-0.5 rounded-full bg-text-primary" style={{ left: `${m.score}%` }} />
      </div>
      <div className="flex justify-between text-caption text-text-tertiary" aria-hidden><span>0</span><span>30</span><span>60</span><span>85</span><span>100</span></div>
      <p className="text-caption text-text-secondary"><b className="text-text-primary">Top factors:</b> {m.factors}</p>
      <p className="text-caption text-text-secondary"><b className="text-text-primary">Policy outcome:</b> {m.outcome}</p>
      <p className="text-caption text-text-tertiary">Model output, read-only. A score never moves funds or changes a result by itself.</p>
    </article>
  );
}

export { RoleChip };

export type PermissionValue = 'allowed' | 'denied' | 'approval' | 'na';

/** Admin/Permission Cell (Value × State Default · Hover · Focus): 152×40 matrix cell, read-only — changes go through an approval request. */
export function PermissionCell({ value, state = 'default' }: { value: PermissionValue; state?: 'default' | 'hover' | 'focus' }) {
  const v = {
    allowed: { icon: Check, label: 'Allowed', cls: 'text-text-success' },
    denied: { icon: X, label: 'Denied', cls: 'text-text-danger' },
    approval: { icon: Link2, label: 'Needs approval', cls: 'text-text-warning' },
    na: { icon: Minus, label: 'N/A', cls: 'text-text-tertiary' },
  }[value];
  const Icon = v.icon;
  return (
    <span
      role="img"
      aria-label={`${v.label}${value === 'approval' ? ' (four-eyes)' : ''}`}
      data-slot="permission-cell"
      data-value={value}
      className={cn(
        'flex h-10 w-[152px] items-center justify-center gap-1.5 border-r border-b border-border-subtle text-label-s',
        v.cls,
        state === 'hover' && 'bg-surface-hover',
        state === 'focus' && 'outline-2 -outline-offset-2 outline-border-focus',
      )}
    >
      <Icon aria-hidden className="size-4" />
      {v.label}
    </span>
  );
}

const HEAD = 'text-overline uppercase text-text-tertiary';

/** Admin/Audit Log Header — columns match Admin/Audit Log Row. */
export function AuditLogHeader() {
  return (
    <div role="row" className="grid min-w-[1060px] grid-cols-[110px_190px_190px_150px_1fr_110px_210px] gap-3 border-b border-border-subtle bg-bg-secondary/60 px-4 py-2.5">
      {['Time', 'Actor · role', 'Action', 'Target', 'Reason', 'IP', 'Integrity'].map((h) => <span key={h} role="columnheader" className={HEAD}>{h}</span>)}
    </div>
  );
}

/** Admin/Audit Log Row (Default · Hover · Chain alert): immutable — there is NO edit or delete affordance; a hash-chain break is flagged in red with words. */
export function AuditLogRow({ state, demo = true }: { state: 'default' | 'hover' | 'chain-alert'; demo?: boolean }) {
  const alert = state === 'chain-alert';
  return (
    <div
      role="row"
      data-slot="audit-row"
      data-state={state}
      className={cn(
        'grid min-w-[1060px] grid-cols-[110px_190px_190px_150px_1fr_110px_210px] items-start gap-3 border-b border-border-subtle px-4 py-3',
        state === 'hover' && 'bg-surface-hover',
        alert && 'bg-status-danger-tint',
      )}
    >
      <span role="cell" className="text-caption tabular-nums"><b className="block text-text-primary">18:44:12</b><span className="text-text-tertiary">27 Nov 2026</span></span>
      <span role="cell" className="flex flex-col items-start gap-1 text-label-m">A. Marin <RoleChip role={ROLE_FINANCE} /></span>
      <span role="cell" className="text-label-m">Rejected withdrawal<span className="block font-mono text-mono-s text-text-tertiary">withdrawal.reject</span></span>
      <span role="cell" className="text-label-m">WD-20850<span className="block text-caption text-text-tertiary">@nova.k</span></span>
      <span role="cell" className="text-body-s text-text-secondary">Address matches a flagged cluster; customer asked for a fresh address and proof of ownership.</span>
      <span role="cell" className="font-mono text-mono-s text-text-tertiary">85.240.•••.•••</span>
      <span role="cell" className="flex flex-col gap-0.5">
        {alert ? (
          <span className="inline-flex items-center gap-1 text-label-s text-text-danger"><TriangleAlert aria-hidden className="size-4" /> Chain break</span>
        ) : (
          <span className="inline-flex items-center gap-1 text-label-s text-text-success"><Link2 aria-hidden className="size-4" /> Hash chain ✓</span>
        )}
        <span className="font-mono text-mono-s text-text-tertiary">{alert ? 'expected 9f2c…e71a' : '9f2c…e71a'}</span>
        <span className="text-caption text-text-tertiary">Immutable · entry #88213</span>
        {demo && <DemoBadge size="xs" className="mt-0.5 w-fit" />}
      </span>
    </div>
  );
}

export function ReconciliationHeader() {
  return (
    <div role="row" className="grid min-w-[900px] grid-cols-[1.4fr_130px_150px_150px_130px_1.2fr] gap-3 border-b border-border-subtle bg-bg-secondary/60 px-4 py-2.5">
      {['Scope', 'Snapshot', 'On-chain', 'Ledger', 'Difference', 'Status'].map((h) => <span key={h} role="columnheader" className={HEAD}>{h}</span>)}
    </div>
  );
}

/** Admin/Reconciliation Row (Match · Mismatch · Pending): a mismatch opens an investigation — it NEVER edits the ledger. */
export function ReconciliationRow({ status, demo = true }: { status: 'match' | 'mismatch' | 'pending'; demo?: boolean }) {
  const r = {
    match: { scope: 'Round #1,248 pool', snap: '27 Nov 18:42', chain: '186,400.00', ledger: '186,400.00', diff: '0.00', badge: <StatusBadge status="confirmed" label="Match" />, note: 'On-chain and ledger agree.' },
    mismatch: { scope: 'Treasury · BNB Chain', snap: '27 Nov 18:42', chain: '48,212.60', ledger: '48,225.00', diff: '−12.40', badge: <StatusBadge status="failed" label="Mismatch" />, note: 'Investigation INV-0192 opened — no ledger edits; resolution is a new, reasoned posting.' },
    pending: { scope: 'Deposit DP-77412', snap: '27 Nov 18:42', chain: '1,000.00', ledger: 'pending', diff: '—', badge: <StatusBadge status="pending" label="Pending · 7/12" />, note: 'Waiting for confirmations (7 of 12).' },
  }[status];
  return (
    <div role="row" data-slot="reconciliation-row" data-status={status} className={cn('grid min-w-[900px] grid-cols-[1.4fr_130px_150px_150px_130px_1.2fr] items-start gap-3 border-b border-border-subtle px-4 py-3', status === 'mismatch' && 'bg-status-danger-tint')}>
      <span role="cell" className="text-label-m">{r.scope}{demo && <DemoBadge size="xs" className="ml-2" />}</span>
      <span role="cell" className="text-caption text-text-secondary">{r.snap}</span>
      <span role="cell" className="text-label-m tabular-nums">{r.chain}</span>
      <span role="cell" className="text-label-m tabular-nums">{r.ledger}</span>
      <span role="cell" className={cn('text-label-m tabular-nums', status === 'mismatch' && 'text-text-danger')}>{r.diff}</span>
      <span role="cell" className="flex flex-col items-start gap-1">{r.badge}<span className="text-caption text-text-tertiary">{r.note}</span></span>
    </div>
  );
}

export type ApprovalState = 'pending' | 'approved' | 'rejected' | 'expired';

/** Admin/Approval Request Card (four-eyes): requester ≠ approver, mandatory reason, fresh 2FA, expiry, audit entry reference. */
export function ApprovalRequestCard({ state, demo = true }: { state: ApprovalState; demo?: boolean }) {
  const badge = {
    pending: <StatusBadge status="pending" label="Pending second approval" />,
    approved: <StatusBadge status="approved" label="Approved" />,
    rejected: <StatusBadge status="rejected" label="Rejected" />,
    expired: <StatusBadge status="expired" label="Expired" />,
  }[state];
  return (
    <article data-slot="approval-card" data-state={state} className="flex w-full max-w-[460px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-mono text-mono-m">AR-1042</p>
        {badge}
        {demo && <DemoBadge size="xs" />}
      </div>
      <h4 className="text-label-l">Release AML-flagged withdrawal WD-20931</h4>
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-body-s">
        <dt className="text-text-tertiary">Amount</dt><dd className="tabular-nums">1,500.00 USDT</dd>
        <dt className="text-text-tertiary">To</dt><dd><AddressChip address="0x7c4e000000000000000000000000000000a21D" chain="arbitrum" size="s" demo /></dd>
        <dt className="text-text-tertiary">Requested by</dt><dd className="flex flex-wrap items-center gap-2">A. Marin <RoleChip role={ROLE_FINANCE} /></dd>
        <dt className="text-text-tertiary">Second approver</dt><dd className="flex flex-wrap items-center gap-2">K. Osei <RoleChip role={ROLE_COMPLIANCE} /></dd>
        <dt className="text-text-tertiary">Reason</dt><dd className="text-text-secondary">Source of funds verified; customer proof on file (case AML-3317).</dd>
        <dt className="text-text-tertiary">Safeguards</dt><dd className="text-text-secondary">Fresh 2FA required · expires in 4 h · audit entry written on decision</dd>
      </dl>
      {state === 'pending' && (
        <div className="flex flex-wrap gap-2">
          <Button size="s" className="max-tablet:min-h-11">Approve</Button>
          <Button size="s" variant="secondary" className="max-tablet:min-h-11">Reject</Button>
          <p className="basis-full text-caption text-text-tertiary">You cannot approve a request you made yourself.</p>
        </div>
      )}
      {state !== 'pending' && (
        <p className="text-caption text-text-tertiary">
          {state === 'approved' && 'Approved by K. Osei · 27 Nov 2026, 18:57 UTC · audit entry #88244.'}
          {state === 'rejected' && 'Rejected by K. Osei · 27 Nov 2026, 18:57 UTC · reason recorded · audit entry #88244.'}
          {state === 'expired' && 'Not decided within 4 h — nothing was released. Create a new request if it is still needed.'}
        </p>
      )}
    </article>
  );
}

/** Admin/Contract Card (Active · Paused · Deprecated): a pause affects NEW entries only and is requested, never applied, by one admin. */
export function ContractCard({ state, demo = true }: { state: 'active' | 'paused' | 'deprecated'; demo?: boolean }) {
  const c = {
    active: { version: 'v1.3.0', addr: '0x4b1d00000000000000000000000000000077ce', badge: <StatusBadge status="confirmed" label="Active" />, note: 'Accepting entries. Last event: RoundSettled #1,248 · 20:02:10 UTC.', action: 'Request pause (4-eyes)' },
    paused: { version: 'v1.3.0', addr: '0x4b1d00000000000000000000000000000077ce', badge: <StatusBadge status="under_review" label="Paused" />, note: 'Circuit breaker AR-1039 (S. Iyer + K. Osei) paused NEW entries only. Open entries, draws, claims and withdrawals continue.', action: 'Request resume (4-eyes)' },
    deprecated: { version: 'v1.2.4', addr: '0x61e000000000000000000000000000000000b3a8', badge: <StatusBadge status="expired" label="Deprecated" />, note: 'Read-only. Claims on settled rounds remain available.', action: '' },
  }[state];
  return (
    <article data-slot="contract-card" data-state={state} className="flex w-full max-w-[440px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-label-l">DEMO contract {c.version}</h4>
        {c.badge}
        {demo && <DemoBadge size="xs" />}
      </div>
      <div className="flex flex-wrap items-center gap-2"><AddressChip address={c.addr} chain="arbitrum" size="s" demo /><span className="text-caption text-text-tertiary">Arbitrum Sepolia</span></div>
      <p className="text-caption text-text-secondary">Audit: none — DEMO placeholder values · the 48 h timelock and 3-of-5 multisig shown here are layout examples, not deployed controls</p>
      <p className="text-caption text-text-secondary">{c.note}</p>
      {c.action && <Button size="s" variant="secondary" className="self-start max-tablet:min-h-11">{c.action}</Button>}
    </article>
  );
}

export function EventStreamHeader() {
  return (
    <div role="row" className="grid min-w-[1060px] grid-cols-[100px_220px_140px_1fr_110px_100px_140px] gap-3 border-b border-border-subtle bg-bg-secondary/60 px-4 py-2.5">
      {['Time', 'Event', 'Contract', 'Details', 'Network', 'Block', 'Tx hash'].map((h) => <span key={h} role="columnheader" className={HEAD}>{h}</span>)}
    </div>
  );
}

const EVENTS = {
  EntryPurchased: ['18:05:41', 'DEMO contract', '35 entries · 350.00 USDT · round #1,248', '184,203,331', '0x3a1f…09bd'],
  VRFRequested: ['20:00:04', 'DEMO contract', 'requestId 0x9f2c…e71a · round #1,248', '184,251,902', '0x9f2c…e71a'],
  VRFFulfilled: ['20:00:41', 'VRF coordinator', 'requestId 0x9f2c…e71a · 3 confirmations', '184,251,917', '0x51c8…77d0'],
  RoundSettled: ['20:02:10', 'DEMO contract', 'Round #1,248 settled · prizes credited', '184,251,944', '0xd02b…4a13'],
  WithdrawalExecuted: ['18:51:02', 'Treasury', 'WD-20931 · 1,500.00 USDT', '184,243,010', '0x77e1…c5a2'],
  WithdrawalFailed: ['18:52:44', 'Treasury', 'WD-20950 · broadcast reverted — refund pending, funds stay owed', '184,243,051', '0xa90c…12ff'],
  RefundClaimed: ['20:04:12', 'DEMO contract', 'Round #1,245 · 300.00 USDT refunded to @nova.k', '184,252,010', '0x1be7…8c60'],
} as const;

export type EventName = keyof typeof EVENTS;
export const EVENT_NAMES = Object.keys(EVENTS) as EventName[];

/** Admin/Event Stream Row (7 events): read-only on-chain events; WithdrawalFailed carries a danger tint. */
export function EventStreamRow({ event, demo = true }: { event: EventName; demo?: boolean }) {
  const [t, c, d, b, h] = EVENTS[event];
  return (
    <div role="row" data-slot="event-row" data-event={event} className={cn('grid min-w-[1060px] grid-cols-[100px_220px_140px_1fr_110px_100px_140px] items-center gap-3 border-b border-border-subtle px-4 py-2.5', event === 'WithdrawalFailed' && 'bg-status-danger-tint')}>
      <span role="cell" className="text-caption tabular-nums text-text-secondary">{t} UTC</span>
      <span role="cell" className="flex items-center gap-1.5 text-label-m">
        {/* every row reserves the icon slot, so the event names line up; only a failure fills it (icon + word, never colour alone) */}
        {event === 'WithdrawalFailed' ? <CircleAlert aria-hidden className="size-4 shrink-0 text-text-danger" /> : <span aria-hidden className="size-4 shrink-0" />}
        {event}{demo && <DemoBadge size="xs" />}
      </span>
      <span role="cell" className="text-caption text-text-secondary">{c}</span>
      <span role="cell" className="text-body-s text-text-secondary">{d}</span>
      <span role="cell" className="text-caption text-text-secondary">Arbitrum</span>
      <span role="cell" className="font-mono text-mono-s tabular-nums text-text-tertiary">{b}</span>
      <span role="cell" className="font-mono text-mono-s text-text-tertiary">{h}</span>
    </div>
  );
}

/** Admin/Filter Bar (Default · Filtered): search + saved view + export on row 1, filter chips on row 2, result summary; exports are audited. */
export function FilterBar({ filtered, demo = true }: { filtered: boolean; demo?: boolean }) {
  const chips = filtered ? ['Action: Rejected withdrawal', 'Actor: A. Marin', 'Last 7 days'] : [];
  return (
    <div data-slot="filter-bar" data-state={filtered ? 'filtered' : 'default'} className="flex w-full flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 min-w-0 flex-1 basis-56 items-center gap-2 rounded-md border border-border-default bg-surface-raised px-3 text-body-s text-text-tertiary focus-within:border-border-focus">
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="sr-only">Search the audit log</span>
          <input className="min-w-0 flex-1 bg-transparent text-text-primary outline-none placeholder:text-text-tertiary" placeholder="Search actor, target, reason…" defaultValue={filtered ? 'WD-20850' : ''} />
        </label>
        <Button size="s" variant="secondary" className="max-tablet:min-h-11">Saved view: All activity</Button>
        <Button size="s" variant="secondary" className="max-tablet:min-h-11">Export CSV</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(chips.length ? chips : ['Action', 'Actor', 'Date range']).map((c) => (
          <span key={c} className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-label-s max-tablet:min-h-11', filtered ? 'border-border-brand bg-brand-tint text-text-brand' : 'border-border-default bg-surface-raised text-text-secondary')}>
            {c}{filtered && <X aria-hidden className="size-3" />}
          </span>
        ))}
        <Button size="s" variant="ghost" className="max-tablet:min-h-11">More filters</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-2 text-caption text-text-tertiary">
        <span className="text-text-secondary">{filtered ? '14 results' : '88,244 entries'}</span>
        {demo && <DemoBadge size="xs" />}
        <span>Sorted by time, newest first</span>
        <span className="ml-auto">Exports are written to the audit log.</span>
        {filtered && (<><Button size="s" variant="ghost" className="max-tablet:min-h-11">Clear all</Button><Button size="s" variant="ghost" className="max-tablet:min-h-11">Save view</Button></>)}
      </div>
    </div>
  );
}

export type ReasonState = 'default' | 'ready' | 'error' | 'submitted';

/**
 * Admin/Confirm With Reason Dialog (Default · Ready · Error · Submitted). The dialog surface only (the live one is
 * ConfirmWithReasonDialog in components/admin-a/four-eyes): reason category, MANDATORY reason, fresh 2FA code, the four-eyes
 * notice and the audit notice. The submit button stays disabled until reason + code are valid; it submits for approval — it
 * never executes the action by itself.
 */
export function ConfirmWithReasonSpec({ state, demo = true }: { state: ReasonState; demo?: boolean }) {
  const ready = state === 'ready' || state === 'submitted';
  return (
    <div role="group" aria-label={`Confirm with reason — ${state}`} data-slot="confirm-reason" data-state={state} className="flex w-full max-w-[520px] flex-col gap-4 rounded-[20px] border border-border-subtle bg-surface-overlay p-5 shadow-elevation-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="text-h5">Reject flagged withdrawal WD-20931</h4>
          <p className="text-caption text-text-tertiary">1,500.00 USDT · Arbitrum · @nova.k</p>
        </div>
        {demo && <DemoBadge size="xs" />}
      </div>
      {state === 'submitted' ? (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-border-brand bg-brand-tint-subtle p-4">
          <p className="flex items-center gap-2 text-label-l"><CircleCheck aria-hidden className="size-5 text-icon-brand" /> Submitted for approval</p>
          <p className="text-body-s text-text-secondary">Request <b className="font-mono">AR-1043</b> is waiting for a second admin. Nothing changed yet. Audit entry #88245 written.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label className="text-label-m" htmlFor={`cat-${state}`}>Reason category</label>
            <select id={`cat-${state}`} defaultValue="aml" className="h-10 rounded-md border border-border-default bg-surface-raised px-3 text-body-s text-text-primary outline-none focus-visible:border-border-focus">
              <option value="aml">AML / source of funds</option>
              <option value="fraud">Suspected fraud</option>
              <option value="request">Customer request</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-label-m" htmlFor={`why-${state}`}>Reason (required)</label>
            <textarea
              id={`why-${state}`}
              rows={3}
              defaultValue={ready || state === 'error' ? 'Destination address matches a flagged cluster; customer must provide proof of ownership.' : ''}
              placeholder="Explain what you saw and why you are asking for this. Recorded in the audit log."
              className="rounded-md border border-border-default bg-surface-raised p-3 text-body-s text-text-primary outline-none placeholder:text-text-tertiary focus-visible:border-border-focus"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-label-m" htmlFor={`otp-${state}`}>Authenticator code</label>
            <input id={`otp-${state}`} inputMode="numeric" maxLength={6} defaultValue={ready ? '482913' : state === 'error' ? '000000' : ''} aria-invalid={state === 'error'} aria-describedby={state === 'error' ? `otp-err-${state}` : undefined} className={cn('h-12 w-48 rounded-md border bg-surface-raised px-3 text-center font-mono text-mono-m tracking-[0.4em] outline-none focus-visible:border-border-focus', state === 'error' ? 'border-border-danger' : 'border-border-default')} />
            {state === 'error' && <p id={`otp-err-${state}`} role="alert" className="flex items-center gap-1.5 text-caption text-text-danger"><CircleX aria-hidden className="size-3.5" /> That code is not valid. 4 attempts left before the lock.</p>}
          </div>
          <p className="flex items-start gap-2 text-caption text-text-secondary"><Pause aria-hidden className="mt-0.5 size-3.5 shrink-0" /> A second admin must approve — you cannot approve your own request.</p>
          <p className="flex items-start gap-2 text-caption text-text-secondary"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" /> This action is recorded in the immutable audit log.</p>
        </>
      )}
      <div className="flex justify-end gap-2">
        <Button size="m" variant="secondary" className="max-tablet:min-h-11">{state === 'submitted' ? 'Close' : 'Cancel'}</Button>
        {state !== 'submitted' && <Button size="m" variant="danger" disabled={!(state === 'ready')} className="max-tablet:min-h-11">Submit for approval</Button>}
      </div>
    </div>
  );
}

/** Small inline notice used under the admin specimens. */
export function ComplianceCallout({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-border-gold bg-accent-gold-tint p-3 text-body-s text-text-primary">
      <Ban aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-gold" />
      <span>{children}</span>
    </p>
  );
}
