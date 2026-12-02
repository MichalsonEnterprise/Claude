'use client';

import {
  GAME_SETTING_LABEL,
  MAX_BLOCKED_REGIONS,
  diffGameSettings,
  normalizeGameSettings,
  validateGameSettings,
  type ConfigIssue,
  type GameSettings,
} from '@gp/shared/fair';
import {
  ArrowRight,
  ArrowRightLeft,
  CircleAlert,
  CircleCheck,
  Lock,
  PencilLine,
  Scale,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { useAdminSession } from '@/components/admin-a/session';
import {
  Panel,
  PageSkeleton,
  Pill,
  QueryView,
  RequesterNotice,
  requesterBlocksApproval,
} from '@/components/admin-b/primitives';
import { SCROLL_REGION_FOCUS, scrollRegionAttrs, useScrollRegion } from '@/components/ui/scroll-region';
import { adminWriteErrorMessage } from '@/components/admin-b/reason-logic';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Field, Input, Textarea } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import {
  useConfigPage,
  useProposeConfig,
  type Bounds,
  type ConfigHistoryRow,
  type ConfigPage,
  type RequestView,
} from '@/lib/api/admin-games';
import { ApiRequestError } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import {
  VERSION_STATE_LABEL,
  credits,
  dt,
  settingNote,
  settingValue,
  versionTrail,
} from './format';
import {
  ApprovalSteps,
  AuditHint,
  DecideDialog,
  EffectNote,
  ErrorBanner,
  FourEyesHint,
  GamesHeader,
  OutcomesNote,
  ReasonQuote,
  RequestFacts,
  RequestStatusPill,
  StatePill,
  WithdrawDialog,
} from './shared';

const DEFAULT_GAME = 'orbit-rush';

// ── comparison rows (pure, unit-tested) ───────────────────────────────────────────────────────

/**
 * Twenty-One: the configured limits are checked where a hand OPENS. A double, a split and insurance add stake without that check, and they
 * do not look at the pause, the not-offered flag or the global switch either (docs/GAMES.md 7.1; behaviour unchanged, an open owner
 * question — fx16 / verify4 power#3). Said next to the configuration so nobody reads the maximum as a cap on the hand.
 */
export const TWENTY_ONE_STAKE_TITLE = 'Limits apply to the opening stake';
export const TWENTY_ONE_STAKE_NOTE =
  'A double or a split adds stake to a hand that was already accepted without this check, so the configured maximum bounds the opening bet, not the whole hand. The player’s own loss limit and self-exclusion are still checked for every added stake.';

export type CheckKind = 'no_change' | 'in_bounds' | 'out_of_bounds';

export interface CompareRow {
  field: keyof GameSettings;
  label: string;
  note: string;
  current: string;
  proposed: string;
  changed: boolean;
  bounds: string;
  check: CheckKind;
}

/** Bounds text for a field ("0.10 – 1,000.00"). */
export function boundsText(field: keyof GameSettings, b: Bounds): string {
  if (field === 'minBet') return `${credits(b.minBet.min)} – ${credits(b.minBet.max)}`;
  if (field === 'maxBet') return `${credits(b.maxBet.min)} – ${credits(b.maxBet.max)}`;
  if (field === 'tableMax')
    return b.tableMax ? `${credits(b.tableMax.min)} – ${credits(b.tableMax.max)}` : '—';
  if (field === 'enabled') return 'Yes or No';
  return 'Country codes';
}

/** Current vs proposed per setting, each checked against the engine bounds (the API checks again). */
export function compareRows(
  slug: string,
  current: GameSettings,
  proposed: GameSettings,
  bounds: Bounds,
  perSpot: boolean,
): CompareRow[] {
  const issues = validateGameSettings(slug, proposed);
  const bad = new Set(issues.map((i) => i.field));
  const changed = new Set(diffGameSettings(current, proposed).map((c) => c.field));
  const fields: (keyof GameSettings)[] = [
    'minBet',
    'maxBet',
    ...(bounds.tableMax ? (['tableMax'] as const) : []),
    'enabled',
    'blockedRegions',
  ];
  return fields.map((field) => ({
    field,
    label:
      field === 'minBet' && perSpot
        ? 'Minimum bet per spot'
        : field === 'maxBet' && perSpot
          ? 'Maximum bet per spot'
          : GAME_SETTING_LABEL[field],
    note: settingNote(field, perSpot),
    current: settingValue(field, current[field]),
    proposed: settingValue(field, proposed[field]),
    changed: changed.has(field),
    bounds: boundsText(field, bounds),
    check: !changed.has(field) ? 'no_change' : bad.has(field) ? 'out_of_bounds' : 'in_bounds',
  }));
}

