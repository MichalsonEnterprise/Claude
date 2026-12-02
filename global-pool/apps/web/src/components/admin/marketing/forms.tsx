'use client';

import {
  ANNOUNCEMENT_TYPES,
  ANNOUNCEMENT_TYPE_LABEL,
  BANNER_PLACEMENTS,
  BANNER_PLACEMENT_LABEL,
  CMS_CATEGORIES,
  CMS_CATEGORY_LABEL,
  LOBBY_HERO_SLOTS,
  MARKETING_CONTENT_SCHEMAS,
  ANNOUNCEMENT_LINK_HELP,
  MARKETING_SEGMENTS,
  MARKETING_SEGMENT_LABEL,
  PROGRAMME_LABEL,
  PROMOTION_PROGRAMMES,
  NOTIFICATION_VARIABLES,
  publicTextFields,
  type MarketingFinding,
  type MarketingKind,
} from '@gp/shared/schemas';
import { REFERRAL_CHANNELS, REFERRAL_CHANNEL_LABEL } from '@gp/shared/referrals';
import { Type } from 'lucide-react';
import * as React from 'react';

import { Field, Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SwitchField } from '@/components/ui/switch';
import { ApiRequestError } from '@/lib/api/client';

import { fieldLabel } from './diff';

export type Content = Record<string, unknown>;

// ── dot-path access ───────────────────────────────────────────────────────────────────────────

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Content)[k] : undefined), obj);
}
export function setPath(obj: Content, path: string, value: unknown): Content {
  const [head, ...rest] = path.split('.');
  if (!head) return obj;
  if (rest.length === 0) return { ...obj, [head]: value };
  const child = (obj[head] && typeof obj[head] === 'object' ? obj[head] : {}) as Content;
  return { ...obj, [head]: setPath(child, rest.join('.'), value) };
}

/** ISO (UTC) ⇄ the value of an `<input type="datetime-local">` interpreted as UTC. */
export const isoToInput = (iso: unknown): string => (typeof iso === 'string' && iso ? iso.slice(0, 16) : '');
export const inputToIso = (v: string): string | null => (v ? `${v.slice(0, 16)}:00.000Z` : null);

// ── defaults ──────────────────────────────────────────────────────────────────────────────────

