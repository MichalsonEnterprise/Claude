'use client';

/**
 * Four-eyes change requests of the Blockchain section: address-change proposals (B3) and retry requests for ONE stuck
 * withdrawal (B7). Nothing here acts alone: a request needs a second admin of a different role with their own reason
 * and a fresh 2FA code; approving an address change only RECORDS the decision (the configuration is rolled out through
 * the normal path), approving a retry runs the existing broadcaster once for that withdrawal.
 */
import {
  CHAIN_CHANGE_REASON_CATEGORIES,
  type ChainAddressEntry,
  type ChainChangeRow,
} from '@gp/shared/schemas-lite';
import { ArrowRight, CircleCheck, Clock, Undo2, Users, X } from 'lucide-react';
import * as React from 'react';

import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Pill, RequesterNotice, dt, requesterBlocksApproval } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useDecideChange,
  useProposeAddressChange,
  useRequestBroadcastRetry,
  useWithdrawChange,
} from '@/lib/api/admin-chain';
import { PreflightError } from '@/components/admin-b/reason-logic';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { newIdempotencyKey } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { CHANGE_STATUS_LABEL, CHANGE_STATUS_TONE, rolloutLabel, shortHex } from './format';

/**
 * Module-level on purpose: ReasonDialog resets its form whenever the `categories` prop changes identity, so an inline array
 * here wiped the reason and the 2FA code on every re-render of the parent (the clock tick, a refetch, the request state).
 */
const RETRY_REASON_CATEGORIES = [
  'Hot wallet topped up',
  'RPC recovered',
  'Investigated — safe to resend',
  'Other',
];

const FOUR_EYES =
  'A different admin holding a different role (Super Admin, Finance or Compliance) must approve this with their own reason and a fresh 2FA code. Nothing changes until then, and the request lapses after 24 hours.';


/**
 * What approving a retry really does (fx19, verify5 power#8): the existing broadcaster runs ONCE, right then, INSIDE the approving
 * admin's own request — the API process signs and sends the transfer at that moment; nothing is queued for a later job. The amount and
 * destination are read from the stored withdrawal, so nothing can be edited. Said wherever a retry is asked for or approved.
 */
export const RETRY_INLINE_NOTE =
  'Approving runs the existing broadcaster once, right away, inside the approving admin’s own request: the platform signs and sends this transfer at that moment — nothing is queued for later. The same amount to the same destination are read from the stored withdrawal; neither can be changed and no other transfer can be created.';

export function ChangeStatusPill({ row }: { row: Pick<ChainChangeRow, 'status'> }) {
  return (
    <Pill
      tone={CHANGE_STATUS_TONE[row.status]}
      icon={row.status === 'approved' ? CircleCheck : row.status === 'pending' ? Clock : undefined}
    >
      {CHANGE_STATUS_LABEL[row.status]}
    </Pill>
  );
}

function FromTo({ row }: { row: ChainChangeRow }) {
  if (row.kind !== 'address_change') return null;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border-subtle bg-bg-secondary p-3 text-mono-s">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-caption text-text-tertiary">From</span>
        <span className="font-mono break-all text-text-secondary">
          {row.target.from ?? 'not configured'}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <ArrowRight aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
        <span className="text-caption text-text-tertiary">To</span>
        <span className="font-mono break-all text-text-primary">{row.target.to}</span>
      </span>
      <span className="text-caption text-text-tertiary">
        Configuration slot <span className="font-mono">{row.target.configKey}</span>
      </span>
    </div>
  );
}

