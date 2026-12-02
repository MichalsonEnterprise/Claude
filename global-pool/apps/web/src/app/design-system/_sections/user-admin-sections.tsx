import {
  ApprovalRequestCard,
  AuditLogHeader,
  AuditLogRow,
  ComplianceCallout,
  ConfirmWithReasonSpec,
  ContractCard,
  DeviceRow,
  EVENT_NAMES,
  EventStreamHeader,
  EventStreamRow,
  FilterBar,
  KpiTileSpec,
  KycStatusChip,
  NotificationItem,
  PermissionCell,
  QueueCard,
  ReconciliationHeader,
  ReconciliationRow,
  RiskScoreMeter,
  RoleChip,
  SessionRow,
  TwoFactorStatus,
  type KycStatus,
  type NotificationType,
  type PermissionValue,
  type RiskLevel,
  type SlaState,
} from '@/components/design-system/account-admin-parts';
import { DemoBadge } from '@/components/ui/demo-badge';

import { regionAttrs } from '@/components/design-system/scroll-box';
import { DsSection, Specimen } from './ds';

/**
 * CMP-16 User components and CMP-17 Admin components (Figma 23:5438). Spec-level sets composed from the real UI kit; the
 * live screens use the API-bound counterparts (account/*, admin-a/*, admin-b/*, admin/*). Every set shows Badge/DEMO.
 */

const KYC_STATUSES: KycStatus[] = ['not-started', 'pending', 'approved', 'rejected', 'expired'];
const NOTE_TYPES: NotificationType[] = ['security', 'transaction', 'round', 'promotion'];
const ROLES = ['super_admin', 'finance', 'compliance', 'support', 'read_only'] as const;
const PERMS: PermissionValue[] = ['allowed', 'denied', 'approval', 'na'];

function Scroll({ children, label, min = 1000 }: { children: React.ReactNode; label: string; min?: number }) {
  return (
    <div {...regionAttrs(label)} className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default">
      <div role="table" aria-label={label} style={{ minWidth: min }}>{children}</div>
    </div>
  );
}

