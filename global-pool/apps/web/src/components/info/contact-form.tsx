'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { formatDateTimeUTC } from '@gp/shared/format';
import { useMutation } from '@tanstack/react-query';
import { CircleAlert, Send } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { newIdempotencyKey, isOutcomeUnknown } from '@/lib/api/client';
import { describeError } from '@/lib/api/errors';
import {
  CONTACT_MESSAGE_MAX,
  CONTACT_MESSAGE_MIN,
  CONTACT_TOPICS,
  contactSchema,
  publicApi,
  type ContactInput,
  type ContactReceipt,
  type ContactTopicValue,
} from '@/lib/api/public-status';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { useRetryCountdown } from '@/components/ui/error-state';

const FIELD_LABEL: Record<string, string> = {
  topic: 'Topic',
  email: 'Email',
  message: 'Message',
  name: 'Name',
  accountRef: 'Account ID',
  reference: 'Reference',
};

/** "3 fields need your attention" — pure, unit-tested. */
export function validationSummary(fields: readonly string[]): { title: string; detail: string } | null {
  if (fields.length === 0) return null;
  const names = fields.map((f) => FIELD_LABEL[f] ?? f);
  return {
    title: `${fields.length} ${fields.length === 1 ? 'field needs' : 'fields need'} your attention`,
    detail: `${names.join(' · ')} — fix ${fields.length === 1 ? 'it' : 'them'} and press Send message again. Nothing you typed has been lost.`,
  };
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'sent'; receipt: ContactReceipt }
  | { kind: 'failed'; error: unknown };

export interface ContactFormProps {
  /** Lock the topic (e.g. account recovery) — the select is replaced by a read-only line. */
  fixedTopic?: ContactTopicValue;
  defaultTopic?: ContactTopicValue;
  messagePlaceholder?: string;
  messageHelper?: string;
  submitLabel?: string;
  /** Extra copy shown above the form fields (e.g. the identity-verification note of account recovery). */
  lead?: React.ReactNode;
  idPrefix?: string;
}

/**
 * PUB-15 contact form: validation (field errors + summary), sending (fields locked), success (reference + DEMO
 * notice), send failed (everything typed is kept, Try again reuses the same idempotency key so a resend can never
 * create a second message) and rate-limited (countdown). DEMO build: the message is stored, nobody reads it.
 */