const TRIO = { showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms' } as const;
const NO_SCHEDULE = { startsAt: null, endsAt: null };

/** A blank, VALID-shaped draft for a kind (the author fills the copy; the compliance trio starts visible). */
export function defaultContent(kind: MarketingKind): Content {
  switch (kind) {
    case 'banner':
      return { name: '', placement: 'lobby_side', slot: null, eyebrow: null, headline: '', body: null, ctaLabel: 'See details', ctaHref: '/promotions', linkedPromotionRef: '', ...TRIO, countdown: 'none', audience: 'members', schedule: { ...NO_SCHEDULE } };
    case 'promotion':
      // NO programme is pre-selected (verify3 truth#14): the author chooses which programme the offer promotes.
      return { programme: '', headline: '', body: '', ctaLabel: 'See how it works', ctaHref: '/promotions', ...TRIO, countdown: 'none', audience: 'members', schedule: { ...NO_SCHEDULE } };
    case 'announcement':
      return { type: 'info', title: '', message: '', statusHref: null, schedule: { ...NO_SCHEDULE }, channels: { siteBanner: true, inApp: false } };
    case 'notification':
      return { name: '', category: 'marketing', title: '', body: '', ctaLabel: null, ctaHref: null, audience: 'opted_in_members', sendAt: null, ...TRIO };
    case 'referral_campaign':
      return { name: '', headline: '', body: '', shareChannel: 'all', schedule: { ...NO_SCHEDULE }, ...TRIO, termsHref: '/affiliates' };
    case 'cms_page':
      return { category: 'help', path: '/help/', linkedPromotionRef: null, translations: { en: { title: '', body: '' }, pt: null }, ...TRIO };
  }
}

// ── field specs ───────────────────────────────────────────────────────────────────────────────

export type FieldSpec =
  | { kind: 'text' | 'textarea'; path: string; label: string; help?: string; rows?: number; nullable?: boolean; placeholder?: string; plain?: boolean }
  | { kind: 'select'; path: string; label: string; help?: string; options: { value: string; label: string }[]; nullable?: boolean; numeric?: boolean }
  | { kind: 'datetime'; path: string; label: string; help?: string }
  | { kind: 'switch'; path: string; label: string; help?: string };

const opts = <T extends string>(values: readonly T[], labels: Record<string, string>) => values.map((v) => ({ value: v, label: labels[v] ?? v }));
const segmentOptions = opts(MARKETING_SEGMENTS, MARKETING_SEGMENT_LABEL);
const trio = (what: string): FieldSpec[] => [
  { kind: 'switch', path: 'showAgeBadge', label: '18+ badge visible', help: `Required on every ${what}.` },
  { kind: 'switch', path: 'showTermsLink', label: '“Terms apply” link visible', help: 'Required: the full terms sit next to the call to action.' },
  { kind: 'text', path: 'termsHref', label: 'Terms link (path on this site)', placeholder: '/promotions/terms' },
];
const SCHEDULE_HELP = 'UTC. Leave the start empty to start at approval and the end empty for ongoing.';

/**
 * The rule every free text of every marketing kind is checked against (fx16, verify4 security#0), said where the text is typed: the
 * schema refuses it on save, the automated check `public_text` blocks approval and the server refuses to submit it. A path on this
 * site (call-to-action, terms, status link, CMS URL) is a link field, not text, and is not part of the rule.
 */
export const PLAIN_TEXT_RULE = 'Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.';
/**
 * The honest limit of the automatic check (fx19, verify5 security#4): a word list and a few shapes catch the common lures, not every
 * variant. The reviewer is the control. Kept NEXT TO the rule wherever the whole rule is said, so the check is never read as a promise.
 */
export const PLAIN_TEXT_LIMIT = 'A reviewer reads every item; the automatic check is a first filter, not a guarantee.';
/** The two sentences together, as printed above every marketing form. */
export const PLAIN_TEXT_NOTICE = `${PLAIN_TEXT_RULE} ${PLAIN_TEXT_LIMIT}`;
/** A CMS page body is plain text with two placeholders; there is no markup, no link syntax and no formatting toolbar to offer. */
export const CMS_TOKEN_HELP = 'The only placeholders: {key_terms_block} renders the linked promotion’s terms · {rg_link} the responsible-gaming link.';
/** A free-text field: the plain-text rule is its help (a long text says all of it; a one-line input says it short). */
const plain = (f: Extract<FieldSpec, { kind: 'text' | 'textarea' }>): FieldSpec => {
  const rule = f.kind === 'textarea' ? PLAIN_TEXT_RULE : 'Plain text only.';
  return { ...f, plain: true, help: f.help ? `${f.help} ${rule}` : rule };
};

export interface FormContext {
  /** Promotions a banner / page can link to: `PR-0001 · Weekly cashback`. */
  promotions: { value: string; label: string }[];
}

export function fieldsFor(kind: MarketingKind, content: Content, ctx: FormContext): FieldSpec[] {
  const promoSelect: FieldSpec = { kind: 'select', path: 'linkedPromotionRef', label: 'Linked promotion', options: ctx.promotions, help: 'Required: the banner shows this promotion’s key terms and can only go live while the promotion is approved.' };
  switch (kind) {
    case 'banner':
      return [
        plain({ kind: 'text', path: 'name', label: 'Name (internal)' }),
        { kind: 'select', path: 'placement', label: 'Placement', options: opts(BANNER_PLACEMENTS, BANNER_PLACEMENT_LABEL) },
        ...(content.placement === 'lobby_hero'
          ? ([{ kind: 'select', path: 'slot', label: 'Lobby hero slot', numeric: true, options: Array.from({ length: LOBBY_HERO_SLOTS }, (_, i) => ({ value: String(i + 1), label: `Slot ${i + 1}` })) }] as FieldSpec[])
          : []),
        plain({ kind: 'text', path: 'eyebrow', label: 'Eyebrow', nullable: true }),
        plain({ kind: 'text', path: 'headline', label: 'Headline' }),
        plain({ kind: 'textarea', path: 'body', label: 'Body', nullable: true, rows: 3 }),
        plain({ kind: 'text', path: 'ctaLabel', label: 'Call to action' }),
        { kind: 'text', path: 'ctaHref', label: 'Call-to-action link (path on this site)', placeholder: '/promotions/rakeback' },
        promoSelect,
        { kind: 'select', path: 'countdown', label: 'Countdown', options: [{ value: 'none', label: 'None' }, { value: 'promotion_end', label: 'To the promotion’s real end time' }], help: 'A countdown exists only for a real end time — never a looping timer.' },
        { kind: 'select', path: 'audience', label: 'Audience', options: segmentOptions, help: 'Self-excluded, cooling-off, restricted-region and under-18 players are always excluded by the system.' },
        { kind: 'datetime', path: 'schedule.startsAt', label: 'Starts (UTC)', help: SCHEDULE_HELP },
        { kind: 'datetime', path: 'schedule.endsAt', label: 'Ends (UTC)' },
        ...trio('banner'),
      ];
    case 'promotion':
      return [
        { kind: 'select', path: 'programme', label: 'Programme', options: opts(PROMOTION_PROGRAMMES, PROGRAMME_LABEL), help: 'The programme decides the key terms — they are shown below and cannot be typed.' },
        plain({ kind: 'text', path: 'headline', label: 'Headline' }),
        plain({ kind: 'textarea', path: 'body', label: 'Body', rows: 4 }),
        plain({ kind: 'text', path: 'ctaLabel', label: 'Call to action', nullable: true }),
        { kind: 'text', path: 'ctaHref', label: 'Call-to-action link (path on this site)', nullable: true, placeholder: '/promotions/rakeback' },
        { kind: 'select', path: 'countdown', label: 'Countdown', options: [{ value: 'none', label: 'None' }, { value: 'schedule', label: 'To the real end time of the schedule' }], help: 'A countdown needs an end time below — never a looping timer.' },
        { kind: 'select', path: 'audience', label: 'Audience', options: segmentOptions },
        { kind: 'datetime', path: 'schedule.startsAt', label: 'Starts (UTC)', help: SCHEDULE_HELP },
        { kind: 'datetime', path: 'schedule.endsAt', label: 'Ends (UTC)' },
        ...trio('offer'),
      ];
    case 'announcement':
      return [
        { kind: 'select', path: 'type', label: 'Type', options: opts(ANNOUNCEMENT_TYPES, ANNOUNCEMENT_TYPE_LABEL) },
        plain({ kind: 'text', path: 'title', label: 'Title' }),
        plain({ kind: 'textarea', path: 'message', label: 'Message', rows: 5, help: 'Plain language — no offers, calls to play or deposit, or bonus wording in a service notice (a look-alike spelling is read as the word it imitates).' }),
        { kind: 'text', path: 'statusHref', label: 'More-information link (informational page)', nullable: true, placeholder: '/status', help: ANNOUNCEMENT_LINK_HELP },
        { kind: 'datetime', path: 'schedule.startsAt', label: 'Show from (UTC)', help: SCHEDULE_HELP },
        { kind: 'datetime', path: 'schedule.endsAt', label: 'Show until (UTC)' },
        { kind: 'switch', path: 'channels.siteBanner', label: 'Site banner', help: 'All pages, below the top bar.' },
        { kind: 'switch', path: 'channels.inApp', label: 'In-app notification', help: 'Maintenance, warning and regulatory notices reach every active account once, self-excluded players included. An info notice reaches only opted-in players who are not self-excluded or cooling off. Email and push are not connected in this build.' },
      ];
    case 'notification':
      return [
        plain({ kind: 'text', path: 'name', label: 'Campaign name (internal)' }),
        plain({ kind: 'text', path: 'title', label: 'Title', help: `Variables, filled from live data: ${NOTIFICATION_VARIABLES.map((v) => `{${v}}`).join(' ')}` }),
        plain({ kind: 'textarea', path: 'body', label: 'Message', rows: 4 }),
        plain({ kind: 'text', path: 'ctaLabel', label: 'Call to action', nullable: true }),
        { kind: 'text', path: 'ctaHref', label: 'Call-to-action link (path on this site)', nullable: true, placeholder: '/pool' },
        { kind: 'select', path: 'audience', label: 'Audience (opted-in players only)', options: segmentOptions, help: 'Marketing reaches only players with a recorded opt-in who are not self-excluded or on a break.' },
        { kind: 'datetime', path: 'sendAt', label: 'Send at (UTC)', help: 'Empty = right after approval. One send: players who opt in later do not receive it.' },
        ...trio('message'),
      ];
    case 'referral_campaign':
      return [
        plain({ kind: 'text', path: 'name', label: 'Campaign name' }),
        plain({ kind: 'text', path: 'headline', label: 'Headline' }),
        plain({ kind: 'textarea', path: 'body', label: 'Body', rows: 4, help: 'The standard programme only — a campaign adds no extra reward and changes no rate.' }),
        { kind: 'select', path: 'shareChannel', label: 'Share channel tracked', options: [{ value: 'all', label: 'All channels' }, ...REFERRAL_CHANNELS.map((c) => ({ value: c, label: REFERRAL_CHANNEL_LABEL[c] }))] },
        { kind: 'datetime', path: 'schedule.startsAt', label: 'Window starts (UTC)', help: SCHEDULE_HELP },
        { kind: 'datetime', path: 'schedule.endsAt', label: 'Window ends (UTC)' },
        ...trio('campaign'),
      ];
    case 'cms_page':
      return [
        { kind: 'select', path: 'category', label: 'Category', options: opts(CMS_CATEGORIES, CMS_CATEGORY_LABEL) },
        { kind: 'text', path: 'path', label: 'URL (path on this site)', placeholder: '/promotions/daily-rewards' },
        promoSelect,
        plain({ kind: 'text', path: 'translations.en.title', label: 'Page title (English)' }),
        plain({ kind: 'textarea', path: 'translations.en.body', label: 'Body (English)', rows: 10, help: CMS_TOKEN_HELP }),
        ...(content.translations && (content.translations as Content).pt
          ? ([
              plain({ kind: 'text', path: 'translations.pt.title', label: 'Page title (Português)' }),
              plain({ kind: 'textarea', path: 'translations.pt.body', label: 'Body (Português)', rows: 10, help: CMS_TOKEN_HELP }),
            ] as FieldSpec[])
          : []),
        ...trio('page about an offer'),
      ];
  }
}

// ── validation (the same zod schema the API uses) ─────────────────────────────────────────────

/** Field-path → message, from the shared content schema. Empty = the shape is valid (the API still runs the compliance checks). */
export function validateContent(kind: MarketingKind, content: Content): Record<string, string> {
  const res = MARKETING_CONTENT_SCHEMAS[kind].safeParse(content);
  if (res.success) return {};
  const out: Record<string, string> = {};
  for (const i of res.error.issues) {
    const path = i.path.join('.');
    if (!(path in out)) out[path] = i.message;
  }
  return out;
}

/**
 * The errors a click on Create / Save put on the form, re-checked after an edit: a field that was flagged and is valid now loses its
 * error at once (it used to stay red until the next click, next to a live check that already said "fine"); a field that is still
 * invalid keeps the current sentence.
 */
export function revalidateShown(kind: MarketingKind, content: Content, shown: Record<string, string>): Record<string, string> {
  const keys = Object.keys(shown);
  if (keys.length === 0) return shown;
  const now = validateContent(kind, content);
  return Object.fromEntries(keys.filter((k) => k in now).map((k) => [k, now[k]!]));
}

/**
 * The plain-text problem of every free-text field that holds text RIGHT NOW, by field path ("Links are not allowed in marketing text"):
 * the same sentences the API answers with (the schema's own refinement), shown next to the field while the author types. An empty
 * field is not a problem here ("Required" is said when the draft is saved). It never disables a button: the server decides.
 */
export function liveTextProblems(kind: MarketingKind, content: Content): Record<string, string> {
  const all = validateContent(kind, content);
  const out: Record<string, string> = {};
  for (const f of publicTextFields(kind, content)) {
    const message = all[f.field];
    if (message) out[f.field] = message;
  }
  return out;
}

/**
 * The blocking `public_text` findings the SERVER found in the saved version (M6 check, re-run on every read), by form field, for a field
 * that still holds the saved text: once the author edits it, the live check speaks for the new text. The finding's detail starts with
 * the field's own label ("Message — Links are not allowed …"): beside the field that label is dropped.
 */
export function textFindingsByField(findings: readonly MarketingFinding[], saved: Content, current: Content): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of findings) {
    if (f.check !== 'public_text' || !f.blocking || f.field in out) continue;
    if (getPath(current, f.field) !== getPath(saved, f.field)) continue;
    const label = `${fieldLabel(f.field)} — `;
    out[f.field] = `Blocking finding · ${f.title}: ${f.detail.startsWith(label) ? f.detail.slice(label.length) : f.detail}`;
  }
  return out;
}