/** Parse "pt, DE ;PT" into sorted, unique, upper-case codes. */
export function parseRegions(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    ),
  ].sort();
}

function boundFields(b: Bounds): ('minBet' | 'maxBet' | 'tableMax')[] {
  return ['minBet', 'maxBet', ...(b.tableMax ? (['tableMax'] as const) : [])];
}

function CheckCell({ check }: { check: CheckKind }) {
  if (check === 'no_change')
    return <span className="text-caption text-text-tertiary">No change</span>;
  if (check === 'in_bounds')
    return (
      <Pill tone="success" icon={CircleCheck}>
        In bounds
      </Pill>
    );
  return (
    <Pill tone="danger" icon={CircleAlert}>
      Out of bounds
    </Pill>
  );
}

function SettingsTable({
  title,
  rows,
  subtitle,
  currentLabel,
  proposedLabel,
}: {
  title: string;
  subtitle: string;
  rows: CompareRow[];
  currentLabel: string;
  proposedLabel: string;
}) {
  // The table scrolls sideways below ~600 px: while it does, the wrapper is a focusable, named region (keyboard users).
  const { ref: scrollRef, overflowing } = useScrollRegion<HTMLDivElement>('x');
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-h4 text-text-primary">{title}</h2>
          <p className="text-caption text-text-tertiary">{subtitle}</p>
        </div>
        <DemoBadge size="s" />
      </div>
      <div
        ref={scrollRef}
        className={cn(
          'overflow-x-auto rounded-lg border border-border-subtle bg-surface-default',
          overflowing && SCROLL_REGION_FOCUS,
        )}
        {...scrollRegionAttrs(overflowing, { label: `${title} (scrolls sideways)` })}
      >
        <table className="w-full min-w-[560px] border-collapse text-body-s">
          <caption className="sr-only">{title}</caption>
          <thead className="bg-bg-secondary/60">
            <tr className="border-b border-border-subtle text-overline uppercase text-text-tertiary">
              <th scope="col" className="h-10 px-4 text-left">
                Setting
              </th>
              <th scope="col" className="h-10 px-3 text-right">
                {currentLabel}
              </th>
              <th scope="col" className="h-10 px-3 text-right">
                {proposedLabel}
              </th>
              <th scope="col" className="h-10 px-3 text-right">
                Bounds
              </th>
              <th scope="col" className="h-10 px-4 text-left">
                Check
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.field}
                className={cn(
                  'border-b border-border-subtle last:border-0',
                  r.changed && 'bg-status-success-tint/40',
                )}
              >
                <th scope="row" className="px-4 py-3 text-left font-normal">
                  <span className="block text-label-l text-text-primary">{r.label}</span>
                  <span className="block text-caption text-text-tertiary">{r.note}</span>
                </th>
                <td className="px-3 text-right tabular-nums text-text-primary">{r.current}</td>
                <td
                  className={cn(
                    'px-3 text-right tabular-nums',
                    r.changed ? 'text-text-brand' : 'text-text-secondary',
                  )}
                >
                  {r.changed ? <ArrowRight aria-hidden className="mr-1 inline size-3.5" /> : null}
                  {r.proposed}
                </td>
                <td className="px-3 text-right text-text-secondary tabular-nums">{r.bounds}</td>
                <td className="px-4">
                  <CheckCell check={r.check} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── pending request card ──────────────────────────────────────────────────────────────────────

function PendingCard({
  request,
  onWithdraw,
  onDecide,
}: {
  request: RequestView;
  onWithdraw: () => void;
  onDecide: (d: 'approve' | 'reject') => void;
}) {
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-mono-m">{request.ref ?? request.approvalRef}</span>
          <RequestStatusPill status={request.status} />
        </span>
      }
      demo
    >
      <div className="flex flex-col gap-4">
        <p className="text-h5 text-text-primary">{request.summary}</p>
        <ApprovalSteps status={request.status} />
        <RequestFacts request={request} />
        <ReasonQuote>{request.reason}</ReasonQuote>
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
          {request.yourRole === 'requester' ? (
            <Button variant="secondary" onClick={onWithdraw} className="flex-1">
              Withdraw request
            </Button>
          ) : null}
          {request.yourRole === 'can_decide' ? (
            <>
              <Button
                variant="primary"
                onClick={() => onDecide('approve')}
                disabled={requesterBlocksApproval(request.requesterState)}
                className="flex-1"
              >
                <ShieldCheck aria-hidden />
                Approve
              </Button>
              <Button variant="secondary" onClick={() => onDecide('reject')}>
                Reject
              </Button>
            </>
          ) : null}
        </div>
        <AuditHint />
      </div>
    </Panel>
  );
}

