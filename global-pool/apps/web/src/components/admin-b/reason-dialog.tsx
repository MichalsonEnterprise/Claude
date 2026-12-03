'use client';

/**
 * Confirm-with-reason dialog for admin-b's controlled actions (withdrawal approve/reject, KYC decisions,
 * circuit breaker, refund reminders, CSV exports). Reason category + mandatory written reason (min. 5) + a fresh
 * 6-digit authenticator code (when `mfa`), a four-eyes notice where a second admin is needed and an audit notice.
 * Dialog on ≥ 768, bottom sheet on phones. Validation uses the shared zod schemas (@gp/shared/schemas).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { adminReasonSchema, totpCodeSchema } from '@gp/shared/schemas-lite';
import { Info, ScrollText, Users } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { z } from 'zod';

import { Button, type ButtonVariant } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { ApiRequestError } from '@/lib/api/client';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import {
  EMPTY_REASON_VALUES,
  adminWriteErrorMessage,
  adminWriteErrorToast,
  categoryRequired,
  createSubmitGuard,
  isPreflightError,
  shouldResetOnOpen,
  submitFailureSurface,
} from './reason-logic';

export interface ReasonValues {
  reasonCategory?: string;
  reason: string;
  mfaCode?: string;
}

/** A category is OPTIONAL only for a dialog that offers none; when it offers some one must be chosen (no default). */
function makeSchema(mfa: boolean, categoryIsRequired: boolean) {
  return z.object({
    reasonCategory: categoryIsRequired
      ? z.string().min(1, { error: 'Choose a reason category' })
      : z.string().optional(),
    reason: adminReasonSchema,
    mfaCode: mfa ? totpCodeSchema : z.string().optional(),
  });
}

/** Which form field a failed request belongs to. Decided by the API error CODE / field — never by words in the message. */
export function serverErrorTarget(err: unknown): 'mfaCode' | 'reason' | 'form' {
  if (!(err instanceof ApiRequestError)) return 'form';
  const field = err.details?.field;
  const issuePaths = (err.issues ?? []).map((i) => i.path.join('.'));
  if (
    err.code === 'STEP_UP_REQUIRED' ||
    err.code === 'STEP_UP_LOCKED' ||
    err.code === 'UNAUTHENTICATED' ||
    field === 'mfaCode' ||
    issuePaths.includes('mfaCode')
  )
    return 'mfaCode';
  if (err.code === 'VALIDATION_FAILED' && (field === 'reason' || issuePaths.includes('reason')))
    return 'reason';
  return 'form';
}

/**
 * What a failed request says: the API's own message for a definite refusal (4xx), and — when no definite answer came back
 * (timeout, network drop, 5xx / 408, in-flight 409) — that it MAY already have been applied (truth#1). Never "nothing was
 * changed" for an outcome that is not known.
 */
export function serverErrorMessage(err: unknown): string {
  return adminWriteErrorMessage(err);
}

