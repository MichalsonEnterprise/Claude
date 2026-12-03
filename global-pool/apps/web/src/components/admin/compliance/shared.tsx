'use client';

/**
 * Building blocks shared by the admin Compliance (C3…C7) and System (S4…S6) screens: the four-eyes request card (one
 * look for every kind of request), the CSV export dialog and a few small layout helpers. Token classes only.
 */
import type { ChangeRequestRow, RgExportResult } from '@gp/shared/schemas-lite';
import { CircleCheck, Clock, Download, Undo2, Users, X } from 'lucide-react';
import * as React from 'react';

import { Pill, RequesterNotice, dt, requesterBlocksApproval } from '@/components/admin-b/primitives';
import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useDecideRequest,
  useWithdrawRequest,
  type RequestScope,
} from '@/lib/api/admin-compliance';
import { cn } from '@/lib/utils';

import { REQUEST_STATUS_LABEL, REQUEST_STATUS_TONE, downloadCsv, requestNeeds } from './format';

/** How many decided (approved / declined / withdrawn / lapsed) requests a list shows before “Show earlier”. */
export const DECIDED_REQUESTS_SHOWN = 5;

export const FOUR_EYES_NOTICE =
  'A different admin who holds the permission must approve this with their own reason and a fresh 2FA code. Nothing changes until then, and the request lapses after 24 hours.';

/** Removing a country restriction is stricter: the approver must also hold a DIFFERENT ROLE than the requester. */
export const FOUR_EYES_PERMIT_NOTICE =
  'A different admin who holds the permission must approve this with their own reason and a fresh 2FA code, and the approver must hold a DIFFERENT ROLE than you. Nothing changes until then, and the request lapses after 24 hours.';

export function RequestStatusPill({ status }: { status: ChangeRequestRow['status'] }) {
  return (
    <Pill
      tone={REQUEST_STATUS_TONE[status]}
      icon={status === 'approved' ? CircleCheck : status === 'pending' ? Clock : undefined}
    >
      {REQUEST_STATUS_LABEL[status]}
    </Pill>
  );
}

function FromTo({ row }: { row: ChangeRequestRow }) {
  if (!row.target.from && !row.target.to) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border-subtle bg-bg-secondary p-3 text-body-s">
      <span className="text-text-tertiary">{row.target.label}</span>
      {row.target.from ? (
        <span className="text-text-secondary break-all">{row.target.from}</span>
      ) : null}
      {row.target.from && row.target.to ? (
        <span aria-hidden className="text-icon-muted">
          →
        </span>
      ) : null}
      {row.target.to ? (
        <span className="text-text-primary break-all">
          <span className="sr-only">to </span>
          {row.target.to}
        </span>
      ) : null}
    </p>
  );
}

/**
 * One four-eyes request: what, who, why, and — when you are eligible — Approve / Decline with your own reason and a
 * fresh 2FA code; the requester can withdraw. `effect` always states what approving does (and does not do).
 */
export function ChangeRequestCard({
  row,
  scope,
  compact,
}: {
  row: ChangeRequestRow;
  scope: RequestScope;
  compact?: boolean;
}) {
  const [decision, setDecision] = React.useState<'approve' | 'decline' | null>(null);
  const [withdraw, setWithdraw] = React.useState(false);
  const decide = useDecideRequest(scope, row.id);
  const cancel = useWithdrawRequest(scope, row.id);
  return (
    <article
      aria-label={`${row.title} (${row.ref})`}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-surface-default p-4',
        row.status === 'pending' ? 'border-border-brand' : 'border-border-subtle',
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-h6 text-text-primary">{row.title}</h3>
          <p className="text-caption text-text-tertiary">
            <span className="font-mono text-mono-s">{row.ref}</span> · requested by {row.requestedBy}{' '}
            · {dt(row.createdAt)}
          </p>
        </div>
        <RequestStatusPill status={row.status} />
      </header>
      <FromTo row={row} />
      <p className="text-body-s text-text-secondary">
        <span className="text-text-tertiary">
          Reason{row.reasonCategory ? ` (${row.reasonCategory})` : ''}:{' '}
        </span>
        {row.reason}
      </p>
      {!compact || row.status !== 'pending' ? (
        <p
          className={cn(
            'rounded-md p-3 text-body-s',
            row.status === 'approved'
              ? row.rollout === 'waiting'
                ? 'bg-status-info-tint text-text-info'
                : 'bg-status-success-tint text-text-success'
              : 'bg-surface-raised text-text-secondary',
          )}
        >
          {row.effect}
          {row.rollout === 'waiting' ? ' Waiting for the configuration rollout.' : null}
          {row.rollout === 'applied' ? ' The running configuration already holds this value.' : null}
        </p>
      ) : null}
      {row.status === 'pending' ? (
        <p className="text-caption text-text-tertiary">
          Lapses {dt(row.expiresAt)} and then changes nothing.
        </p>
      ) : null}
      {row.decidedBy ? (
        <p className="text-body-s text-text-secondary">
          <span className="text-text-tertiary">
            {row.status === 'cancelled'
              ? 'Withdrawn by'
              : row.status === 'rejected'
                ? 'Declined by'
                : 'Approved by'}{' '}
            {row.decidedBy} · {dt(row.decidedAt)}:{' '}
          </span>
          {row.decisionReason}
        </p>
      ) : null}
      {row.status === 'pending' ? (
        <div className="flex flex-col gap-2">
          <RequesterNotice state={row.requesterState} note={row.requesterNote} />
          {row.canDecide ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="s"
                className="max-tablet:min-h-11"
                onClick={() => setDecision('approve')}
                disabled={requesterBlocksApproval(row.requesterState)}
                leadingIcon={<CircleCheck aria-hidden />}
              >
                Approve
              </Button>
              <Button
                size="s"
                className="max-tablet:min-h-11"
                variant="secondary"
                onClick={() => setDecision('decline')}
                leadingIcon={<X aria-hidden />}
              >
                Decline
              </Button>
            </div>
          ) : row.requestedByMe ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="s"
                className="max-tablet:min-h-11"
                variant="secondary"
                onClick={() => setWithdraw(true)}
                leadingIcon={<Undo2 aria-hidden />}
              >
                Withdraw my request
              </Button>
              <span className="text-caption text-text-tertiary">{requestNeeds(row)}</span>
            </div>
          ) : (
            <p className="flex items-start gap-2 text-caption text-text-tertiary">
              <Users aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {row.cannotDecideBecause ?? requestNeeds(row)}
            </p>
          )}
        </div>
      ) : null}

      <ReasonDialog
        open={decision !== null}
        onOpenChange={(o) => !o && setDecision(null)}
        title={`${decision === 'approve' ? 'Approve' : 'Decline'} ${row.ref}`}
        description={decision === 'approve' ? row.effect : 'The request closes and nothing is changed.'}
        summary={
          <div className="flex flex-col gap-2">
            <p className="text-body-s-strong text-text-primary">{row.title}</p>
            <FromTo row={row} />
          </div>
        }
        fourEyes="You are the second approver: your own reason and a fresh 2FA code are required, and you cannot approve a request you made."
        confirmLabel={decision === 'approve' ? 'Approve' : 'Decline request'}
        confirmVariant={decision === 'approve' ? 'primary' : 'danger'}
        onSubmit={(v: ReasonValues) =>
          decide.mutateAsync({
            decision: decision ?? 'decline',
            reason: v.reason,
            mfaCode: v.mfaCode ?? '',
          })
        }
      />
      <ReasonDialog
        open={withdraw}
        onOpenChange={setWithdraw}
        title={`Withdraw ${row.ref}`}
        description="Closes your own request. Nothing was changed, so nothing is undone."
        mfa={false}
        confirmLabel="Withdraw request"
        confirmVariant="secondary"
        onSubmit={(v) => cancel.mutateAsync({ reason: v.reason })}
      />
    </article>
  );
}