function VersionHistory({
  rows,
  showAll,
  onToggle,
}: {
  rows: ConfigHistoryRow[];
  showAll: boolean;
  onToggle: () => void;
}) {
  const shown = showAll ? rows : rows.slice(0, 4);
  return (
    <Panel
      title="Version history"
      description="Append-only — every version keeps its requester and approver"
      demo
    >
      {rows.length === 0 ? (
        <p className="text-body-s text-text-secondary">
          No admin version yet. The published engine limits are in force (v0).
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-border-subtle">
          {shown.map((v) => (
            <li key={v.version} className="flex items-start justify-between gap-3 py-3 first:pt-0">
              <div className="min-w-0">
                <p className="text-label-l text-text-primary">
                  <span
                    className={cn(
                      'mr-2',
                      v.state === 'in_force' ? 'text-text-brand' : 'text-text-secondary',
                    )}
                  >
                    v{v.version}
                  </span>
                  {v.summary}
                </p>
                <p className="text-caption text-text-tertiary">
                  {v.ref} ·{' '}
                  {v.effectiveFrom
                    ? `in force since ${dt(v.effectiveFrom)}`
                    : `requested ${dt(v.requestedAt)}`}
                </p>
                <p className="text-caption text-text-tertiary">
                  {versionTrail(v)}
                </p>
              </div>
              <Pill
                tone={
                  v.state === 'in_force'
                    ? 'success'
                    : v.state === 'proposed'
                      ? 'info'
                      : v.state === 'rejected'
                        ? 'danger'
                        : 'neutral'
                }
              >
                {VERSION_STATE_LABEL[v.state]}
              </Pill>
            </li>
          ))}
        </ol>
      )}
      {rows.length > 4 ? (
        <button
          type="button"
          onClick={onToggle}
          className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-primary outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-6"
        >
          {showAll ? 'Show fewer versions' : 'Show all versions'}
          <ArrowRight aria-hidden className="size-4" />
        </button>
      ) : null}
    </Panel>
  );
}

// ── the editor (propose a change) ─────────────────────────────────────────────────────────────

/**
 * The version a draft was STARTED from is pinned when the editor opens (verify2 truth#11). The request carries THAT version, so
 * a change another admin got approved meanwhile is answered by the API with STALE_BASE instead of being silently reverted,
 * and the editor says so as soon as its own data shows a newer version.
 */
export function draftIsStale(startedFromVersion: number, inForceVersion: number): boolean {
  return inForceVersion !== startedFromVersion;
}

/**
 * Re-bases a draft onto the settings now in force: every field the author CHANGED relative to the version the draft started
 * from keeps the author's value, every other field takes the new in-force value. Pure; the author sees the result in the
 * compare table before anything is sent.
 */
export function rebaseSettings(
  startedFrom: GameSettings,
  nowInForce: GameSettings,
  draft: GameSettings,
): GameSettings {
  const out = { ...normalizeGameSettings(nowInForce) } as Record<string, unknown>;
  for (const change of diffGameSettings(startedFrom, draft)) out[change.field] = change.to;
  return out as unknown as GameSettings;
}

/** "v4 came into force while you were editing — your draft was based on v3." */
export function staleDraftText(startedFrom: number, inForce: number): string {
  const v = (n: number) => (n === 0 ? 'the published rules (v0)' : `v${n}`);
  return `${v(inForce)} came into force while you were editing — your draft was based on ${v(startedFrom)}.`;
}

function issueMap(issues: readonly ConfigIssue[]): Partial<Record<keyof GameSettings, string>> {
  const out: Partial<Record<keyof GameSettings, string>> = {};
  for (const i of issues) out[i.field] ??= i.message;
  return out;
}