export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  summary,
  categories,
  mfa = true,
  fourEyes,
  confirmLabel,
  confirmVariant = 'primary',
  onSubmit,
  children,
  reasonPlaceholder = 'Explain the decision for the audit log (what you checked and why).',
  blockedBecause,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  /** What is being decided (amounts, ids) — rendered read-only above the form. */
  summary?: React.ReactNode;
  categories?: readonly string[];
  mfa?: boolean;
  /** Four-eyes notice text (null = not needed). */
  fourEyes?: React.ReactNode;
  confirmLabel: string;
  confirmVariant?: ButtonVariant;
  onSubmit: (values: ReasonValues) => Promise<unknown>;
  children?: React.ReactNode;
  reasonPlaceholder?: string;
  /**
   * A rule the form already knows is broken (no valid country code typed yet, a subject that is too short …). While it is
   * set the confirm button is disabled and the sentence is printed above the audit notice, so nobody types a one-time code
   * for a request that cannot be sent. Rules that depend on the form's own fields are checked by `onSubmit` throwing a
   * `PreflightError` (the typed code is kept).
   */
  blockedBecause?: string | null;
}) {
  const isTablet = useMediaQuery(MQ.tablet, true);
  // Nothing is pre-selected: a category is chosen by the person (dark pattern, wave-3 verify2 truth#0), and when the dialog
  // offers categories one MUST be chosen before it can be confirmed.
  const categoryIsRequired = categoryRequired(categories);
  const schema = React.useMemo(() => makeSchema(mfa, categoryIsRequired), [mfa, categoryIsRequired]);
  const form = useForm<ReasonValues>({
    resolver: zodResolver(schema) as unknown as Resolver<ReasonValues>,
    defaultValues: { ...EMPTY_REASON_VALUES },
    mode: 'onSubmit',
  });
  const [serverError, setServerError] = React.useState<string | null>(null);
  // Is the form still on screen? (closed by the parent, or unmounted, while the request was in flight)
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

  // One request at a time, and never again after it succeeded (a double click / double Enter, truth#5).
  const [guard] = React.useState(createSubmitGuard);

  // Reset ONLY on the closed → open transition. Depending on `categories` here wiped the typed reason and the 2FA code
  // whenever a parent re-rendered with an inline array (truth#6).
  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (shouldResetOnOpen(wasOpen.current, open)) {
      form.reset({ ...EMPTY_REASON_VALUES });
      setServerError(null);
      guard.reset();
    }
    wasOpen.current = open;
  }, [open, form, guard]);

  // The offered list can change while the dialog is open (a "permit" offers fewer categories than a "restrict"): a chosen
  // category that is no longer offered is dropped, never silently kept.
  const categoryKey = JSON.stringify(categories ?? []);
  React.useEffect(() => {
    const offered = JSON.parse(categoryKey) as string[];
    const current = form.getValues('reasonCategory');
    if (current && !offered.includes(current)) form.setValue('reasonCategory', '');
  }, [categoryKey, form]);

  const submit = form.handleSubmit(async (values) => {
    const g = guard;
    if (g.inFlight || g.succeeded) return;
    setServerError(null);
    try {
      await g.run(async () => {
        await onSubmit(values);
      });
      if (g.succeeded) onOpenChange(false);
    } catch (err) {
      const surface = submitFailureSurface({
        succeededBefore: g.succeeded,
        formGone: !mountedRef.current || !openRef.current,
      });
      if (surface === 'ignore') return;
      if (isPreflightError(err) && surface === 'form') {
        // A rule of the client, found before anything was sent: the code was not spent, so it stays (truth#10).
        if (err.field === 'form') setServerError(err.message);
        else if (err.field !== 'mfaCode' || mfa) form.setError(err.field, { message: err.message });
        return;
      }
      if (surface === 'toast') {
        // The form is gone (the parent closed it): there is nowhere to show the failure, so say it where it is seen.
        toast({
          type: 'error',
          title: `${title} — not completed`,
          description: adminWriteErrorToast(err),
        });
        return;
      }
      const target = serverErrorTarget(err);
      if (target === 'mfaCode' && mfa) form.setError('mfaCode', { message: serverErrorMessage(err) });
      else if (target === 'reason') form.setError('reason', { message: serverErrorMessage(err) });
      else setServerError(serverErrorMessage(err));
      if (mfa && err instanceof ApiRequestError) form.setValue('mfaCode', '');
    }
  });

  const errors = form.formState.errors;
  const busy = form.formState.isSubmitting;
  const chosenCategory = form.watch('reasonCategory');
  // The confirm button stays disabled until a category is chosen (it says why, right under the select).
  const needsCategory = categoryIsRequired && !chosenCategory;
  // Escape / outside click / the close icon do nothing while the request is in flight (truth#20).
  const guardedOpenChange = (next: boolean) => {
    if (!next && busy) return;
    onOpenChange(next);
  };
  const formId = React.useId();
  const blockedId = `${formId}-blocked`;

  const body = (
    <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {summary ? (
        <div className="rounded-md border border-border-subtle bg-bg-secondary p-3">{summary}</div>
      ) : null}
      {children}
      {categories && categories.length > 0 ? (
        <Controller
          control={form.control}
          name="reasonCategory"
          render={({ field }) => (
            <Field
              label="Reason category"
              helper={
                errors.reasonCategory
                  ? undefined
                  : fourEyes
                    ? 'Required. There is no default; the approver sees the category you choose.'
                    : 'Required. There is no default; the category is stored with the audit entry.'
              }
              error={errors.reasonCategory?.message}
            >
              <Select value={field.value ?? ''} onValueChange={field.onChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a category" />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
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
        helper={
          errors.reason ? undefined : 'Min. 5 characters. Stored in the hash-chained audit log.'
        }
        error={errors.reason?.message}
      >
        <Textarea rows={3} placeholder={reasonPlaceholder} {...form.register('reason')} />
      </Field>
      {mfa ? (
        <Controller
          control={form.control}
          name="mfaCode"
          render={({ field }) => (
            <Field
              label="Authenticator code"
              helper={
                errors.mfaCode ? undefined : 'Fresh 6-digit code from your admin authenticator app.'
              }
              error={errors.mfaCode?.message}
            >
              <OtpInput
                value={field.value ?? ''}
                onChange={field.onChange}
                invalid={Boolean(errors.mfaCode)}
              />
            </Field>
          )}
        />
      ) : null}
      {fourEyes ? (
        <p className="flex items-start gap-2 rounded-md bg-status-warning-tint p-3 text-caption text-text-warning">
          <Users aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{fourEyes}</span>
        </p>
      ) : null}
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <ScrollText aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          This action is recorded in the audit log with your name, reason, IP and time. It cannot be
          edited.
        </span>
      </p>
      {serverError ? (
        <p
          role="alert"
          className="rounded-md bg-status-danger-tint p-3 text-body-s text-text-danger"
        >
          {serverError}
        </p>
      ) : null}
    </form>
  );

  // Why the confirm button waits. It sits right above the footer, OUTSIDE the scrolling body: a disabled button whose reason
  // is scrolled out of view tells the person nothing (verify3 truth#10).
  const blockedNote = blockedBecause ? (
    <p
      id={blockedId}
      data-testid="reason-dialog-blocked"
      className="flex items-start gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3 text-caption text-text-secondary tablet:px-6"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
      <span>{blockedBecause}</span>
    </p>
  ) : null;

  const footer = (
    <>
      <Button
        variant="secondary"
        onClick={() => guardedOpenChange(false)}
        disabled={busy}
        className="max-tablet:flex-1"
      >
        Cancel
      </Button>
      <Button
        type="submit"
        form={formId}
        variant={confirmVariant}
        loading={busy}
        disabled={needsCategory || Boolean(blockedBecause)}
        aria-describedby={blockedBecause ? blockedId : undefined}
        className={cn('max-tablet:flex-1')}
      >
        {confirmLabel}
      </Button>
    </>
  );

  if (!isTablet) {
    return (
      <Sheet open={open} onOpenChange={guardedOpenChange}>
        <SheetContent side="bottom" className="max-h-[92dvh]">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            {description ? <SheetDescription>{description}</SheetDescription> : null}
          </SheetHeader>
          <SheetBody className="overflow-y-auto">{body}</SheetBody>
          {blockedNote}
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
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogBody className="overflow-y-auto">{body}</DialogBody>
        {blockedNote}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
