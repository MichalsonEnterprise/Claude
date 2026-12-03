'use client';

import { GAME_STATUS_MAX_AHEAD_DAYS, GAME_STATUS_MAX_OPEN_WINDOWS } from '@gp/shared/schemas';
import {
  CircleCheck,
  CirclePause,
  ExternalLink,
  Hammer,
  Play,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  Panel,
  PageSkeleton,
  Pill,
  QueryView,
  RequesterNotice,
  requesterBlocksApproval,
} from '@/components/admin-b/primitives';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/sonner';
import {
  useProposeStatus,
  useStatusPage,
  type RequestView,
  type StatusPage,
} from '@/lib/api/admin-games';
import { adminWriteErrorMessage } from '@/components/admin-b/reason-logic';
import { ApiRequestError } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { utcInputToIso } from '../compliance/format';
import { clockUtc, count, dt, relativeTime } from './format';
import {
  DecideDialog,
  EffectNote,
  ErrorBanner,
  FourEyesHint,
  GameThumb,
  GamesHeader,
  GlobalSwitchNotice,
  OutcomesNote,
  ReasonQuote,
  RequestFacts,
  RequestStatusPill,
  StatePill,
  WithdrawDialog,
} from './shared';

type Action = 'pause' | 'resume' | 'maintenance';
const ACTION_LABEL: Record<Action, string> = {
  pause: 'Pause new bets',
  resume: 'Resume new bets',
  maintenance: 'Schedule a maintenance window',
};

/** "2026-12-03T16:30" (a datetime-local value, read as UTC) → ISO instant (shared with the System maintenance form). */
export { utcInputToIso };

/** Which action a card offers for its title's current state. */
export function cardAction(state: StatusPage['cards'][number]['state']): Action | null {
  if (state === 'live') return 'pause';
  if (state === 'paused' || state === 'maintenance') return 'resume';
  return null;
}

/**
 * What the G3 request dialog opens with: NOTHING chosen unless the person already clicked a card (or arrived with `?game=`) —
 * never the first title and never "Pause new bets" (verify3 truth#14).
 */
export function statusDialogInitial(
  initialGame: string | null,
  initialAction: Action | null,
): { slug: string; action: Action | '' } {
  return { slug: initialGame ?? '', action: initialAction ?? '' };
}