function Editor({
  data,
  onClose,
  onStale,
}: {
  data: ConfigPage;
  onClose: () => void;
  /** The API answered STALE_BASE: refresh the configuration so the banner can offer the rebase. */
  onStale?: () => void;
}) {
  const slug = data.game.slug;
  const perSpot = slug === 'pool-roulette';
  // What this draft was started from: pinned, never re-read from the live prop (a poll can bring a newer version in).
  const [base, setBase] = React.useState(() => ({
    version: data.inForce.version,
    ref: data.inForce.ref,
    settings: data.inForce.settings,
  }));
  const stale = draftIsStale(base.version, data.inForce.version);
  const [draft, setDraft] = React.useState<GameSettings>(data.inForce.settings);
  const [regionText, setRegionText] = React.useState(
    data.inForce.settings.blockedRegions.join(', '),
  );
  const [reason, setReason] = React.useState('');
  const [code, setCode] = React.useState('');
  const [touched, setTouched] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [serverIssues, setServerIssues] = React.useState<
    Partial<Record<keyof GameSettings, string>>
  >({});
  const [codeError, setCodeError] = React.useState<string | undefined>();
  const propose = useProposeConfig(slug);

  const regions = React.useMemo(() => parseRegions(regionText), [regionText]);
  const settings: GameSettings = { ...draft, blockedRegions: regions };
  const issues = validateGameSettings(slug, settings);
  const fieldErrors = { ...issueMap(issues), ...serverIssues };
  const changes = diffGameSettings(base.settings, settings);
  // While the draft is stale the table compares against what the draft was STARTED from (what the author meant to change),
  // not the newer in-force values the request would otherwise appear to revert.
  const rows = compareRows(slug, base.settings, settings, data.bounds, perSpot);
  const outOfBounds = issues.length;
  const reasonOk = reason.trim().length >= 5;
  const codeOk = /^\d{6}$/.test(code);
  const canSubmit =
    outOfBounds === 0 &&
    changes.length > 0 &&
    reasonOk &&
    codeOk &&
    !stale &&
    !propose.isPending;

  const rebase = () => {
    const next = rebaseSettings(base.settings, data.inForce.settings, settings);
    setBase({ version: data.inForce.version, ref: data.inForce.ref, settings: data.inForce.settings });
    setDraft(next);
    setRegionText(next.blockedRegions.join(', '));
    setServerIssues({});
    setServerError(null);
  };

  const set = (patch: Partial<GameSettings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setServerIssues({});
    setServerError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!canSubmit) return;
    setServerError(null);
    setCodeError(undefined);
    try {
      const res = await propose.mutateAsync({
        settings: { ...settings, tableMax: data.bounds.tableMax ? settings.tableMax : null },
        baseVersion: base.version,
        reason: reason.trim(),
        mfaCode: code,
      });
      toast({
        type: 'success',
        title: `${res.ref ?? res.approvalRef} sent for approval`,
        description: 'Nothing changes until a second admin approves it.',
      });
      onClose();
    } catch (err) {
      setCode('');
      if (err instanceof ApiRequestError) {
        const details = err.details as { issues?: ConfigIssue[]; reason?: string } | undefined;
        if (details?.reason === 'STALE_BASE') {
          // Another admin's change came into force while this draft was open: refresh, then offer the rebase.
          setServerError(err.message);
          onStale?.();
        } else if (err.code === 'VALIDATION_FAILED' && details?.issues)
          setServerIssues(issueMap(details.issues));
        else if (
          err.code === 'STEP_UP_REQUIRED' ||
          err.code === 'STEP_UP_LOCKED' ||
          err.code === 'UNAUTHENTICATED'
        )
          setCodeError(err.message);
        else setServerError(adminWriteErrorMessage(err));
      } else {
        // No answer (timeout / network drop): the request may have been recorded, so the text never says the request changed nothing.
        setServerError(adminWriteErrorMessage(err));
      }
    }
  };

  const shownErrors = touched ? fieldErrors : {};
  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-5">
      <Panel
        title={`Draft change · ${data.game.name}`}
        description={`Based on ${base.version === 0 ? 'the published engine limits (v0)' : `v${base.version} (${base.ref})`}. Nothing is applied until a second admin approves it.`}
        demo
      >
        <div className="flex flex-col gap-5">
          {outOfBounds > 0 ? (
            <ErrorBanner
              title={`${outOfBounds} value${outOfBounds === 1 ? ' is' : 's are'} outside the allowed bounds`}
            >
              Fix it to send this request — nothing has been sent.
            </ErrorBanner>
          ) : null}
          {serverError ? (
            <ErrorBanner title="The request was not accepted">{serverError}</ErrorBanner>
          ) : null}
          {stale ? (
            <div
              role="status"
              data-testid="stale-draft"
              className="flex flex-wrap items-center gap-3 rounded-md border border-border-subtle bg-status-warning-tint px-4 py-3 text-body-s text-text-primary"
            >
              <span className="min-w-0 flex-1">
                {staleDraftText(base.version, data.inForce.version)} Rebase puts your changes on top of the
                version now in force; nothing is sent until you submit.
              </span>
              <Button type="button" size="s" variant="secondary" onClick={rebase} className="max-tablet:min-h-11">
                Rebase onto v{data.inForce.version}
              </Button>
            </div>
          ) : null}

          <div className="grid gap-4 tablet:grid-cols-2">
            <Field
              label={perSpot ? 'Minimum bet per spot' : 'Minimum bet'}
              helper={`DEMO credits · bounds ${credits(data.bounds.minBet.min)} – ${credits(data.bounds.minBet.max)}`}
              error={shownErrors.minBet}
            >
              <Input
                inputMode="decimal"
                value={draft.minBet}
                onChange={(e) => set({ minBet: e.target.value })}
                aria-label={perSpot ? 'Minimum bet per spot' : 'Minimum bet'}
              />
            </Field>
            <Field
              label={perSpot ? 'Maximum bet per spot' : 'Maximum bet'}
              helper={`DEMO credits · bounds ${credits(data.bounds.maxBet.min)} – ${credits(data.bounds.maxBet.max)}`}
              error={shownErrors.maxBet}
            >
              <Input
                inputMode="decimal"
                value={draft.maxBet}
                onChange={(e) => set({ maxBet: e.target.value })}
                aria-label={perSpot ? 'Maximum bet per spot' : 'Maximum bet'}
              />
            </Field>
            {data.bounds.tableMax ? (
              <Field
                label="Table maximum per spin"
                helper={`DEMO credits · bounds ${credits(data.bounds.tableMax.min)} – ${credits(data.bounds.tableMax.max)}`}
                error={shownErrors.tableMax}
              >
                <Input
                  inputMode="decimal"
                  value={draft.tableMax ?? ''}
                  onChange={(e) => set({ tableMax: e.target.value })}
                  aria-label="Table maximum per spin"
                />
              </Field>
            ) : null}
            <Field
              label="Switched off in regions"
              helper={`Two-letter codes, e.g. PT, DE · at most ${MAX_BLOCKED_REGIONS}. This only adds regions on top of Compliance's rules.`}
              error={shownErrors.blockedRegions}
            >
              <Input
                value={regionText}
                onChange={(e) => {
                  setRegionText(e.target.value);
                  setServerIssues({});
                }}
                aria-label="Regions where this title is switched off"
                placeholder="None"
              />
            </Field>
          </div>

          <div className="flex min-h-11 items-center justify-between gap-4 rounded-md border border-border-subtle bg-bg-secondary px-4 py-3">
            <span className="flex flex-col">
              <span className="text-label-l text-text-primary">Offered to players</span>
              <span className="text-caption text-text-tertiary">
                Off = hidden from the lobby and refuses new bets (open rounds can be finished).
              </span>
            </span>
            <Switch
              checked={draft.enabled}
              onCheckedChange={(v) => set({ enabled: v })}
              aria-label="Offered to players"
            />
          </div>

          <SettingsTable
            title="What would change"
            subtitle="Current vs proposed, each value checked against the engine bounds"
            rows={rows}
            currentLabel="Current"
            proposedLabel="Proposed"
          />

          <div className="flex flex-col gap-4 border-t border-border-subtle pt-4">
            <h3 className="text-overline uppercase text-text-tertiary">
              Reason &amp; confirmation
            </h3>
            <Field
              label="Reason (required · shown to the approver and kept in the audit log)"
              helper="Never share passwords, seed phrases or 2FA codes."
              error={touched && !reasonOk ? 'Write at least 5 characters.' : undefined}
              labelAside={
                <span className="text-caption text-text-tertiary tabular-nums">
                  {reason.length} / 500
                </span>
              }
            >
              <Textarea
                rows={4}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why does this limit change? What did you check?"
              />
            </Field>
            <Field
              label="Confirm with 2FA"
              helper="Enter the 6-digit code from your authenticator app to submit."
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
          </div>

          <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 tablet:flex-row tablet:items-center tablet:justify-between">
            <p className="text-caption text-text-tertiary">
              Submit stays disabled until every value is within bounds, something changed, a reason
              is given and 2FA is confirmed.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={propose.isPending}
                className="max-tablet:flex-1"
              >
                Discard draft
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={propose.isPending}
                disabled={!canSubmit}
                className="max-tablet:flex-1"
              >
                <Send aria-hidden />
                Submit for approval
              </Button>
            </div>
          </div>
        </div>
      </Panel>
    </form>
  );
}

