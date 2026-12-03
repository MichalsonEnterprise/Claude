'use client';

import {
  ArrowUpRight,
  BookOpen,
  CircleCheck,
  CircleX,
  Clock,
  IdCard,
  Info,
  MessageCircle,
  Receipt,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Demo, IconTile, NoteBox } from '@/components/account/primitives';
import { useStepUp } from '@/components/auth/step-up';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxField } from '@/components/ui/checkbox';
import { CHECKBOX_FIELD_TOUCH } from '@/components/states/touch';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, InputControl, InputGroup } from '@/components/ui/input';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toast } from '@/components/ui/sonner';
import { sanitizeAmount, maxAmountFill } from '@/components/domain/amount-input';
import { failedQueries } from '@/lib/api/errors';
import {
  useCancelPayout,
  useReferralPayouts,
  useRequestPayout,
  type PayoutsView,
} from '@/lib/api/referrals';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import {
  PAYOUT_EXECUTION_DISABLED,
  PAYOUT_CANCEL_NOTE,
  PAYOUT_EXECUTION_DISABLED_DETAIL,
  REFERRAL_PROGRAM,
  checkPayoutAmount,
  type PayoutRequirement,
  type PayoutRow,
} from '@gp/shared/referrals';
import { money } from '@gp/shared/money';

import {
  BlockedBanner,
  ComplianceStrip,
  Credits,
  PageSkeleton,
  REFERRAL_ROUTES,
  ReferralsPage,
} from './parts';
import {
  PAYOUT_BADGE,
  PAYOUT_KYC,
  fmt,
  fmtDateTime,
  isPositive,
  payoutErrorText,
} from './format';

/** USR-R5 — payout history and the payout REQUEST. Nothing is ever paid out in this build. */
export function ReferralPayoutsPage() {
  const q = useReferralPayouts();
  const failure = failedQueries(q);
  const d = q.data;
  const [open, setOpen] = React.useState(false);
  const autoOpened = React.useRef(false);
  // /account/referrals/payouts?request=1 (from "Request payout" on the overview) opens the request form once.
  React.useEffect(() => {
    if (!d || autoOpened.current) return;
    autoOpened.current = true;
    if (new URLSearchParams(window.location.search).get('request') === '1' && canRequestNow(d))
      setOpen(true);
  }, [d]);
  return (
    <ReferralsPage
      section="payouts"
      title="Payouts"
      description="Ask to move settled commission out of your affiliate balance. A request reserves its amount and waits for a review by two admins in the DEMO console; an approval only marks it approved. Nothing is paid and DEMO credits have no cash value."
      actions={
        <Button className="max-tablet:min-h-11" asChild variant="ghost" leadingIcon={<BookOpen aria-hidden />}>
          <Link href={REFERRAL_ROUTES.terms}>Payout rules</Link>
        </Button>
      }
      banner={<BlockedBanner eligibility={d?.eligibility} />}
      failure={{
        failed: failure.failed && !d,
        error: failure.error,
        retry: failure.retry,
        retrying: failure.retrying,
        what: 'your payouts',
      }}
    >
      {!d ? <PageSkeleton kpis={0} /> : <PayoutsBody d={d} onRequest={() => setOpen(true)} />}
      {d && <RequestPayoutDialog d={d} open={open} onOpenChange={setOpen} />}
    </ReferralsPage>
  );
}

/** The request button is available when every requirement is met (the server re-checks each one). */
export const canRequestNow = (d: Pick<PayoutsView, 'requirements'>): boolean =>
  d.requirements.every((r) => r.met);

function RequirementCard({ r }: { r: PayoutRequirement }) {
  return (
    <li
      className={`flex items-start gap-2.5 rounded-md border p-3.5 text-body-s ${
        r.met
          ? 'border-border-subtle bg-surface-raised'
          : 'border-border-danger bg-status-danger-tint'
      }`}
      data-testid={`req-${r.key}`}
      data-met={r.met}
    >
      {r.met ? (
        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
      ) : (
        <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />
      )}
      <span className="min-w-0">
        <span className="sr-only">{r.met ? 'Met: ' : 'Not met: '}</span>
        <span className="block text-text-primary">{r.label}</span>
        <span className="block text-caption text-text-secondary">{r.detail}</span>
      </span>
    </li>
  );
}