/** Field → sentence of a refusal the API gave for the text itself (400 `VALIDATION_FAILED` on save / create, 400 `PUBLIC_TEXT` on submit). */
export function serverFieldErrors(err: unknown): Record<string, string> {
  const details = (err instanceof ApiRequestError ? err.details : undefined) ?? {};
  const issues = Array.isArray(details.issues) ? (details.issues as { field?: unknown; message?: unknown }[]) : [];
  const out: Record<string, string> = {};
  for (const i of issues) {
    if (typeof i.field === 'string' && typeof i.message === 'string' && i.field && !(i.field in out)) out[i.field] = i.message;
  }
  return out;
}

/**
 * What the text fields say about themselves while a draft is edited: the live check of the text typed now, the refusal the API gave
 * for the text that was sent (`remember`, shown only while the field still holds that text), nothing else. Merge order for the form:
 * `{ ...serverFindings, ...fromServer, ...live, ...errorsAfterClick }`.
 */
export function useTextFieldErrors(kind: MarketingKind, content: Content) {
  const [refused, setRefused] = React.useState<{ field: string; text: unknown; message: string }[]>([]);
  const live = React.useMemo(() => liveTextProblems(kind, content), [kind, content]);
  const fromServer = React.useMemo(
    () => Object.fromEntries(refused.filter((r) => getPath(content, r.field) === r.text).map((r) => [r.field, r.message])),
    [refused, content],
  );
  const remember = React.useCallback((err: unknown, sent: Content) => {
    setRefused(Object.entries(serverFieldErrors(err)).map(([field, message]) => ({ field, text: getPath(sent, field), message })));
  }, []);
  return { live, fromServer, remember };
}

