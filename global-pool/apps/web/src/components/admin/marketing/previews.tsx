'use client';

import {
  ANNOUNCEMENT_AUDIENCE_NOTE,
  ANNOUNCEMENT_TYPE_LABEL,
  BANNER_PLACEMENT_LABEL,
  KEY_TERM_FIELDS,
  MARKETING_SEGMENT_LABEL,
  isEssentialAnnouncement,
  PROGRAMME_LABEL,
  programmeKeyTerms,
  type AnnouncementContent,
  type BannerContent,
  type CmsPageContent,
  type KeyTerms,
  type NotificationContent,
  type PromotionContent,
  type ReferralCampaignContent,
} from '@gp/shared/schemas';
import { Bell } from 'lucide-react';
import * as React from 'react';

import { Alert, type AlertType } from '@/components/ui/alert';
import { AgeBadge } from '@/components/ui/badge';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import { dt } from '../affiliates/format';

type Partialize<T> = { [K in keyof T]?: T[K] | null | undefined };
const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The "Terms apply" link and the 18+ badge next to a call to action (shown only when the author left them on). */
function Footer({ age, terms, href }: { age?: boolean | null; terms?: boolean | null; href?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-caption">
      {terms ? <span className="text-text-secondary underline underline-offset-2">Terms apply{href ? ` · ${href}` : ''}</span> : <span className="text-text-danger">“Terms apply” link hidden</span>}
      {age ? <AgeBadge /> : <span className="text-text-danger">18+ badge hidden</span>}
    </div>
  );
}

export function KeyTermsTable({ terms }: { terms: KeyTerms | null | undefined }) {
  if (!terms) return <p className="text-caption text-text-danger">No key terms — an offer without visible terms cannot be published.</p>;
  return (
    <dl className="overflow-hidden rounded-md border border-border-subtle text-body-s">
      {KEY_TERM_FIELDS.map((f) => (
        <div key={f.key} className="grid gap-1 border-b border-border-subtle bg-bg-secondary/40 px-3 py-2 last:border-0 tablet:grid-cols-[140px_1fr]">
          <dt className="text-text-tertiary">{f.label}</dt>
          <dd className="text-text-primary">{terms[f.key]}</dd>
        </div>
      ))}
      <div className="px-3 py-1.5 text-caption text-text-tertiary">Terms version {terms.termsVersion} · amounts are DEMO credits with no cash value</div>
    </dl>
  );
}

export function BannerPreview({ c }: { c: Partialize<BannerContent> }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-raised p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-text-tertiary">
        <span>{BANNER_PLACEMENT_LABEL[c.placement ?? 'lobby_side']}{c.slot ? ` · slot ${c.slot}` : ''} · {MARKETING_SEGMENT_LABEL[c.audience ?? 'members']}</span>
        <DemoBadge size="xs" />
      </div>
      {c.eyebrow ? <p className="text-overline uppercase text-text-brand">{c.eyebrow}</p> : null}
      <h3 className="text-h4 text-text-primary">{s(c.headline) || 'Headline'}</h3>
      {c.body ? <p className="text-body-s text-text-secondary">{c.body}</p> : null}
      {c.keyTermsLine ? <p className="text-caption text-text-secondary">Key terms: {c.keyTermsLine}</p> : <p className="text-caption text-text-tertiary">Key terms of the linked promotion appear here once it is saved.</p>}
      {c.countdown === 'promotion_end' ? <p className="text-caption text-text-secondary">Countdown to the promotion’s real end time — no looping timers.</p> : null}
      <div className="flex flex-wrap items-center gap-4">
        <span className="inline-flex h-10 items-center rounded-md bg-brand px-4 text-label-m text-text-on-primary">{s(c.ctaLabel) || 'Call to action'}</span>
        <Footer age={c.showAgeBadge} terms={c.showTermsLink} href={c.termsHref ?? undefined} />
      </div>
    </div>
  );
}

export function PromotionPreview({ c }: { c: Partialize<PromotionContent> }) {
  const terms = c.keyTerms ?? (c.programme ? programmeKeyTerms(c.programme) : null);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-raised p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-text-tertiary">
        <span>{c.programme ? PROGRAMME_LABEL[c.programme] : 'Programme'} · {MARKETING_SEGMENT_LABEL[c.audience ?? 'members']}</span>
        <DemoBadge size="xs" />
      </div>
      <h3 className="text-h4 text-text-primary">{s(c.headline) || 'Headline'}</h3>
      <p className="whitespace-pre-line text-body-s text-text-secondary">{s(c.body) || 'Body copy'}</p>
      <KeyTermsTable terms={terms} />
      {c.countdown === 'schedule' && c.schedule?.endsAt ? <p className="text-caption text-text-secondary">Ends {dt(c.schedule.endsAt)} — the countdown counts to this real time.</p> : null}
      <div className="flex flex-wrap items-center gap-4">
        {c.ctaLabel ? <span className="inline-flex h-10 items-center rounded-md bg-brand px-4 text-label-m text-text-on-primary">{c.ctaLabel}</span> : null}
        <Footer age={c.showAgeBadge} terms={c.showTermsLink} href={c.termsHref ?? undefined} />
      </div>
    </div>
  );
}

