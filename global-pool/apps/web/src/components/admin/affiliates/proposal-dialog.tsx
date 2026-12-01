'use client';

/**
 * Propose a payout decision (ADM-A4). Unlike the generic ReasonDialog this one owns the player-visible reason category
 * (verify wave 3, power#8 / truth#2): a REJECTION asks for one of the neutral categories INSIDE the dialog, with no default,
 * the confirm button stays disabled until one is chosen, and the chosen text is echoed in the summary line exactly as the
 * player will read it. An approval has no player-visible reason, so it shows no category at all. The written reason is for
 * admins only (the audit log and the four-eyes inbox) and is never shown to the player.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { PAYOUT_REJECT_CATEGORIES, adminReasonSchema, totpCodeSchema, type PayoutRejectCategory } from '@gp/shared/schemas';
import { Eye, ScrollText, Users } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { z } from 'zod';

import {
  adminWriteErrorToast,
  createSubmitGuard,
  shouldResetOnOpen,
  submitFailureSurface,
} from '@/components/admin-b/reason-logic';
import { serverErrorMessage, serverErrorTarget } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/sonner';
import { ApiRequestError } from '@/lib/api/client';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';

export interface ProposalValues {
  reasonCategory: PayoutRejectCategory | '';
  reason: string;
  mfaCode: string;
}

const schemaFor = (decision: 'approve' | 'reject') =>
  z.object({
    reasonCategory:
      decision === 'reject'
        ? z.enum(PAYOUT_REJECT_CATEGORIES, { error: 'Choose why the player is told' })
        : z.literal('').or(z.undefined()),
    reason: adminReasonSchema,
    mfaCode: totpCodeSchema,
  });

/** The line that says, in the player's own words, what the player will be told. */
export function PlayerReasonLine({ category }: { category: string | null }) {
  return (
    <p className="flex items-start gap-2 text-body-s text-text-secondary" data-testid="player-reason-line">
      <Eye aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
      <span>
        The player is told:{' '}
        {category ? (
          <strong className="text-text-primary">“{category}”</strong>
        ) : (
          <span className="text-text-tertiary">nothing yet — choose a reason below</span>
        )}
        . Your written reason below is for admins only.
      </span>
    </p>
  );
}