/** Compact list (B1): title, status, who and when — no actions. */
export function ChangeRequestSummary({ rows, empty }: { rows: ChainChangeRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-body-s text-text-tertiary">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border-subtle">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body-s-strong text-text-primary">
              <span className="font-mono text-mono-s text-text-brand">{r.ref}</span> · {r.title}
            </span>
            <ChangeStatusPill row={r} />
          </span>
          <span className="text-caption text-text-tertiary">
            {r.requestedBy} · {dt(r.createdAt)}
            {r.target.to ? ` · → ${shortHex(r.target.to)}` : ''}
          </span>
          {rolloutLabel(r) ? (
            <span className="text-caption text-text-secondary">{rolloutLabel(r)}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Full card with the decision actions (B3 / B7). */
export function ChangeRequestCard({ row }: { row: ChainChangeRow }) {
  const [decision, setDecision] = React.useState<'approve' | 'decline' | null>(null);
  const [withdraw, setWithdraw] = React.useState(false);
  const decide = useDecideChange(row.id);
  const cancel = useWithdrawChange(row.id);
  const isRetry = row.kind === 'broadcast_retry';
  const roll = rolloutLabel(row);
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
            <span className="font-mono text-mono-s">{row.ref}</span> · requested by{' '}
            {row.requestedBy} · {dt(row.createdAt)}
          </p>
        </div>
        <ChangeStatusPill row={row} />
      </header>
      <FromTo row={row} />
      <p className="text-body-s text-text-secondary">
        <span className="text-text-tertiary">
          Reason{row.reasonCategory ? ` (${row.reasonCategory})` : ''}:{' '}
        </span>
        {row.reason}
      </p>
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
      {roll ? (
        <p
          className={cn(
            'rounded-md p-3 text-body-s',
            row.rollout === 'applied'
              ? 'bg-status-success-tint text-text-success'
              : 'bg-status-info-tint text-text-info',
          )}
        >
          {roll}
        </p>
      ) : null}
      {row.execution ? (
        <p className="rounded-md bg-surface-raised p-3 text-body-s text-text-secondary">
          <strong className="text-text-primary">
            Broadcaster · {row.execution.outcome.replace(/_/g, ' ')}
          </strong>
          {' — '}
          {row.execution.detail}{' '}
          <span className="text-text-tertiary">({dt(row.execution.at)})</span>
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
                {isRetry ? 'Approve — run broadcaster once' : 'Approve — record decision'}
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
              <span className="text-caption text-text-tertiary">{row.cannotDecideBecause}</span>
            </div>
          ) : (
            <p className="flex items-start gap-2 text-caption text-text-tertiary">
              <Users aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {row.cannotDecideBecause}
            </p>
          )}
        </div>
      ) : null}

      <ReasonDialog
        open={decision !== null}
        onOpenChange={(o) => !o && setDecision(null)}
        title={`${decision === 'approve' ? 'Approve' : 'Decline'} ${row.ref}`}
        description={
          decision === 'approve'
            ? isRetry
              ? RETRY_INLINE_NOTE
              : 'Records your approval in the audit log. The address is NOT changed from here — it changes when the configuration is rolled out through the normal path.'
            : 'The request closes and nothing is changed.'
        }
        summary={
          <div className="flex flex-col gap-2">
            <p className="text-body-s-strong text-text-primary">{row.title}</p>
            <FromTo row={row} />
          </div>
        }
        categories={undefined}
        fourEyes="You are the second approver: your own reason and a fresh 2FA code are required, and you cannot approve a request you made."
        confirmLabel={
          decision === 'approve'
            ? isRetry
              ? 'Approve and run once'
              : 'Approve'
            : 'Decline request'
        }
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

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** A rule found before anything is sent: shown on the form, the typed authenticator code is kept (verify3 truth#10). */
const validation = (_path: string, message: string) => new PreflightError(message, 'form');

/** Why the proposal cannot be sent yet — known from the address field alone, so the confirm button waits. */
export function addressBlockedBecause(entryChosen: boolean, address: string): string | null {
  const trimmed = address.trim();
  if (!entryChosen) return 'Choose which address to change.';
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed))
    return 'That looks like a private key. Never enter keys here — enter the new public address (0x + 40 hex characters).';
  if (!ADDRESS_RE.test(trimmed)) return 'Enter a valid EVM address (0x + 40 hex characters) to continue.';
  return null;
}

/** Propose a change to ONE configured public address (never a key). */
export function ProposeAddressDialog({
  open,
  onOpenChange,
  entries,
  initialKey,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  entries: ChainAddressEntry[];
  initialKey?: string;
}) {
  const [key, setKey] = React.useState(initialKey ?? entries[0]?.key ?? '');
  const [address, setAddress] = React.useState('');
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  const propose = useProposeAddressChange();
  // Re-initialised when the dialog OPENS; a refresh of the address list (`entries` is a new array) must not clear the typed address.
  useResetOnOpen(open, () => {
    setKey(initialKey ?? entries[0]?.key ?? '');
    setAddress('');
    setIdem(newIdempotencyKey());
  });
  const entry = entries.find((e) => e.key === key);
  const trimmed = address.trim();
  const looksLikeKey = /^(0x)?[0-9a-fA-F]{64}$/.test(trimmed);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Propose an address change"
      description="Creates a request for a second admin. The console never changes an address by itself and never accepts a private key — only the new PUBLIC address."
      categories={CHAIN_CHANGE_REASON_CATEGORIES}
      blockedBecause={addressBlockedBecause(Boolean(entry), address)}
      fourEyes={FOUR_EYES}
      confirmLabel="Send for approval"
      summary={
        entry ? (
          <div className="flex flex-col gap-1 text-body-s">
            <span className="text-text-primary">{entry.label}</span>
            <span className="font-mono text-mono-s break-all text-text-secondary">
              Current: {entry.address ?? 'not configured'}
            </span>
            <span className="text-caption text-text-tertiary">
              Slot: <span className="font-mono">{entry.configKey}</span>
            </span>
          </div>
        ) : null
      }
      onSubmit={async (v: ReasonValues) => {
        if (!entry)
          throw validation('/admin/blockchain/address-changes', 'Choose which address to change.');
        if (looksLikeKey)
          throw validation(
            '/admin/blockchain/address-changes',
            'That looks like a private key. Never enter keys here — enter the new public address (0x + 40 hex characters).',
          );
        if (!ADDRESS_RE.test(trimmed))
          throw validation(
            '/admin/blockchain/address-changes',
            'Enter a valid EVM address (0x + 40 hex characters).',
          );
        await propose.mutateAsync({
          entryKey: entry.key,
          newAddress: trimmed,
          reason: v.reason,
          reasonCategory: v.reasonCategory,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
      }}
    >
      <Field label="Address to change">
        <Select value={key} onValueChange={setKey}>
          <SelectTrigger aria-label="Address to change">
            <SelectValue placeholder="Choose an address" />
          </SelectTrigger>
          <SelectContent>
            {entries.map((e) => (
              <SelectItem key={e.key} value={e.key}>
                {e.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label="New public address"
        helper="0x followed by 40 hex characters. Checksum is validated by the server."
      >
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          className="font-mono"
        />
      </Field>
    </ReasonDialog>
  );
}

/** Ask for ONE stuck withdrawal to go through the existing broadcaster again. */
export function RetryRequestDialog({
  open,
  onOpenChange,
  withdrawalId,
  reference,
  amount,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  withdrawalId: string;
  reference: string;
  amount: string | null;
}) {
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  React.useEffect(() => {
    if (open) setIdem(newIdempotencyKey());
  }, [open]);
  const request = useRequestBroadcastRetry(withdrawalId);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Request a retry of ${reference}`}
      description={`Asks for the existing withdrawal broadcaster to run once more for this withdrawal. ${RETRY_INLINE_NOTE}`}
      categories={RETRY_REASON_CATEGORIES}
      fourEyes={FOUR_EYES}
      confirmLabel="Send for approval"
      summary={
        <p className="text-body-s text-text-primary">
          {reference}
          {amount ? ` · ${amount} test USDT` : ''}
        </p>
      }
      onSubmit={async (v: ReasonValues) => {
        await request.mutateAsync({
          reason: v.reason,
          reasonCategory: v.reasonCategory,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
      }}
    />
  );
}