export function RequestList({
  rows,
  scope,
  empty,
  onlyOpen,
}: {
  rows: ChangeRequestRow[];
  scope: RequestScope;
  empty: string;
  onlyOpen?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const shown = onlyOpen ? rows.filter((r) => r.status === 'pending') : rows;
  if (shown.length === 0) return <p className="text-body-s text-text-tertiary">{empty}</p>;
  // Open requests are always listed; decided ones are capped so a long history does not bury the page.
  let decided = 0;
  const visible = expanded
    ? shown
    : shown.filter((r) => r.status === 'pending' || ++decided <= DECIDED_REQUESTS_SHOWN);
  const hidden = shown.length - visible.length;
  return (
    <div className="flex flex-col gap-3">
      {visible.map((r) => (
        <ChangeRequestCard key={r.id} row={r} scope={scope} />
      ))}
      {hidden > 0 ? (
        <div>
          <Button size="s" variant="ghost" className="max-tablet:min-h-11" onClick={() => setExpanded(true)}>
            Show {hidden} earlier {hidden === 1 ? 'request' : 'requests'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * CSV export dialog (regulator export, RG report): a written reason, an optional @handle checkbox that is NEVER pre-checked
 * and offered only when the role may see personal data, then the download with its SHA-256.
 */
export function ExportDialog({
  open,
  onOpenChange,
  title,
  description,
  canIncludePersonalData,
  includeLabel,
  onExport,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: React.ReactNode;
  canIncludePersonalData?: boolean;
  includeLabel?: string;
  onExport: (v: { reason: string; includePersonalData: boolean }) => Promise<RgExportResult>;
}) {
  const [include, setInclude] = React.useState(false);
  const [result, setResult] = React.useState<RgExportResult | null>(null);
  const exported = React.useRef(false);
  React.useEffect(() => {
    if (open) {
      setInclude(false);
      setResult(null);
      exported.current = false;
    }
  }, [open]);
  if (result) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="m">
          <DialogHeader>
            <DialogTitle>Export ready</DialogTitle>
            <DialogDescription>
              {result.rows.toLocaleString('en-US')} rows · {result.bytes.toLocaleString('en-US')} bytes ·
              recorded in the audit log (entry #{result.auditSeq}).
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <p className="text-body-s text-text-secondary">
              {result.includePersonalData
                ? '@handles are included. Handle the file under your data-protection policy.'
                : 'No names, emails or birth dates — and no @handles — are in this file.'}
            </p>
            <p className="font-mono text-mono-s break-all text-text-tertiary">SHA-256 {result.sha256}</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button leadingIcon={<Download aria-hidden />} onClick={() => downloadCsv(result)}>
              Download {result.fileName}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        // the form closes itself after a successful submit; the result view takes its place instead
        if (!o && exported.current) {
          exported.current = false;
          return;
        }
        onOpenChange(o);
      }}
      title={title}
      description={description}
      mfa={false}
      confirmLabel="Generate export"
      reasonPlaceholder="Who asked for this export and why (stored in the audit log)."
      onSubmit={async (v) => {
        const out = await onExport({ reason: v.reason, includePersonalData: include });
        exported.current = true;
        setResult(out);
      }}
    >
      {canIncludePersonalData ? (
        <CheckboxField
          checked={include}
          onCheckedChange={(c) => setInclude(c === true)}
          label={includeLabel ?? 'Include @handles'}
          description="Off by default. Needs the users.pii.read permission; never includes names, emails or birth dates."
        />
      ) : null}
    </ReasonDialog>
  );
}