export function UserComponentsSection() {
  return (
    <DsSection
      id="user-components"
      title="User components (CMP-16)"
      description="KYC status chip, two-factor status, device and session rows, notification item. Statuses always pair an icon with a word; destructive actions (Revoke) are never the only choice on a flagged device; every row can be used with a keyboard."
    >
      <div className="flex items-center gap-2"><DemoBadge size="m" /><span className="text-body-s text-text-secondary">Example devices, places and times are DEMO values.</span></div>

      <Specimen label="User/KYC Status Chip — Status Not started · Pending · Approved · Rejected · Expired × Level L1 · L2 · L3" bodyClassName="block">
        <div className="overflow-x-auto" {...regionAttrs('KYC chip variants')}>
          <table className="border-collapse">
            <tbody>
              {([1, 2, 3] as const).map((lvl) => (
                <tr key={lvl}>
                  <th scope="row" className="pr-4 text-left text-caption text-text-secondary">L{lvl}</th>
                  {KYC_STATUSES.map((st) => <td key={st} className="p-1.5"><KycStatusChip status={st} level={lvl} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Specimen>

      <Specimen label="User/2FA Status — On · Off · Backup codes low" bodyClassName="grid gap-4 items-start">
        <TwoFactorStatus state="on" />
        <TwoFactorStatus state="off" />
        <TwoFactorStatus state="low" />
      </Specimen>

      <Specimen label="User/Device Row — State Current · Trusted · New × Interaction Default · Hover" bodyClassName="grid gap-3 items-start">
        {(['current', 'trusted', 'new'] as const).flatMap((s) => [
          <DeviceRow key={s} state={s} />,
          <DeviceRow key={`${s}-h`} state={s} hover />,
        ])}
      </Specimen>

      <Specimen label="User/Session Row — Status Active · Expired × Interaction Default · Hover" bodyClassName="grid gap-3 items-start">
        <SessionRow status="active" />
        <SessionRow status="active" hover />
        <SessionRow status="expired" />
        <SessionRow status="expired" hover />
      </Specimen>

      <Specimen label="User/Notification Item — Type Security · Transaction · Round · Promotion × Read No · Yes" bodyClassName="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4 items-start">
        {NOTE_TYPES.flatMap((t) => [<NotificationItem key={t} type={t} read={false} />, <NotificationItem key={`${t}-r`} type={t} read />])}
      </Specimen>
    </DsSection>
  );
}

export function AdminComponentsSection() {
  const levels: RiskLevel[] = ['low', 'medium', 'high', 'critical'];
  const slas: SlaState[] = ['on-track', 'at-risk', 'breached'];
  return (
    <DsSection
      id="admin-components"
      title="Admin components (CMP-17)"
      description="Admin building blocks for the operations console. Controlled operations only: no component offers result editing, winner selection, arbitrary payouts, ledger edits or balance adjustments."
    >
      <div className="flex items-center gap-2"><DemoBadge size="m" /><span className="text-body-s text-text-secondary">Names, ids, hashes and amounts are DEMO values.</span></div>
      <ComplianceCallout>
        Controlled operations only. Sensitive actions route through the confirm-with-reason dialog and the four-eyes approval card; the circuit-breaker pause
        affects <b>new entries only</b> and needs two admins; reconciliation mismatches open an investigation and never edit the ledger; audit rows have no
        edit or delete affordance.
      </ComplianceCallout>

      <Specimen label="Admin/KPI Tile — Trend Up · Down · Flat (sparkline + signed delta vs a named period + DEMO)" bodyClassName="grid gap-4 tablet:grid-cols-3 items-start">
        <KpiTileSpec trend="up" /><KpiTileSpec trend="down" /><KpiTileSpec trend="flat" />
      </Specimen>

      <Specimen label="Admin/Queue Card — Queue KYC 214 · Withdrawals 37 × SLA On track · At risk · Breached" bodyClassName="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3 items-start">
        {(['kyc', 'withdrawals'] as const).flatMap((q) => slas.map((s) => <QueueCard key={`${q}-${s}`} queue={q} sla={s} />))}
      </Specimen>

      <Specimen label="Admin/Risk Score Meter — Level Low · Medium · High · Critical (read-only model output)" bodyClassName="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4 items-start">
        {levels.map((l) => <RiskScoreMeter key={l} level={l} />)}
      </Specimen>

      <Specimen label="Admin/Role Chip — Role Super Admin · Finance · Compliance · Support · Read-only × Size S · M (the real RoleChip)" bodyClassName="block">
        <div className="flex flex-col gap-3">
          {(['s', 'm'] as const).map((size) => (
            <div key={size} className="flex flex-wrap items-center gap-3">
              <span className="w-8 text-caption uppercase text-text-tertiary">{size}</span>
              {ROLES.map((r) => <RoleChip key={r} role={r} size={size} />)}
            </div>
          ))}
        </div>
      </Specimen>

      <Specimen label="Admin/Permission Cell — Value Allowed · Denied · Requires approval · N/A × State Default · Hover · Focus (read-only; changes go through an approval request)" bodyClassName="block">
        <div {...regionAttrs('Permission cells')} className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default">
          <table className="border-collapse">
            <tbody>
              {PERMS.map((v) => (
                <tr key={v}>
                  <th scope="row" className="px-3 text-left text-caption capitalize text-text-secondary">{v}</th>
                  {(['default', 'hover', 'focus'] as const).map((st) => <td key={st} className="p-0"><PermissionCell value={v} state={st} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Specimen>

      <Specimen label="Admin/Audit Log Header + Row — Default · Hover · Chain alert (immutable: no edit, no delete)" bodyClassName="block">
        <Scroll label="Audit log rows" min={1060}>
          <AuditLogHeader />
          <AuditLogRow state="default" />
          <AuditLogRow state="hover" />
          <AuditLogRow state="chain-alert" />
        </Scroll>
      </Specimen>

      <Specimen label="Admin/Reconciliation Header + Row — Match · Mismatch · Pending (a mismatch opens an investigation, never edits the ledger)" bodyClassName="block">
        <Scroll label="Reconciliation rows" min={900}>
          <ReconciliationHeader />
          <ReconciliationRow status="match" />
          <ReconciliationRow status="mismatch" />
          <ReconciliationRow status="pending" />
        </Scroll>
      </Specimen>

      <Specimen label="Admin/Approval Request Card — State Pending · Approved · Rejected · Expired (four-eyes)" bodyClassName="grid gap-4 tablet:grid-cols-2 items-start">
        {(['pending', 'approved', 'rejected', 'expired'] as const).map((s) => <ApprovalRequestCard key={s} state={s} />)}
      </Specimen>

      <Specimen label="Admin/Contract Card — Active · Paused · Deprecated" bodyClassName="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3 items-start">
        {(['active', 'paused', 'deprecated'] as const).map((s) => <ContractCard key={s} state={s} />)}
      </Specimen>

      <Specimen label="Admin/Event Stream Header + Row — 7 on-chain events (read-only)" bodyClassName="block">
        <Scroll label="Event stream rows" min={1000}>
          <EventStreamHeader />
          {EVENT_NAMES.map((e) => <EventStreamRow key={e} event={e} />)}
        </Scroll>
      </Specimen>

      <Specimen label="Admin/Filter Bar — Default · Filtered" bodyClassName="grid gap-4 items-start">
        <FilterBar filtered={false} />
        <FilterBar filtered />
      </Specimen>

      <Specimen label="Admin/Confirm With Reason Dialog — Default · Ready · Error · Submitted" bodyClassName="grid gap-4 tablet:grid-cols-2 items-start">
        {(['default', 'ready', 'error', 'submitted'] as const).map((s) => <ConfirmWithReasonSpec key={s} state={s} />)}
      </Specimen>
    </DsSection>
  );
}