function AfterSubmit({ ttlHours }: { ttlHours: number }) {
  const steps = [
    ['You submit with a reason + 2FA', 'Creates the next version and an audit entry'],
    ['A second admin approves', 'Compliance or Super Admin — never the requester'],
    ['Applies to bets placed after approval', 'Bets and rounds already accepted keep their limits'],
    ['Live as the next version', 'The old version stays readable; rolling back = a new request'],
  ];
  return (
    <Panel
      title="What happens after you submit"
      description={`Four-eyes rule for every configuration change · a request not decided within ${ttlHours} h expires and changes nothing`}
    >
      <ol className="flex flex-col gap-3">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border-default text-label-s text-text-secondary">
              {i + 1}
            </span>
            <span>
              <span className="block text-label-l text-text-primary">{t}</span>
              <span className="block text-caption text-text-tertiary">{d}</span>
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

// ── page ──────────────────────────────────────────────────────────────────────────────────────

export function ConfigurationPage() {
  const router = useRouter();
  const params = useSearchParams();
  const slug = params.get('game') ?? DEFAULT_GAME;
  const query = useConfigPage(slug);
  const { can } = useAdminSession();
  const [editing, setEditing] = React.useState(false);
  const [decide, setDecide] = React.useState<{
    request: RequestView;
    decision: 'approve' | 'reject';
  } | null>(null);
  const [withdraw, setWithdraw] = React.useState<RequestView | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const [compare, setCompare] = React.useState<string>('default');
  React.useEffect(() => {
    setEditing(false);
    setCompare('default');
  }, [slug]);

  const pickGame = (next: string) => router.replace(`/admin/games/config?game=${next}`);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <QueryView
        query={query}
        skeleton={
          <>
            <GamesHeader crumb="Configuration" title="Configuration" />
            <PageSkeleton tiles={2} rows={6} />
          </>
        }
      >
        {(d) => {
          const perSpot = d.game.slug === 'pool-roulette';
          const versions = [
            {
              key: 'v0',
              version: 0,
              ref: 'published',
              settings: d.defaults,
              label: 'v0 · published rules',
            },
            ...[...d.history]
              .filter(
                (h) => h.state === 'in_force' || h.state === 'superseded' || h.state === 'proposed',
              )
              .sort((a, b) => a.version - b.version)
              .map((h) => ({
                key: `v${h.version}`,
                version: h.version,
                ref: h.ref,
                settings: h.settings,
                label: `v${h.version} · ${h.ref}`,
              })),
          ];
          const pairs = versions
            .slice(1)
            .map((v, i) => ({ id: `${versions[i]!.key}:${v.key}`, from: versions[i]!, to: v }));
          const defaultPair = d.pending
            ? pairs.find((p) => p.to.version === d.pending!.version)
            : pairs.find((p) => p.to.version === d.inForce.version);
          const chosen = compare === 'default' ? defaultPair : pairs.find((p) => p.id === compare);
          const from = chosen?.from.settings ?? d.inForce.settings;
          const to = chosen?.to.settings ?? d.inForce.settings;
          const rows = compareRows(d.game.slug, from, to, d.bounds, perSpot);
          const fromLabel = chosen
            ? `Current = ${chosen.from.key}`
            : `In force = ${d.inForce.version === 0 ? 'v0' : `v${d.inForce.version}`}`;
          const toLabel = chosen ? `Proposed = ${chosen.to.key}` : 'No comparison';
          const canEdit = can('games.configure') && d.canPropose && d.game.slug !== '';
          const title = `${d.game.name} configuration`;
          return (
            <>
              <GamesHeader
                crumb="Configuration"
                title={editing ? `${d.game.name} configuration` : title}
                badges={<StatePill state={d.status.state === 'live' ? 'live' : d.status.state} />}
                description={
                  editing
                    ? `You are drafting a change for ${d.game.name} (in force: ${d.inForce.version === 0 ? 'published rules' : `v${d.inForce.version}`}). Every value is checked against the engine bounds before it can be sent to a second approver; it applies to bets placed after approval.`
                    : `Limits for ${d.game.name}. Values must stay inside the engine's published bounds, every change is versioned, needs a second approver and applies to bets placed after approval. The engine’s published game maths is read-only.`
                }
                actions={
                  editing ? undefined : (
                    <>
                      {/* A game with no admin version has nothing to compare: the button says so instead of doing nothing. */}
                      <Button
                        variant="secondary"
                        disabled={pairs.length === 0}
                        onClick={() => document.getElementById('compare-select')?.focus()}
                      >
                        <ArrowRightLeft aria-hidden />
                        {pairs.length === 0 ? 'No earlier version' : 'Compare versions'}
                      </Button>
                      <Button
                        variant="primary"
                        disabled={!canEdit}
                        onClick={() => setEditing(true)}
                        aria-describedby={!canEdit ? 'propose-hint' : undefined}
                      >
                        <PencilLine aria-hidden />
                        Propose change
                      </Button>
                    </>
                  )
                }
              />

              {d.game.slug === 'twenty-one' ? (
                <Alert type="info" title={TWENTY_ONE_STAKE_TITLE} data-testid="twenty-one-opening-stake-note">
                  {TWENTY_ONE_STAKE_NOTE}
                </Alert>
              ) : null}

              {!editing ? (
                <div className="flex flex-col gap-4 laptop:flex-row laptop:items-end">
                  <Field label="Game" className="laptop:w-[320px]">
                    <Select value={d.game.slug} onValueChange={pickGame}>
                      <SelectTrigger aria-label="Game">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {d.games.map((g) => (
                          <SelectItem key={g.slug} value={g.slug}>
                            {g.name} — {g.category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Compare" className="laptop:w-[300px]">
                    <Select
                      value={chosen ? compare : ''}
                      onValueChange={setCompare}
                      disabled={pairs.length === 0}
                    >
                      <SelectTrigger id="compare-select" aria-label="Compare versions">
                        <SelectValue
                          placeholder={
                            pairs.length === 0 ? 'No earlier version' : 'Choose versions'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {defaultPair ? (
                          <SelectItem value="default">{`${defaultPair.from.key} ↔ ${defaultPair.to.key}${defaultPair.to.ref ? ` (${defaultPair.to.ref})` : ''}`}</SelectItem>
                        ) : null}
                        {pairs
                          .filter((p) => p.id !== defaultPair?.id)
                          .map((p) => (
                            <SelectItem
                              key={p.id}
                              value={p.id}
                            >{`${p.from.key} ↔ ${p.to.key} (${p.to.ref})`}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <p id="propose-hint" className="flex-1 text-caption text-text-tertiary">
                    {d.proposeBlockedReason
                      ? `${d.proposeBlockedReason}${d.pending ? ` Propose change unlocks when ${d.pending.ref ?? d.pending.approvalRef} closes.` : ''}`
                      : 'One open change request per game. Your request needs a second approver and applies to bets placed after approval.'}
                  </p>
                </div>
              ) : null}

              <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,1fr)_380px]">
                <div className="flex min-w-0 flex-col gap-5">
                  {editing ? (
                    <Editor data={d} onClose={() => setEditing(false)} onStale={() => void query.refetch()} />
                  ) : (
                    <>
                      <SettingsTable
                        title={
                          perSpot
                            ? 'Bet limits (DEMO credits, per spot)'
                            : 'Bet limits (DEMO credits)'
                        }
                        subtitle={`${fromLabel} · ${toLabel} · bounds = the engine's published limits`}
                        rows={rows}
                        currentLabel="Current"
                        proposedLabel="Proposed"
                      />
                      {d.timing.length > 0 ? (
                        <section aria-label="Round timing" className="flex flex-col gap-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h2 className="text-h4 text-text-primary">Round timing</h2>
                              <p className="text-caption text-text-tertiary">
                                Fixed by the engine’s published rules — shown for reference,
                                not configurable
                              </p>
                            </div>
                            <DemoBadge size="s" />
                          </div>
                          <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface-default">
                            {d.timing.map((t) => (
                              <li
                                key={t.label}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                <span>
                                  <span className="block text-label-l text-text-primary">
                                    {t.label}
                                  </span>
                                  <span className="block text-caption text-text-tertiary">
                                    {t.note}
                                  </span>
                                </span>
                                <span className="flex items-center gap-2 tabular-nums text-text-primary">
                                  {t.value}
                                  <Lock
                                    aria-label="read-only"
                                    className="size-3.5 text-icon-muted"
                                  />
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ) : null}
                      <Panel
                        title="Published game maths · read-only"
                        description="Changing these needs a new game build and a new rules version — it cannot be done from the admin panel."
                        icon={Lock}
                      >
                        <dl>
                          {d.fixed.map((f) => (
                            <div
                              key={f.label}
                              className="flex items-start justify-between gap-4 border-b border-border-subtle py-2.5 last:border-0"
                            >
                              <dt className="text-body-s text-text-secondary">{f.label}</dt>
                              <dd className="flex min-w-0 items-center gap-2 text-right text-body-s-strong text-text-primary">
                                <span className="min-w-0">{f.value}</span>
                                <Lock
                                  aria-label="read-only"
                                  className="size-3.5 shrink-0 text-icon-muted"
                                />
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </Panel>
                      <Panel
                        title="Availability · inherited from Compliance"
                        description="Region and self-exclusion rules are enforced before a bet is accepted."
                      >
                        <dl>
                          {[
                            ['Permitted jurisdictions', 'Set by Compliance — not editable here'],
                            [
                              'Restricted regions',
                              `${d.availability.complianceBlockedCountries} blocked by rule · geo-check on every bet`,
                            ],
                            ['Self-excluded / cooling-off players', 'Blocked automatically'],
                          ].map(([k, v]) => (
                            <div
                              key={k}
                              className="flex items-start justify-between gap-4 border-b border-border-subtle py-2.5 last:border-0"
                            >
                              <dt className="text-body-s text-text-secondary">{k}</dt>
                              <dd className="text-right text-body-s-strong text-text-primary">
                                {v}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <p className="mt-2 text-caption text-text-tertiary">
                          {d.availability.note}
                        </p>
                      </Panel>
                    </>
                  )}
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                  {editing ? (
                    <>
                      <Panel
                        title={`Engine bounds · ${d.game.name}`}
                        description="The engine's published limits — a version can only stay inside them"
                        icon={Scale}
                      >
                        <dl>
                          {boundFields(d.bounds).map((f) => (
                            <div
                              key={f}
                              className="flex items-center justify-between gap-3 border-b border-border-subtle py-2.5 last:border-0"
                            >
                              <dt className="text-body-s text-text-secondary">
                                {GAME_SETTING_LABEL[f]}
                                {perSpot && f !== 'tableMax' ? ' per spot' : ''}
                              </dt>
                              <dd className="tabular-nums text-body-s-strong text-text-primary">
                                {boundsText(f, d.bounds)}
                              </dd>
                            </div>
                          ))}
                          <div className="flex items-start justify-between gap-3 py-2.5">
                            <dt className="shrink-0 text-body-s text-text-secondary">
                              House edge / RTP (published)
                            </dt>
                            <dd className="flex min-w-0 items-start justify-end gap-2 text-right text-body-s-strong text-text-primary">
                              <span className="min-w-0">{d.fixed[0]?.value ?? '—'}</span>
                              <Lock
                                aria-label="read-only"
                                className="mt-0.5 size-3.5 shrink-0 text-icon-muted"
                              />
                            </dd>
                          </div>
                        </dl>
                      </Panel>
                      <AfterSubmit ttlHours={d.limits.requestTtlHours} />
                    </>
                  ) : d.pending ? (
                    <PendingCard
                      request={d.pending}
                      onWithdraw={() => setWithdraw(d.pending)}
                      onDecide={(decision) => setDecide({ request: d.pending!, decision })}
                    />
                  ) : (
                    <Panel
                      title="No open change request"
                      description="The values in force are the ones shown. Propose a change to start a four-eyes request."
                      demo
                    >
                      <FourEyesHint>
                        Eligible second approvers:{' '}
                        {d.eligibleApprovers.length
                          ? d.eligibleApprovers.map((a) => a.name).join(', ')
                          : 'none other than you'}
                        .
                      </FourEyesHint>
                    </Panel>
                  )}
                  {!editing ? (
                    <VersionHistory
                      rows={d.history}
                      showAll={showAll}
                      onToggle={() => setShowAll((v) => !v)}
                    />
                  ) : null}
                  <Panel
                    title="Other open requests"
                    description="One open request per game — these games are locked for new drafts"
                  >
                    {d.otherOpen.length === 0 ? (
                      <p className="text-body-s text-text-secondary">
                        No other game has a request waiting.
                      </p>
                    ) : (
                      <ul className="flex flex-col divide-y divide-border-subtle">
                        {d.otherOpen.map((r) => (
                          <li
                            key={r.approvalId}
                            className="flex items-start justify-between gap-3 py-3 first:pt-0"
                          >
                            <button
                              type="button"
                              onClick={() => pickGame(r.game.slug)}
                              className="min-w-0 text-left outline-none focus-visible:shadow-focus-ring"
                            >
                              <span className="block font-mono text-mono-s text-text-secondary">
                                {r.ref ?? r.approvalRef}
                              </span>
                              <span className="block text-label-l text-text-primary">
                                {r.game.name} · {r.summary}
                              </span>
                              <span className="block text-caption text-text-tertiary">
                                Awaiting approver · {r.requestedBy.name}
                              </span>
                            </button>
                            <RequestStatusPill status={r.status} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>
              </div>

              <OutcomesNote linkLabel="How four-eyes approval works" href="/admin/approvals">
                Configuration only covers stake limits, whether a title is offered and the regions
                it is switched off in. Results come from the engine (committed server seed
                + client seed + nonce, or the crash hash chain), committed before betting opens. No
                setting on this page can change, delay or replay a result, and no admin can approve
                their own change.
              </OutcomesNote>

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