function PayoutsBody({ d, onRequest }: { d: PayoutsView; onRequest: () => void }) {
  const can = canRequestNow(d);
  const kycUnmet = d.requirements.find((r) => r.key === 'kyc' && !r.met);
  const minUnmet = d.requirements.find((r) => r.key === 'minimum' && !r.met);
  const cancel = useCancelPayout();
  const lockedTitle =
    kycUnmet && minUnmet
      ? `Payouts unlock at ${PAYOUT_KYC} and ${REFERRAL_PROGRAM.minimumPayout} DEMO credits`
      : kycUnmet
        ? `Payouts unlock at ${PAYOUT_KYC}`
        : minUnmet
          ? `Payouts unlock at ${REFERRAL_PROGRAM.minimumPayout} DEMO credits`
          : null;
  return (
    <div className="flex flex-col gap-4 tablet:gap-5">
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
        <Card className="min-w-0 gap-5" padding="l" data-testid="payout-summary">
          <div className="flex flex-col gap-4 tablet:flex-row tablet:items-end tablet:justify-between">
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="flex items-center gap-2 text-overline uppercase text-text-tertiary">
                Available for payout <Demo size="s" />
              </p>
              <p
                className="flex items-baseline gap-2 text-number-xl tabular-nums text-balance-available"
                data-testid="payout-available"
              >
                {fmt(d.summary.available)}
                <span className="text-body-m text-text-tertiary">DEMO credits</span>
              </p>
              <p className="text-body-s text-text-secondary">
                {isPositive(d.summary.pending)
                  ? `Pending ${fmt(d.summary.pending)} joins after round #${d.summary.pendingRounds[0]?.number ?? ''} settles.`
                  : 'Nothing pending: every round with commission has settled.'}
                {isPositive(d.summary.inReview)
                  ? ` ${fmt(d.summary.inReview)} is in an open request.`
                  : ''}
              </p>
            </div>
            <Button
              size="l"
              leadingIcon={<ArrowUpRight aria-hidden />}
              disabled={!can}
              onClick={onRequest}
              data-testid="request-payout"
              className="max-tablet:w-full"
            >
              Request payout
            </Button>
          </div>

          {lockedTitle && (
            <Alert
              type="warning"
              title={lockedTitle}
              data-testid="payout-locked"
              actions={
                kycUnmet ? (
                  <Button className="max-tablet:min-h-11" asChild size="s" leadingIcon={<IdCard aria-hidden />}>
                    <Link href="/account/kyc">Verify identity</Link>
                  </Button>
                ) : undefined
              }
            >
              Your commission keeps accruing and never expires. Nothing is lost while a requirement
              is open.
            </Alert>
          )}

          <ul className="grid gap-3 tablet:grid-cols-3" aria-label="Payout requirements">
            {d.requirements.map((r) => (
              <RequirementCard key={r.key} r={r} />
            ))}
          </ul>

          <NoteBox tone="info" icon={Info} className="py-3" title={PAYOUT_EXECUTION_DISABLED}>
            <span data-testid="execution-disabled">
              {PAYOUT_EXECUTION_DISABLED_DETAIL}
            </span>
          </NoteBox>
        </Card>

        <Card className="gap-3" data-testid="payout-rules">
          <h2 className="text-h5 text-text-primary">Payout rules</h2>
          <ul className="flex flex-col gap-3">
            {[
              `Minimum ${d.rules.minimum} DEMO credits per request; maximum = your available commission.`,
              'One open request at a time.',
              `${PAYOUT_KYC} and 2FA are required, and you confirm the affiliate terms.`,
              `Payout fee ${d.rules.fee}. A request never moves cash: execution is disabled in this DEMO build.`,
              'Two admins review every request in the DEMO admin console and can approve or reject it. An approval only marks it approved: nothing is paid. A rejection releases the amount and shows you its reason category.',
              PAYOUT_CANCEL_NOTE,
            ].map((t) => (
              <li key={t} className="flex gap-2 text-caption text-text-secondary">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                {t}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card padding="none" className="overflow-hidden" data-testid="payout-history">
        <div className="flex items-center gap-2 p-4 pb-3 tablet:p-5 tablet:pb-4">
          <h2 className="text-h5 text-text-primary">Payout history</h2>
          <Demo size="s" />
        </div>
        {d.items.length === 0 ? (
          <EmptyState
            icon={<Receipt aria-hidden />}
            title="No payout requests yet"
            description={`Your first request appears here once you reach ${REFERRAL_PROGRAM.minimumPayout} DEMO credits and verify to ${PAYOUT_KYC}.`}
          />
        ) : (
          <>
            <div className="overflow-x-auto max-tablet:hidden">
              <table className="w-full border-collapse text-body-s">
                <thead className="bg-bg-secondary/60">
                  <tr className="text-overline uppercase text-text-tertiary">
                    <th className="h-10 px-4 text-left font-medium">Payout ID</th>
                    <th className="h-10 px-4 text-left font-medium">Requested</th>
                    <th className="h-10 px-4 text-right font-medium">Amount</th>
                    <th className="h-10 px-4 text-left font-medium">Status</th>
                    <th className="h-10 px-4 text-left font-medium">Detail</th>
                    <th className="h-10 px-4" />
                  </tr>
                </thead>
                <tbody>
                  {d.items.map((r) => (
                    <PayoutTableRow
                      key={r.id}
                      r={r}
                      cancelling={cancel.isPending && cancel.variables === r.id}
                      onCancel={() => cancelRequest(cancel, r)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col tablet:hidden" data-testid="payout-cards">
              {d.items.map((r) => (
                <PayoutCard
                  key={r.id}
                  r={r}
                  cancelling={cancel.isPending && cancel.variables === r.id}
                  onCancel={() => cancelRequest(cancel, r)}
                />
              ))}
            </ul>
            <p className="flex flex-wrap items-center gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3 text-body-s">
              <span className="text-body-s-strong text-text-primary">
                Paid out in total · {fmt(d.summary.paidOut)} DEMO credits
              </span>
              <Demo size="xs" />
              <span className="text-caption text-text-tertiary">
                Payout execution is disabled in this DEMO build.
              </span>
            </p>
          </>
        )}
      </Card>

      <p className="flex flex-wrap items-center gap-3 text-caption text-text-secondary">
        <MessageCircle aria-hidden className="size-4 text-icon-muted" />
        The payout ID is the record of a request. In this DEMO build nobody answers support
        messages, so there is no one to ask about a payout.
      </p>
      <ComplianceStrip>
        Payout IDs and amounts are DEMO. Affiliate payouts are subject to the affiliate terms and
        our AML / KYC policy; nothing is executed in this build.
      </ComplianceStrip>
    </div>
  );
}

function cancelRequest(cancel: ReturnType<typeof useCancelPayout>, r: PayoutRow) {
  cancel.mutate(r.id, {
    onSuccess: () =>
      toast({
        type: 'success',
        title: `Request ${r.reference} cancelled`,
        description: 'The amount is available again.',
      }),
    onError: (err) =>
      toast({
        type: 'error',
        title: 'Could not cancel the request',
        description: payoutErrorText(err),
      }),
  });
}

function StatusCell({ r }: { r: PayoutRow }) {
  const b = PAYOUT_BADGE[r.status];
  return <StatusBadge status={b.status} label={b.label} />;
}

function Detail({ r }: { r: PayoutRow }) {
  if (r.status === 'rejected')
    return (
      <span className="text-text-danger">
        {r.reason ?? 'Rejected.'}
        <span className="text-text-secondary"> The reserved amount was released.</span>
      </span>
    );
  if (r.status === 'cancelled')
    return (
      <span className="text-text-secondary">Cancelled by you · {fmtDateTime(r.decidedAt)}</span>
    );
  if (r.status === 'requested')
    return (
      <span className="text-text-secondary">
        Requested — waiting for a review by two admins. Nothing is paid in this DEMO build. Cancel to
        release the amount.
      </span>
    );
  if (r.status === 'approved')
    return (
      <span className="text-text-secondary">
        Approved after a two-admin review. It is only marked approved: execution is disabled in this DEMO
        build, so nothing was paid. The amount stays reserved.
      </span>
    );
  return <span className="text-text-secondary">{fmtDateTime(r.decidedAt)}</span>;
}

function PayoutTableRow({
  r,
  onCancel,
  cancelling,
}: {
  r: PayoutRow;
  onCancel: () => void;
  cancelling: boolean;
}) {
  return (
    <tr className="border-t border-border-subtle" data-testid="payout-row" data-status={r.status}>
      <td className="h-14 px-4">
        <span className="inline-flex items-center gap-2 font-mono text-mono-s text-text-primary">
          {r.reference} <Demo show={r.isDemo} size="xs" />
        </span>
      </td>
      <td className="px-4 text-text-secondary">{fmtDateTime(r.requestedAt)}</td>
      <td className="px-4 text-right tabular-nums">{fmt(r.amount)}</td>
      <td className="px-4">
        <StatusCell r={r} />
      </td>
      <td className="max-w-[360px] px-4 py-2 text-body-s">
        <Detail r={r} />
      </td>
      <td className="px-4 text-right">
        {r.status === 'requested' && (
          <Button className="max-tablet:min-h-11" variant="ghost" size="s" onClick={onCancel} loading={cancelling}>
            Cancel request
          </Button>
        )}
      </td>
    </tr>
  );
}

function PayoutCard({
  r,
  onCancel,
  cancelling,
}: {
  r: PayoutRow;
  onCancel: () => void;
  cancelling: boolean;
}) {
  return (
    <li
      className="flex flex-col gap-2 border-t border-border-subtle p-4"
      data-testid="payout-card"
      data-status={r.status}
    >
      <div className="flex items-center gap-2">
        <span className="font-mono text-mono-s text-text-primary">{r.reference}</span>
        <Demo show={r.isDemo} size="xs" />
        <span className="ml-auto">
          <StatusCell r={r} />
        </span>
      </div>
      <p className="text-number-m tabular-nums text-text-primary">
        <Credits value={r.amount} />
      </p>
      <p className="text-caption text-text-tertiary">Requested {fmtDateTime(r.requestedAt)}</p>
      <p className="text-caption">
        <Detail r={r} />
      </p>
      {r.status === 'requested' && (
        <Button
          variant="secondary"
          size="m"
          onClick={onCancel}
          loading={cancelling}
          className="self-start max-tablet:min-h-11"
        >
          Cancel request
        </Button>
      )}
    </li>
  );
}

// ── request dialog (modal ≥ 768 px, bottom sheet on phones) ─────────────────────────────────────

function RequestPayoutDialog({
  d,
  open,
  onOpenChange,
}: {
  d: PayoutsView;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const desktop = useMediaQuery(MQ.tablet, true);
  const [result, setResult] = React.useState<PayoutRow | null>(null);
  React.useEffect(() => {
    if (!open) setResult(null);
  }, [open]);
  const body = (
    <RequestForm
      d={d}
      result={result}
      onDone={setResult}
      onClose={() => onOpenChange(false)}
      desktop={desktop}
    />
  );
  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="m" data-testid="payout-dialog">
          {body}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[92dvh]" data-testid="payout-dialog">
        {body}
      </SheetContent>
    </Sheet>
  );
}

function RequestForm({
  d,
  result,
  onDone,
  onClose,
  desktop,
}: {
  d: PayoutsView;
  result: PayoutRow | null;
  onDone: (r: PayoutRow) => void;
  onClose: () => void;
  desktop: boolean;
}) {
  const Header = desktop ? DialogHeader : SheetHeader;
  const Title = desktop ? DialogTitle : SheetTitle;
  const Description = desktop ? DialogDescription : SheetDescription;
  const Body = desktop ? DialogBody : SheetBody;
  const Footer = desktop ? DialogFooter : SheetFooter;
  const { requestStepUp } = useStepUp();
  const mutation = useRequestPayout();
  const [amount, setAmount] = React.useState(() =>
    money(d.maxRequest).gte(REFERRAL_PROGRAM.minimumPayout) ? d.maxRequest : '',
  );
  const [confirmed, setConfirmed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const check = checkPayoutAmount(amount, d.summary.available);
  const amountError =
    amount === '' || check.error === null
      ? null
      : check.error === 'below_minimum'
        ? `The minimum is ${REFERRAL_PROGRAM.minimumPayout} DEMO credits.`
        : check.error === 'above_available'
          ? `You can request up to ${d.maxRequest}.`
          : 'Enter an amount like 48.60.';
  const valid = check.error === null && check.amount !== null && d.requirements.every((r) => r.met);
  const after = check.amount
    ? money(d.summary.available).minus(check.amount).toFixed(2)
    : fmt(d.summary.available);

  if (result) {
    return (
      <>
        <Header>
          <Title>Request {result.reference} filed</Title>
          <Description>It reserves the amount and waits for a two-admin review. Nothing is paid out in this DEMO build.</Description>
        </Header>
        <Body className="flex flex-col gap-3" data-testid="payout-success">
          <NoteBox tone="success" title={`${fmt(result.amount)} DEMO credits reserved`}>
            The amount stays out of your available commission while the request is open. Two admins review
            it in the DEMO admin console and can approve or reject it; an approval only marks it approved and
            nothing is paid. You can cancel it from the payout history while it is still Requested.
          </NoteBox>
          <p className="text-caption text-text-tertiary">
            {PAYOUT_EXECUTION_DISABLED} DEMO credits have no cash value.
          </p>
        </Body>
        <Footer>
          <Button size="l" onClick={onClose}>
            Done
          </Button>
        </Footer>
      </>
    );
  }

  const submit = async () => {
    if (!valid || !confirmed || !check.amount) return;
    setError(null);
    const step = await requestStepUp({
      purpose: 'referral_payout',
      title: 'Confirm your payout request',
      description: `Enter the code from your authenticator to request ${check.amount} DEMO credits. Nothing is paid out in this DEMO build.`,
      confirmLabel: 'Confirm request',
    });
    if (!step) return;
    mutation.mutate(
      { amount: check.amount, termsVersion: d.termsVersion, stepUpToken: step.stepUpToken },
      {
        onSuccess: (res) => {
          onDone(res.payout);
          toast({
            type: 'success',
            title: `Request ${res.payout.reference} filed`,
            description: 'It waits for a two-admin review — nothing is paid out in this DEMO build.',
          });
        },
        onError: (err) => setError(payoutErrorText(err)),
      },
    );
  };

  return (
    <>
      <Header>
        <Title>Request affiliate payout</Title>
        <Description>
          Asks to move settled commission out of your affiliate balance. It is a request: two admins review it and nothing is paid.
        </Description>
      </Header>
      <Body className="flex flex-col gap-4">
        <Field
          label="Payout amount"
          labelAside={
            <span className="flex items-center gap-1.5 text-caption">
              Available for payout {fmt(d.summary.available)} <Demo size="xs" />
            </span>
          }
          helper={`Min ${REFERRAL_PROGRAM.minimumPayout} · Max ${d.maxRequest} per request`}
          error={amountError ?? undefined}
        >
          <InputGroup size="l">
            <InputControl
              className="text-number-m"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(sanitizeAmount(e.target.value, 2))}
              data-testid="payout-amount"
            />
            <span className="px-2 text-label-m text-text-secondary">DEMO</span>
            <button
              type="button"
              onClick={() => setAmount(maxAmountFill(d.summary.available, undefined, 2))}
              className="mr-1 inline-flex min-h-11 items-center rounded-sm bg-brand-tint px-2.5 text-label-s text-text-brand hover:bg-brand-tint-strong tablet:min-h-8"
            >
              MAX
            </button>
          </InputGroup>
        </Field>

        <div className="flex items-center gap-3 rounded-md bg-surface-raised p-3.5">
          <IconTile icon={Wallet} tone="brand" size={36} />
          <div className="min-w-0 flex-1">
            <p className="text-body-s-strong text-text-primary">Your affiliate balance</p>
            <p className="text-caption text-text-secondary">
              The only place a request can come from. It is never sent to a wallet.
            </p>
          </div>
        </div>

        <ul
          className="flex flex-col gap-2 rounded-md bg-status-success-tint/40 p-3.5"
          aria-label="Requirements"
        >
          {d.requirements.map((r) => (
            <li key={r.key} className="flex gap-2 text-caption text-text-primary">
              {r.met ? (
                <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
              ) : (
                <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />
              )}
              <span>
                <span className="sr-only">{r.met ? 'Met: ' : 'Not met: '}</span>
                {r.label} — {r.detail}
              </span>
            </li>
          ))}
        </ul>

        <dl className="flex flex-col gap-2 text-body-s">
          {[
            ['Payout amount', check.amount ? `${check.amount} DEMO` : '—'],
            ['Payout fee', `${d.rules.fee} DEMO`],
            ['Available after request', `${after} DEMO`],
          ].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <dt className="text-text-secondary">{k}</dt>
              <dd className="tabular-nums text-text-primary">{v}</dd>
            </div>
          ))}
        </dl>

        <CheckboxField
          className={CHECKBOX_FIELD_TOUCH}
          checked={confirmed}
          onCheckedChange={(v) => setConfirmed(v === true)}
          label="I confirm my referrals follow the affiliate terms — no self-referrals, duplicate accounts or sign-ups from restricted countries."
          data-testid="payout-confirm"
        />
        <p className="flex gap-2 text-caption text-text-tertiary">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
          Next you’ll enter your authenticator code. {PAYOUT_EXECUTION_DISABLED}
        </p>
        {error && (
          <Alert type="warning" title="The request was not filed" data-testid="payout-error">
            {error}
          </Alert>
        )}
      </Body>
      {/* In the bottom sheet the footer is a COLUMN: `flex-1` on its buttons collapsed them to one text line (20 px) — they keep their own height (48 px) and the primary action leads. */}
      <Footer className="max-tablet:flex-col-reverse">
        <p className="mr-auto hidden text-caption text-text-tertiary tablet:block">
          {confirmed ? '' : 'Tick the confirmation to continue'}
        </p>
        <Button variant="secondary" size="l" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="l"
          disabled={!valid || !confirmed}
          loading={mutation.isPending}
          onClick={submit}
          data-testid="payout-continue"
          leadingIcon={mutation.isPending ? undefined : <Clock aria-hidden />}
        >
          Continue to 2FA
        </Button>
      </Footer>
    </>
  );
}