const ALERT_TYPE: Record<string, AlertType> = { info: 'info', maintenance: 'maintenance', warning: 'warning', regulatory: 'regulatory' };
export function AnnouncementPreview({ c }: { c: Partialize<AnnouncementContent> }) {
  return (
    <div className="flex flex-col gap-3">
      <Alert type={ALERT_TYPE[c.type ?? 'info'] ?? 'info'} title={s(c.title) || ANNOUNCEMENT_TYPE_LABEL[c.type ?? 'info']}>
        <span className="block">{s(c.message) || 'Message'}</span>
        {c.statusHref ? <span className="mt-1 block text-label-m text-text-brand">More information →</span> : null}
      </Alert>
      <p className="text-caption text-text-tertiary">
        Shown {c.schedule?.startsAt ? `from ${dt(c.schedule.startsAt)}` : 'from approval'} {c.schedule?.endsAt ? `until ${dt(c.schedule.endsAt)}` : 'until retired'}
        {c.type === 'info' ? ' · players can dismiss info notices' : ' · stays until the window ends'}. Service notices carry no offers or deposit buttons.
      </p>
      {/* who actually receives the in-app copy of this type (security#1): an info notice is NOT a service notice for delivery */}
      <p className="flex items-start gap-2 rounded-md bg-bg-secondary p-3 text-caption text-text-secondary" data-testid="announcement-audience">
        <strong className="shrink-0 text-text-primary">Who receives it</strong>
        <span>{isEssentialAnnouncement(c.type) ? ANNOUNCEMENT_AUDIENCE_NOTE.essential : ANNOUNCEMENT_AUDIENCE_NOTE.info}</span>
      </p>
    </div>
  );
}

export function NotificationPreview({ c }: { c: Partialize<NotificationContent> }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3 rounded-lg border border-border-default bg-surface-raised p-4">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-status-info-tint text-text-info"><Bell aria-hidden className="size-4" /></span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-l text-text-primary">{s(c.title) || 'Title'}</p>
          <p className="text-body-s text-text-secondary">{s(c.body) || 'Message'}</p>
          {c.ctaLabel ? <p className="text-label-m text-text-brand">{c.ctaLabel} ›</p> : null}
          <Footer age={c.showAgeBadge} terms={c.showTermsLink} href={c.termsHref ?? undefined} />
        </div>
      </div>
      <p className="text-caption text-text-tertiary">In-app notification · audience: {MARKETING_SEGMENT_LABEL[c.audience ?? 'opted_in_members']} · only players with a recorded opt-in. Variables such as {'{close_time}'} are filled from live data when it is sent.</p>
    </div>
  );
}

export function ReferralPreview({ c }: { c: Partialize<ReferralCampaignContent> }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-raised p-5">
      <div className="flex items-center justify-between gap-2 text-caption text-text-tertiary"><span>Share channel: {c.shareChannel ?? 'all'}</span><DemoBadge size="xs" /></div>
      <h3 className="text-h4 text-text-primary">{s(c.headline) || 'Headline'}</h3>
      <p className="text-body-s text-text-secondary">{s(c.body) || 'Body copy'}</p>
      <p className="rounded-md bg-bg-secondary p-3 text-caption text-text-secondary">The reward is the standard programme: 20% of the platform fee for 12 months, in DEMO credits with no cash value, after the invited player reaches KYC level 1. A campaign changes no rate.</p>
      <Footer age={c.showAgeBadge} terms={c.showTermsLink} href={c.termsHref ?? undefined} />
    </div>
  );
}

/** A CMS page as players read it: tokens are replaced by the linked promotion’s terms and the responsible-gaming link. */
export function CmsPreview({ c, linkedTerms }: { c: Partialize<CmsPageContent>; linkedTerms: KeyTerms | null }) {
  const [lang, setLang] = React.useState<'en' | 'pt'>('en');
  const pt = c.translations?.pt ?? null;
  const t = lang === 'pt' && pt ? pt : c.translations?.en;
  const parts = s(t?.body).split(/(\{key_terms_block\}|\{rg_link\})/g);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-raised p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption text-text-tertiary">{s(c.path) || '/path'}</span>
        <div role="radiogroup" aria-label="Preview language" className="inline-flex gap-1">
          {(['en', 'pt'] as const).map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={lang === l}
              disabled={l === 'pt' && !pt}
              onClick={() => setLang(l)}
              className={cn('h-8 rounded-full border px-3 text-label-s outline-none focus-visible:shadow-focus-ring disabled:opacity-40', lang === l ? 'border-border-brand bg-brand-tint text-text-primary' : 'border-border-subtle text-text-secondary')}
            >
              {l === 'en' ? 'English' : 'Português'}
            </button>
          ))}
        </div>
      </div>
      <h3 className="text-h4 text-text-primary">{s(t?.title) || 'Page title'}</h3>
      <div className="flex flex-col gap-3 text-body-s text-text-secondary">
        {parts.map((p, i) =>
          p === '{key_terms_block}' ? (
            <KeyTermsTable key={i} terms={linkedTerms} />
          ) : p === '{rg_link}' ? (
            <p key={i} className="text-text-brand underline underline-offset-2">Play responsibly · responsible gambling tools and limits</p>
          ) : p.trim() ? (
            <p key={i} className="whitespace-pre-line">{p.trim()}</p>
          ) : null,
        )}
      </div>
      <Footer age={c.showAgeBadge} terms={c.showTermsLink} href={c.termsHref ?? undefined} />
    </div>
  );
}