export function ProposalDialog({
  open,
  onOpenChange,
  decision,
  title,
  summary,
  fourEyes,
  onSubmit,
  inline = false,
}: {
  /** Render the form and its buttons in place, without a dialog (tests and previews; the page never sets it). */
  inline?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decision: 'approve' | 'reject';
  title: string;
  summary: React.ReactNode;
  fourEyes: React.ReactNode;
  onSubmit: (values: { reason: string; mfaCode: string; reasonCategory?: PayoutRejectCategory }) => Promise<unknown>;
}) {
  const isTablet = useMediaQuery(MQ.tablet, true);
  const form = useForm<ProposalValues>({
    resolver: zodResolver(schemaFor(decision)) as unknown as Resolver<ProposalValues>,
    defaultValues: { reasonCategory: '', reason: '', mfaCode: '' },
    mode: 'onSubmit',
  });
  const [serverError, setServerError] = React.useState<string | null>(null);
  const openRef = React.useRef(open);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    openRef.current = open;
  }, [open]);
  React.useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );
  const [guard] = React.useState(createSubmitGuard);
  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (shouldResetOnOpen(wasOpen.current, open)) {
      // NO default category: every time the dialog opens the choice is empty again
      form.reset({ reasonCategory: '', reason: '', mfaCode: '' });
      setServerError(null);
      guard.reset();
    }
    wasOpen.current = open;
  }, [open, form, guard]);

  const category = form.watch('reasonCategory');
  const needsCategory = decision === 'reject';
  const submit = form.handleSubmit(async (values) => {
    // One request at a time, and never again after it succeeded (a double click / double Enter).
    if (guard.inFlight || guard.succeeded) return;
    setServerError(null);
    try {
      await guard.run(async () => {
        await onSubmit({
          reason: values.reason,
          mfaCode: values.mfaCode,
          ...(needsCategory && values.reasonCategory ? { reasonCategory: values.reasonCategory } : {}),
        });
      });
      onOpenChange(false);
    } catch (err) {
      const surface = submitFailureSurface({
        succeededBefore: guard.succeeded,
        formGone: !mountedRef.current || !openRef.current,
      });
      if (surface === 'ignore') return;
      if (surface === 'toast') {
        // the toast text says it only for a definite 4xx; a lost answer may have been applied (truth#1)
        toast({ type: 'error', title: `${title} — not completed`, description: adminWriteErrorToast(err) });
        return;
      }
      const target = serverErrorTarget(err);
      if (target === 'mfaCode') form.setError('mfaCode', { message: serverErrorMessage(err) });
      else if (target === 'reason') form.setError('reason', { message: serverErrorMessage(err) });
      else setServerError(serverErrorMessage(err));
      if (err instanceof ApiRequestError) form.setValue('mfaCode', '');
    }
  });

  const errors = form.formState.errors;
  const busy = form.formState.isSubmitting;
  const guardedOpenChange = (next: boolean) => {
    if (!next && busy) return;
    onOpenChange(next);
  };
  const formId = React.useId();
  const blocked = needsCategory && !category;

  const body = (
    <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-secondary p-3">
        {summary}
        {needsCategory ? <PlayerReasonLine category={category || null} /> : (
          <p className="text-body-s text-text-secondary">An approval has no reason category: the player only sees “Approved”. Nothing is paid.</p>
        )}
      </div>
      {needsCategory ? (
        <Controller
          control={form.control}
          name="reasonCategory"
          render={({ field }) => (
            <Field
              label="Why the player is told (required)"
              helper={errors.reasonCategory ? undefined : 'The player sees exactly the text you choose here. There is no default.'}
              error={errors.reasonCategory?.message}
            >
              <Select value={field.value ?? ''} onValueChange={field.onChange}>
                <SelectTrigger aria-label="Why the player is told" data-testid="reject-category">
                  <SelectValue placeholder="Choose why the player is told" />
                </SelectTrigger>
                <SelectContent>
                  {PAYOUT_REJECT_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
      ) : null}
      <Field
        label="Reason (required)"
        helper={errors.reason ? undefined : 'Min. 5 characters. For admins: the audit log and the four-eyes inbox. Never shown to the player.'}
        error={errors.reason?.message}
      >
        <Textarea rows={3} placeholder="What did you check, and why does this request get this decision?" {...form.register('reason')} />
      </Field>
      <Controller
        control={form.control}
        name="mfaCode"
        render={({ field }) => (
          <Field
            label="Authenticator code"
            helper={errors.mfaCode ? undefined : 'Fresh 6-digit code from your admin authenticator app.'}
            error={errors.mfaCode?.message}
          >
            <OtpInput value={field.value ?? ''} onChange={field.onChange} invalid={Boolean(errors.mfaCode)} />
          </Field>
        )}
      />
      <p className="flex items-start gap-2 rounded-md bg-status-warning-tint p-3 text-caption text-text-warning">
        <Users aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{fourEyes}</span>
      </p>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <ScrollText aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>This action is recorded in the audit log with your name, reason, IP and time. It cannot be edited.</span>
      </p>
      {serverError ? (
        <p role="alert" className="rounded-md bg-status-danger-tint p-3 text-body-s text-text-danger">
          {serverError}
        </p>
      ) : null}
    </form>
  );

  const footer = (
    <>
      <Button variant="secondary" onClick={() => guardedOpenChange(false)} disabled={busy} className="max-tablet:flex-1 max-tablet:min-h-11">
        Cancel
      </Button>
      <Button type="submit" form={formId} loading={busy} disabled={blocked} className="max-tablet:flex-1 max-tablet:min-h-11" data-testid="send-proposal">
        {needsCategory ? 'Send rejection proposal' : 'Send proposal'}
      </Button>
    </>
  );
  const description = decision === 'approve' ? 'Approval only marks the request approved. Nothing is paid.' : 'The player sees the category you choose, never your written note.';

  if (inline) {
    return (
      <div className="flex flex-col gap-4" data-testid="proposal-inline">
        {body}
        <div className="flex gap-2">{footer}</div>
      </div>
    );
  }
  if (!isTablet) {
    return (
      <Sheet open={open} onOpenChange={guardedOpenChange}>
        <SheetContent side="bottom" className="max-h-[92dvh]">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          <SheetBody className="overflow-y-auto">{body}</SheetBody>
          <SheetFooter className="flex-row gap-2">{footer}</SheetFooter>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent size="m" busy={busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="overflow-y-auto">{body}</DialogBody>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