function StatusRequestDialog({
  data,
  open,
  onOpenChange,
  initialGame,
  initialAction,
}: {
  data: StatusPage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialGame: string | null;
  initialAction: Action | null;
}) {
  // Nothing is pre-selected (verify3 truth#14): the title and the action are CHOSEN. A card button or `?game=` passes what the
  // person already clicked; the header button opens an empty choice.
  const [slug, setSlug] = React.useState(() => statusDialogInitial(initialGame, initialAction).slug);
  const [action, setAction] = React.useState<Action | ''>(() => statusDialogInitial(initialGame, initialAction).action);
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [codeError, setCodeError] = React.useState<string | undefined>();
  const [touched, setTouched] = React.useState(false);
  const propose = useProposeStatus(slug);
  // Re-initialised when the dialog OPENS — never because the page data refreshed (every 15 s `data.cards` is a new array, which
  // used to wipe the reason, the code and the chosen game; verify3 runner#0).
  useResetOnOpen(open, () => {
    const initial = statusDialogInitial(initialGame, initialAction);
    setSlug(initial.slug);
    setAction(initial.action);
    setStart('');
    setEnd('');
    setMessage('');
    setReason('');
    setCode('');
    setError(null);
    setCodeError(undefined);
    setTouched(false);
  });

  const card = data.cards.find((c) => c.slug === slug);
  const startIso = start ? utcInputToIso(start) : null;
  const endIso = end ? utcInputToIso(end) : null;
  const windowOk =
    action !== 'maintenance' ||
    (endIso !== null &&
      (startIso === null ? true : endIso > startIso) &&
      endIso > new Date().toISOString());
  const stateOk =
    card && action
      ? action === 'resume'
        ? card.state !== 'live'
        : card.state === 'live'
      : false;
  const reasonOk = reason.trim().length >= 5;
  const codeOk = /^\d{6}$/.test(code);
  const canSubmit =
    Boolean(card) && Boolean(action) && stateOk && windowOk && reasonOk && codeOk && !propose.isPending;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!canSubmit || !action) return;
    setError(null);
    setCodeError(undefined);
    try {
      const res = await propose.mutateAsync({
        action,
        ...(action === 'maintenance'
          ? { startsAt: startIso ?? undefined, endsAt: endIso ?? undefined }
          : {}),
        ...(message.trim() ? { publicMessage: message.trim() } : {}),
        reason: reason.trim(),
        mfaCode: code,
      });
      toast({
        type: 'success',
        title: `${res.approvalRef} sent for approval`,
        description:
          'Nothing changes until a second admin approves. Bets already accepted are never affected.',
      });
      onOpenChange(false);
    } catch (err) {
      setCode('');
      if (err instanceof ApiRequestError) {
        if (
          err.code === 'STEP_UP_REQUIRED' ||
          err.code === 'STEP_UP_LOCKED' ||
          err.code === 'UNAUTHENTICATED'
        )
          setCodeError(err.message);
        else setError(adminWriteErrorMessage(err, { phase: 'request' }));
      } else setError(adminWriteErrorMessage(err, { phase: 'request' }));
    }
  };

  // Escape / outside click / the close icon are ignored while the request is in flight, so a failure lands on this form.
  const guardedOpenChange = (next: boolean) => {
    if (!next && propose.isPending) return;
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent size="m" busy={propose.isPending}>
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle>{action ? ACTION_LABEL[action] : 'Request a status change'}</DialogTitle>
            <DialogDescription>
              Needs a reason, your authenticator code and a second approver. It only affects NEW
              bets — bets and rounds already accepted are never cancelled, altered or re-run.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4 overflow-y-auto">
            <Field
              label="Game"
              error={
                touched && !slug
                  ? 'Choose a game.'
                  : touched && slug && !card
                    ? 'This title is no longer listed.'
                    : undefined
              }
            >
              <Select value={slug} onValueChange={setSlug}>
                <SelectTrigger aria-label="Game">
                  <SelectValue placeholder="Choose a game" />
                </SelectTrigger>
                <SelectContent>
                  {data.cards.map((c) => (
                    <SelectItem key={c.slug} value={c.slug}>
                      {c.name} — {c.stateLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field
              label="Action"
              error={
                touched && !action
                  ? 'Choose an action.'
                  : touched && card && action && !stateOk
                    ? action === 'resume'
                      ? 'This title is already accepting new bets.'
                      : 'This title is not live right now.'
                    : undefined
              }
            >
              <Select value={action} onValueChange={(v) => setAction(v as Action)}>
                <SelectTrigger aria-label="Action">
                  <SelectValue placeholder="Choose an action" />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(ACTION_LABEL) as Action[]).map((a) => (
                    <SelectItem key={a} value={a}>
                      {ACTION_LABEL[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {action === 'maintenance' ? (
              <div className="grid gap-4 tablet:grid-cols-2">
                <Field
                  label="Window starts (UTC)"
                  helper={`Leave empty to start when approved. A window may start at most ${GAME_STATUS_MAX_AHEAD_DAYS} days ahead, and a title can have at most ${GAME_STATUS_MAX_OPEN_WINDOWS} windows waiting to start.`}
                >
                  <Input
                    type="datetime-local"
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                    aria-label="Window starts, UTC"
                  />
                </Field>
                <Field
                  label="Window ends (UTC)"
                  helper="At most 24 hours."
                  error={
                    touched && !windowOk
                      ? 'Choose an end time in the future, after the start.'
                      : undefined
                  }
                >
                  <Input
                    type="datetime-local"
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                    aria-label="Window ends, UTC"
                  />
                </Field>
              </div>
            ) : null}
            {action !== 'resume' ? (
              <Field
                label="Message shown to players (optional)"
                helper="Plain text, up to 200 characters. Your balance and bets are not affected."
              >
                <Textarea
                  rows={2}
                  maxLength={200}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="For example: Deploying a new build — back at 17:30 UTC."
                />
              </Field>
            ) : null}
            <Field
              label="Reason (required)"
              helper="Min. 5 characters. Stored in the hash-chained audit log."
              error={touched && !reasonOk ? 'Write at least 5 characters.' : undefined}
            >
              <Textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="What happened or what is planned?"
              />
            </Field>
            <Field
              label="Authenticator code"
              helper="Fresh 6-digit code from your admin authenticator app."
              error={codeError ?? (touched && !codeOk ? 'Enter the 6-digit code.' : undefined)}
            >
              <OtpInput
                value={code}
                onChange={(v) => {
                  setCode(v);
                  setCodeError(undefined);
                }}
                invalid={Boolean(codeError) || (touched && !codeOk)}
              />
            </Field>
            <FourEyesHint>
              Four-eyes rule: a different admin with games.configure approves with their own reason
              and 2FA code.
            </FourEyesHint>
            {error ? <ErrorBanner title="The request was not accepted">{error}</ErrorBanner> : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={propose.isPending}
              className="max-tablet:flex-1"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={propose.isPending}
              disabled={!canSubmit}
              className="max-tablet:flex-1"
            >
              Send for approval
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RequestCard({
  request,
  onDecide,
  onWithdraw,
}: {
  request: RequestView;
  onDecide: (d: 'approve' | 'reject') => void;
  onWithdraw: () => void;
}) {
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-mono-m">{request.approvalRef}</span>
          <RequestStatusPill status={request.status} />
        </span>
      }
      description={`${request.game.name} · ${request.summary}`}
      demo
    >
      <div className="flex flex-col gap-3">
        {request.statusAction?.publicMessage ? (
          <ReasonQuote label="Shown to players">{request.statusAction.publicMessage}</ReasonQuote>
        ) : null}
        <RequestFacts request={request} />
        <ReasonQuote label={`Reason · ${request.requestedBy.name}`}>{request.reason}</ReasonQuote>
        <EffectNote>{request.effectNote}</EffectNote>
        {request.status === 'pending' ? (
          <RequesterNotice state={request.requesterState} note={request.requesterNote} />
        ) : null}
        {request.yourRole === 'requester' ? (
          <FourEyesHint>
            You raised this request, so a different admin must approve it.
          </FourEyesHint>
        ) : request.yourRole === 'not_eligible' ? (
          <FourEyesHint>
            Your role cannot approve game changes. Super Admin or Compliance decides.
          </FourEyesHint>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {request.yourRole === 'can_decide' ? (
            <>
              <Button
                variant="primary"
                onClick={() => onDecide('approve')}
                disabled={requesterBlocksApproval(request.requesterState)}
                className="flex-1"
              >
                <CircleCheck aria-hidden />
                Approve {request.statusAction?.action === 'resume' ? 'resume' : 'request'}
              </Button>
              <Button variant="secondary" onClick={() => onDecide('reject')}>
                Reject
              </Button>
            </>
          ) : null}
          {request.yourRole === 'requester' ? (
            <Button variant="secondary" onClick={onWithdraw} className="flex-1">
              Withdraw request
            </Button>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

export function StatusPageView() {
  const query = useStatusPage();
  const params = useSearchParams();
  const focus = params.get('game');
  const [dialog, setDialog] = React.useState<{ slug: string | null; action: Action | null } | null>(
    null,
  );
  const [decide, setDecide] = React.useState<{
    request: RequestView;
    decision: 'approve' | 'reject';
  } | null>(null);
  const [withdraw, setWithdraw] = React.useState<RequestView | null>(null);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <QueryView
        query={query}
        skeleton={
          <>
            <GamesHeader crumb="Game status" title="Game status" />
            <PageSkeleton tiles={3} rows={5} />
          </>
        }
      >
        {(d) => {
          const total = Math.max(1, d.health.titles);
          // `acceptingNewBets` (fx8) replaces the old "operational" count: playable titles that are not paused, in maintenance or
          // disabled. It says nothing about uptime.
          const acceptingNewBets = d.health.acceptingNewBets ?? d.health.operational;
          // titles that would accept new bets but the S6 global switch refuses them (fx14, verify3 power#2): 0 on an older server
          const pausedByGlobal = d.health.pausedByGlobalSwitch ?? 0;
          const seg = [
            { key: 'accepting', n: acceptingNewBets, cls: 'bg-brand' },
            { key: 'paused', n: d.health.paused, cls: 'bg-status-info' },
            { key: 'global', n: pausedByGlobal, cls: 'bg-status-warning' },
            { key: 'maintenance', n: d.health.maintenance, cls: 'bg-text-tertiary' },
            { key: 'disabled', n: d.health.disabled, cls: 'bg-status-danger' },
            {
              key: 'catalogue',
              n:
                d.health.catalogueOnly +
                (d.health.titles - d.health.playable - d.health.catalogueOnly),
              cls: 'bg-surface-pressed',
            },
          ];
          return (
            <>
              <GamesHeader
                crumb="Game status"
                title="Game status"
                description="Engine checks and the status of every playable title. Admins may pause NEW bets on a title or schedule a maintenance window — each needs a reason, 2FA and a second approver, and the server refuses new bets while it is in force. Pausing never cancels, alters or re-runs bets that were already placed."
                actions={
                  <>
                    <Button asChild variant="secondary">
                      <Link href="/status">
                        <ExternalLink aria-hidden />
                        Public status page
                      </Link>
                    </Button>
                    <Button
                      variant="primary"
                      disabled={!d.canRequest}
                      onClick={() => setDialog({ slug: focus, action: null })}
                    >
                      <CirclePause aria-hidden />
                      Request a status change
                    </Button>
                  </>
                }
              />

              <GlobalSwitchNotice banner={d.banner} />

              <Panel
                title="Catalogue health"
                demo
                description={`${d.health.titles} titles · ${d.health.playable} playable on the game engine (the public lobby also counts the Global Pool, which has its own console) · checked ${clockUtc(d.generatedAt)}, refreshed every 15 s while this page is open`}
              >
                <div className="flex flex-col gap-4">
                  <div
                    role="img"
                    aria-label={`${acceptingNewBets} accepting new bets, ${d.health.paused} paused, ${pausedByGlobal} paused by the global switch, ${d.health.maintenance} in maintenance, ${d.health.disabled} disabled`}
                    className="flex h-2.5 overflow-hidden rounded-full bg-surface-raised"
                  >
                    {seg.map((s) =>
                      s.n > 0 ? (
                        <span
                          key={s.key}
                          className={s.cls}
                          style={{ width: `${(s.n / total) * 100}%` }}
                        />
                      ) : null,
                    )}
                  </div>
                  <ul className="flex flex-wrap gap-x-6 gap-y-2 text-label-l text-text-primary">
                    <li className="inline-flex items-center gap-1.5">
                      <CircleCheck aria-hidden className="size-4 text-text-brand" />
                      Accepting new bets · {acceptingNewBets}
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      <CirclePause aria-hidden className="size-4 text-text-info" />
                      Paused for new bets · {d.health.paused}
                    </li>
                    {pausedByGlobal > 0 ? (
                      <li className="inline-flex items-center gap-1.5" data-testid="health-paused-global">
                        <TriangleAlert aria-hidden className="size-4 text-text-warning" />
                        Paused by the global switch · {pausedByGlobal}
                      </li>
                    ) : null}
                    <li className="inline-flex items-center gap-1.5">
                      <Wrench aria-hidden className="size-4 text-icon-muted" />
                      Maintenance · {d.health.maintenance}
                    </li>
                    <li className="ml-auto inline-flex items-center gap-1.5 text-text-gold">
                      {d.incidents.length === 0
                        ? 'No open incidents'
                        : `Open incidents: ${d.incidents.length} (${d.incidents.map((i) => i.ref).join(', ')})`}
                    </li>
                  </ul>
                  <ul className="flex flex-wrap gap-2">
                    {d.checks.map((c) => (
                      <li
                        key={c.key}
                        className="inline-flex max-w-full items-center gap-2 rounded-md bg-bg-secondary px-3 py-2 text-body-s"
                      >
                        {c.tone === 'warning' ? (
                          <TriangleAlert
                            aria-hidden
                            className="size-4 shrink-0 text-text-warning"
                          />
                        ) : (
                          <CircleCheck
                            aria-hidden
                            className={cn(
                              'size-4 shrink-0',
                              c.tone === 'ok' ? 'text-text-success' : 'text-icon-muted',
                            )}
                          />
                        )}
                        <span className="text-label-m text-text-primary">{c.label}</span>
                        <span className="min-w-0 text-caption text-text-tertiary">{c.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Panel>

              <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,1fr)_380px]">
                <div className="flex min-w-0 flex-col gap-4">
                  <ul
                    className="grid gap-4 tablet:grid-cols-2 desktop:grid-cols-3"
                    aria-label="Titles"
                  >
                    {d.cards.map((c) => {
                      const act = cardAction(c.state);
                      return (
                        <li
                          key={c.slug}
                          id={c.slug}
                          className={cn(
                            'flex min-w-0 flex-col gap-3 rounded-lg border bg-surface-default p-4',
                            focus === c.slug ? 'border-border-brand' : 'border-border-subtle',
                          )}
                        >
                          <div className="flex items-center gap-3">
                            <GameThumb slug={c.slug} name={c.name} size={40} />
                            <div className="min-w-0">
                              <p className="truncate text-h5 text-text-primary">{c.name}</p>
                              <p className="truncate text-caption text-text-tertiary">
                                {c.category} · {c.mechanic}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatePill state={c.state} />
                            {c.pending ? (
                              <Pill tone="gold">{c.pending.approvalRef} open</Pill>
                            ) : null}
                          </div>
                          <dl className="grid grid-cols-3 gap-2 text-caption">
                            <div>
                              <dt className="whitespace-nowrap text-text-tertiary">Bets · 24 h</dt>
                              <dd className="text-label-l text-text-primary tabular-nums">
                                {count(c.bets24h)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-text-tertiary">Players</dt>
                              <dd className="text-label-l text-text-primary tabular-nums">
                                {count(c.players24h)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-text-tertiary">Open rounds</dt>
                              <dd className="text-label-l text-text-primary tabular-nums">
                                {count(c.openRounds)}
                              </dd>
                            </div>
                          </dl>
                          <p className="border-t border-border-subtle pt-2 text-caption text-text-tertiary">
                            {c.state === 'maintenance' && c.until
                              ? `${c.ref ?? 'Window'} · back ${clockUtc(c.until)}`
                              : c.state === 'paused' && c.since
                                ? `${c.ref ?? 'Paused'} · since ${clockUtc(c.since)}`
                                : c.lastBetAt
                                  ? `Last bet ${relativeTime(c.lastBetAt)}`
                                  : 'No bets yet'}
                          </p>
                          {c.pending ? (
                            <Button
                              variant="secondary"
                              size="s"
                              onClick={() =>
                                document
                                  .getElementById(`request-${c.pending!.approvalId}`)
                                  ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                              }
                              className="max-tablet:min-h-11"
                            >
                              Review {c.pending.approvalRef}
                            </Button>
                          ) : act && d.canRequest ? (
                            <Button
                              variant={act === 'resume' ? 'primary' : 'secondary'}
                              size="s"
                              onClick={() => setDialog({ slug: c.slug, action: act })}
                              className="max-tablet:min-h-11"
                            >
                              {act === 'resume' ? (
                                <Play aria-hidden />
                              ) : (
                                <CirclePause aria-hidden />
                              )}
                              {act === 'resume' ? 'Request resume' : 'Request pause of new bets'}
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>

                  <Panel
                    title="What admins can do here"
                    description="Every allowed action needs a reason, 2FA and a second approver"
                  >
                    <div className="grid gap-4 tablet:grid-cols-2">
                      <div>
                        <p className="mb-2 text-overline uppercase text-text-tertiary">
                          Allowed · reason + 2FA + second approver
                        </p>
                        <ul className="flex flex-col gap-2">
                          {d.capabilities.allowed.map((a) => (
                            <li
                              key={a}
                              className="flex items-center gap-2 text-body-s text-text-primary"
                            >
                              <CircleCheck aria-hidden className="size-4 text-text-success" />
                              {a}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="mb-2 text-overline uppercase text-text-tertiary">
                          Not available by design
                        </p>
                        <ul className="flex flex-col gap-2">
                          {d.capabilities.notAvailable.map((a) => (
                            <li
                              key={a}
                              className="flex items-center gap-2 text-body-s text-text-primary"
                            >
                              <NoIcon />
                              {a}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </Panel>
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                  {d.incidents.length > 0 ? (
                    <Panel title="Open incidents" description="From the public status page" demo>
                      <ul className="flex flex-col divide-y divide-border-subtle">
                        {d.incidents.map((i) => (
                          <li key={i.id} className="py-3 first:pt-0">
                            <p className="font-mono text-mono-s text-text-secondary">
                              {i.ref} · {i.status}
                            </p>
                            <p className="text-label-l text-text-primary">{i.title}</p>
                            <p className="text-caption text-text-tertiary">
                              Since {dt(i.startedAt)} · impact {i.impact}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </Panel>
                  ) : null}
                  {d.requests.length === 0 ? (
                    <Panel
                      title="Status requests"
                      description="Pause / resume / maintenance requests waiting for a second approver"
                      demo
                    >
                      <p className="text-body-s text-text-secondary">
                        None open. Every title accepts new bets unless a card says otherwise.
                      </p>
                    </Panel>
                  ) : (
                    d.requests.map((r) => (
                      <div key={r.approvalId} id={`request-${r.approvalId}`}>
                        <RequestCard
                          request={r}
                          onDecide={(decision) => setDecide({ request: r, decision })}
                          onWithdraw={() => setWithdraw(r)}
                        />
                      </div>
                    ))
                  )}
                  <Panel
                    title="Maintenance windows"
                    description="Approved windows (scheduled and in force)"
                    demo
                  >
                    {d.windows.length === 0 ? (
                      <p className="text-body-s text-text-secondary">No window scheduled.</p>
                    ) : (
                      <ul className="flex flex-col divide-y divide-border-subtle">
                        {d.windows.map((w) => (
                          <li
                            key={`${w.game.slug}-${w.active?.ref ?? w.upcoming?.ref}`}
                            className="flex flex-col gap-1 py-3 first:pt-0"
                          >
                            <p className="flex items-center gap-2 text-label-l text-text-primary">
                              <Hammer aria-hidden className="size-4 text-icon-muted" />
                              {w.game.name}
                            </p>
                            {w.active ? (
                              <p className="text-caption text-text-secondary">
                                {w.active.ref} · in force until {clockUtc(w.active.until)}
                                {w.active.message ? ` · “${w.active.message}”` : ''}
                              </p>
                            ) : null}
                            {w.upcoming ? (
                              <p className="text-caption text-text-secondary">
                                {w.upcoming.ref} · starts {dt(w.upcoming.startsAt)}
                                {w.upcoming.endsAt ? ` · ends ${clockUtc(w.upcoming.endsAt)}` : ''}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>
              </div>

              <OutcomesNote linkLabel="Read the public status page" href="/status">
                Status controls only decide whether a title accepts NEW bets. A bet already accepted
                keeps the terms it was placed under and settles from its committed seed (the VRF for
                Global Pool); no admin can cancel, void or re-run it, and none can decide a result.
              </OutcomesNote>

              {dialog ? (
                <StatusRequestDialog
                  data={d}
                  open
                  onOpenChange={(o) => !o && setDialog(null)}
                  initialGame={dialog.slug}
                  initialAction={dialog.action}
                />
              ) : null}
              {decide ? (
                <DecideDialog
                  request={decide.request}
                  decision={decide.decision}
                  open
                  onOpenChange={(o) => !o && setDecide(null)}
                />
              ) : null}
              {withdraw ? (
                <WithdrawDialog
                  request={withdraw}
                  open
                  onOpenChange={(o) => !o && setWithdraw(null)}
                />
              ) : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

function NoIcon() {
  return (
    <span
      aria-hidden
      className="inline-flex size-4 items-center justify-center rounded-full bg-status-danger-tint text-text-danger"
    >
      ×
    </span>
  );
}