export function ContactForm({
  fixedTopic,
  defaultTopic,
  messagePlaceholder = 'Describe what happened, when it happened and what you expected to see.',
  messageHelper,
  submitLabel = 'Send message',
  lead,
  idPrefix = 'contact',
}: ContactFormProps) {
  const auth = useAuth();
  const keyRef = React.useRef<string>(newIdempotencyKey());
  const [phase, setPhase] = React.useState<Phase>({ kind: 'idle' });
  const form = useForm<ContactInput>({
    resolver: zodResolver(contactSchema),
    mode: 'onTouched',
    defaultValues: {
      topic: (fixedTopic ?? defaultTopic) as ContactTopicValue,
      name: '',
      email: '',
      accountRef: '',
      reference: '',
      message: '',
    },
  });
  const { register, control, handleSubmit, formState, reset, setValue, watch } = form;
  const email = watch('email');
  const message = watch('message') ?? '';

  // Signed-in members: offer their account email (editable, never sent without pressing Send).
  React.useEffect(() => {
    if (auth.status === 'member' && auth.user?.email && !email) setValue('email', auth.user.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.status, auth.user?.email]);

  const send = useMutation({
    mutationFn: (values: ContactInput) => publicApi.sendContact(values, keyRef.current),
    onSuccess: (receipt) => setPhase({ kind: 'sent', receipt }),
    onError: (error) => setPhase({ kind: 'failed', error }),
  });
  const sending = send.isPending;
  const failed = phase.kind === 'failed' ? describeError(phase.error, 'your message') : null;
  const wait = useRetryCountdown(failed?.kind === 'rate-limited' ? failed.retryAfterSeconds : undefined, phase);
  const summary = validationSummary(Object.keys(formState.errors));

  const onSubmit = handleSubmit((values) => {
    setPhase({ kind: 'idle' });
    send.mutate({
      ...values,
      name: values.name || undefined,
      accountRef: values.accountRef || undefined,
      reference: values.reference || undefined,
    });
  });

  if (phase.kind === 'sent') {
    const r = phase.receipt;
    return (
      <div className="flex flex-col gap-4" data-testid="contact-sent" aria-live="polite">
        <Alert type="info" title={`Message stored — reference ${r.reference}`}>
          {r.notice}
        </Alert>
        <dl className="grid gap-3 rounded-lg border border-border-subtle bg-surface-default p-4 tablet:grid-cols-3">
          <div>
            <dt className="text-caption text-text-tertiary">Reference</dt>
            <dd className="font-mono text-mono-s text-text-primary">{r.reference}</dd>
          </div>
          <div>
            <dt className="text-caption text-text-tertiary">Stored</dt>
            <dd className="text-body-s text-text-primary">{formatDateTimeUTC(r.receivedAt)}</dd>
          </div>
          <div>
            <dt className="text-caption text-text-tertiary">Topic</dt>
            <dd className="text-body-s text-text-primary">
              {CONTACT_TOPICS.find((t) => t.value === r.topic)?.label ?? r.topic}
            </dd>
          </div>
        </dl>
        <p className="text-body-s text-text-secondary">
          Nothing was sent to your email address. For questions about your own deposits, withdrawals or entries, the
          tracker pages show their live status.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              keyRef.current = newIdempotencyKey();
              reset();
              setPhase({ kind: 'idle' });
            }}
          >
            Send another message
          </Button>
          <Button variant="ghost" asChild>
            <Link href="/faq">Read the FAQ</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5" aria-busy={sending} data-testid="contact-form">
      {lead}
      {summary && (
        <div role="alert" data-testid="contact-summary" className="flex gap-3 rounded-lg border border-status-danger/35 bg-status-danger-tint p-4">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
          <div>
            <p className="text-label-m text-text-primary">{summary.title}</p>
            <p className="text-body-s text-text-secondary">{summary.detail}</p>
          </div>
        </div>
      )}
      {failed && (
        <div role="alert" data-testid="contact-failed" className="flex gap-3 rounded-lg border border-status-danger/35 bg-status-danger-tint p-4">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
          <div className="flex flex-col gap-1">
            <p className="text-label-m text-text-primary">
              {failed.kind === 'rate-limited' ? 'You have sent several messages recently' : 'Your message wasn’t sent'}
            </p>
            <p className="text-body-s text-text-secondary">
              {failed.kind === 'validation'
                ? failed.description
                : failed.kind === 'rate-limited'
                  ? 'Please wait before sending another message. Everything you typed is still below.'
                  : `${failed.description} Everything you typed is still below.`}
              {phase.kind === 'failed' && isOutcomeUnknown(phase.error) && failed.kind !== 'rate-limited'
                ? ' If you try again the same message is never stored twice.'
                : ''}
            </p>
            {failed.reference && <p className="font-mono text-mono-s text-text-tertiary">Ref {failed.reference}</p>}
          </div>
        </div>
      )}

      {fixedTopic ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-body-s-strong text-text-secondary">Topic</span>
          <p className="rounded-md border border-border-subtle bg-bg-secondary px-3 py-2.5 text-body-s text-text-primary">
            {CONTACT_TOPICS.find((t) => t.value === fixedTopic)?.label}
          </p>
        </div>
      ) : (
        <Controller
          control={control}
          name="topic"
          render={({ field }) => (
            <Field
              id={`${idPrefix}-topic`}
              label="Topic"
              helper="Choose a topic. Stored with your message; nobody reads it in this DEMO build."
              error={formState.errors.topic?.message}
              disabled={sending}
            >
              <Select value={field.value ?? ''} onValueChange={field.onChange} disabled={sending}>
                <SelectTrigger size="l">
                  <SelectValue placeholder="Choose a topic" />
                </SelectTrigger>
                <SelectContent>
                  {CONTACT_TOPICS.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
      )}

      <div className="grid gap-5 tablet:grid-cols-2">
        <Field id={`${idPrefix}-name`} label="Name (optional)" helper="First name is fine." error={formState.errors.name?.message} disabled={sending}>
          <Input size="l" autoComplete="given-name" {...register('name')} />
        </Field>
        <Field
          id={`${idPrefix}-email`}
          label="Email"
          helper="Stored with your message; nobody reads it in this DEMO build. Signed in? Use your account email."
          error={formState.errors.email?.message}
          disabled={sending}
        >
          <Input size="l" type="email" inputMode="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field id={`${idPrefix}-account`} label="Account ID (optional)" helper="Find it under Account → Profile." error={formState.errors.accountRef?.message} disabled={sending}>
          <Input size="l" autoComplete="off" {...register('accountRef')} />
        </Field>
        <Field id={`${idPrefix}-reference`} label="Reference (optional)" helper="A withdrawal, deposit or round number, e.g. WD-20931. Stored with your message; nobody reads it in this DEMO build." error={formState.errors.reference?.message} disabled={sending}>
          <Input size="l" autoComplete="off" {...register('reference')} />
        </Field>
      </div>

      <Field
        id={`${idPrefix}-message`}
        label="Message"
        labelAside={
          <span className={cn('font-mono text-mono-s', message.trim().length > CONTACT_MESSAGE_MAX ? 'text-text-danger' : 'text-text-tertiary')}>
            {message.trim().length} / {CONTACT_MESSAGE_MAX}
          </span>
        }
        helper={
          messageHelper ??
          (message.trim().length > 0 && message.trim().length < CONTACT_MESSAGE_MIN
            ? `At least ${CONTACT_MESSAGE_MIN} characters (${message.trim().length} / ${CONTACT_MESSAGE_MIN}).`
            : `Never include your seed phrase, a password or an authenticator code — we will never ask for them.`)
        }
        error={formState.errors.message?.message}
        disabled={sending}
      >
        <Textarea rows={6} placeholder={messagePlaceholder} disabled={sending} {...register('message')} />
      </Field>

      <p className="text-caption text-text-tertiary">
        These details are stored with your message. Read the{' '}
        <Link href="/legal/privacy" className="text-text-brand hover:underline">Privacy policy</Link>. DEMO build: the
        message is stored, but nobody reads this inbox and no reply is sent.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="l" loading={sending} disabled={wait > 0} leadingIcon={<Send aria-hidden />}>
          {sending ? 'Sending…' : wait > 0 ? `Try again in ${wait} s` : failed && failed.kind !== 'validation' ? 'Try again' : submitLabel}
        </Button>
        {sending && <span role="status" className="text-body-s text-text-secondary">Sending securely — please keep this page open.</span>}
      </div>
    </form>
  );
}