// ── renderer ──────────────────────────────────────────────────────────────────────────────────

const NULL = '__none__';

/** The plain-text rule, once, above the fields (the same sentence is the help of each free-text field). */
export function PlainTextRuleNote() {
  return (
    <p data-testid="plain-text-rule" className="mb-4 flex items-start gap-2 rounded-md bg-bg-secondary px-3 py-2 text-caption text-text-secondary">
      <Type aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
      <span>
        <span className="text-label-s text-text-primary">Every text on this page is plain text.</span> {PLAIN_TEXT_NOTICE} A draft that breaks this rule cannot be submitted for review; the server decides.
      </span>
    </p>
  );
}

export function ContentForm({
  specs,
  value,
  onChange,
  disabled,
  errors,
}: {
  specs: FieldSpec[];
  value: Content;
  onChange: (next: Content) => void;
  disabled?: boolean;
  errors?: Record<string, string>;
}) {
  const set = (path: string, v: unknown) => onChange(setPath(value, path, v));
  const hasPlain = specs.some((f) => (f.kind === 'text' || f.kind === 'textarea') && f.plain);
  return (
    <>
      {hasPlain && !disabled ? <PlainTextRuleNote /> : null}
      <div className="grid gap-4 tablet:grid-cols-2">
      {specs.map((f) => {
        const raw = getPath(value, f.path);
        const err = errors?.[f.path];
        const wide = f.kind === 'textarea' || (f.kind === 'text' && f.label.length > 40);
        const cell = wide ? 'tablet:col-span-2' : '';
        switch (f.kind) {
          case 'text':
            return (
              <Field key={f.path} label={f.label} helper={f.help} error={err} className={cell}>
                <Input value={typeof raw === 'string' ? raw : ''} disabled={disabled} placeholder={f.placeholder} onChange={(e) => set(f.path, e.target.value === '' && f.nullable ? null : e.target.value)} />
              </Field>
            );
          case 'textarea':
            return (
              <Field key={f.path} label={f.label} helper={f.help} error={err} className={cell}>
                <Textarea rows={f.rows ?? 3} value={typeof raw === 'string' ? raw : ''} disabled={disabled} placeholder={f.placeholder} onChange={(e) => set(f.path, e.target.value === '' && f.nullable ? null : e.target.value)} />
              </Field>
            );
          case 'select': {
            const empty = raw === null || raw === undefined || raw === '';
            // an empty NON-nullable choice shows the placeholder ("Choose…"); only a nullable one has a "None" entry to stand on
            const current = empty ? (f.nullable ? NULL : '') : typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'string' ? String(raw) : NULL;
            return (
              <Field key={f.path} label={f.label} helper={f.help} error={empty && !f.nullable && err ? 'Choose an option.' : err} className={cell}>
                <Select value={current} disabled={disabled} onValueChange={(v) => set(f.path, v === NULL ? (f.nullable ? null : '') : f.numeric ? Number(v) : v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose…" />
                  </SelectTrigger>
                  <SelectContent>
                    {f.nullable ? <SelectItem value={NULL}>None</SelectItem> : null}
                    {f.options.length === 0 ? (
                      <SelectItem value={NULL} disabled>
                        Nothing to choose yet
                      </SelectItem>
                    ) : null}
                    {f.options.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            );
          }
          case 'datetime':
            return (
              <Field key={f.path} label={f.label} helper={f.help} error={err} className={cell}>
                <Input type="datetime-local" value={isoToInput(raw)} disabled={disabled} onChange={(e) => set(f.path, inputToIso(e.target.value))} />
              </Field>
            );
          case 'switch':
            return (
              <div key={f.path} className={cell}>
                <SwitchField label={f.label} description={err ?? f.help} checked={raw === true} disabled={disabled} onCheckedChange={(v) => set(f.path, v)} />
              </div>
            );
        }
      })}
      </div>
    </>
  );
}
