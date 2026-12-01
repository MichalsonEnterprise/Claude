import { z } from 'zod';

import { DEMO_CREDITS_LABEL } from '../fair/credits';
import { money } from '../money';
import {
  CASHBACK,
  DAILY_REWARD,
  MISSIONS,
  PROMO_TERMS_VERSION,
  RAKEBACK,
  TOURNAMENT,
  WELCOME_OFFER,
} from '../promotions/terms';
import { REFERRAL_CHANNELS } from '../referrals/terms';

/**
 * Admin Marketing (ADM-M1…M6): banners, promotions, announcements, notification campaigns, referral campaigns and CMS pages.
 *
 * Every item is CONTENT: copy, schedule, audience and structured key terms. It is versioned (immutable once submitted),
 * reviewed by a second admin with the compliance review permission and only then in force. Nothing here is a mechanism:
 * a promotion record cannot create a bonus, change odds, house edge or outcomes, grant credits, or edit a player's
 * balance, wagering progress, ranking or prize. Amounts are DEMO credits (no cash value). The key terms of a promotion are
 * NOT typed by the author: they are derived from the published terms of the programme (`programmeKeyTerms`), so an offer
 * can never advertise terms that differ from what is enforced.
 */

export const MARKETING_KINDS = [
  'banner',
  'promotion',
  'announcement',
  'notification',
  'referral_campaign',
  'cms_page',
] as const;
export type MarketingKind = (typeof MARKETING_KINDS)[number];

export const MARKETING_KIND_LABEL: Record<MarketingKind, string> = {
  banner: 'Banner',
  promotion: 'Promotion',
  announcement: 'Announcement',
  notification: 'Notification campaign',
  referral_campaign: 'Referral campaign',
  cms_page: 'CMS page',
};
export const MARKETING_REF_PREFIX: Record<MarketingKind, string> = {
  banner: 'BN',
  promotion: 'PR',
  announcement: 'AN',
  notification: 'MK',
  referral_campaign: 'RC',
  cms_page: 'CMS',
};
/** Reference for item number `n` of a kind: BN-0412, CMS-0118. */
export const marketingRef = (kind: MarketingKind, n: number) =>
  `${MARKETING_REF_PREFIX[kind]}-${String(n).padStart(4, '0')}`;

export const VERSION_STATUSES = [
  'draft',
  'in_review',
  'changes_requested',
  'approved',
  'superseded',
] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

// ── building blocks ─────────────────────────────────────────────────────────────────────────────────────────────────

const text = (max: number) => z.string().trim().min(1, { error: 'Required' }).max(max);
/** A same-site path only (never an external link, never a protocol-relative URL). */
export const internalPathSchema = z
  .string()
  .trim()
  .max(120)
  .regex(/^\/(?!\/)[A-Za-z0-9\-._~/?=&#%]*$/, { error: 'Use a path on this site, for example /promotions' });
const isoDate = z.iso.datetime({ offset: true });

/** Who a banner / promotion / campaign is shown to. The exclusions below apply to EVERY segment and cannot be switched off. */
export const MARKETING_SEGMENTS = [
  'all_visitors',
  'members',
  'new_players',
  'opted_in_members',
  'vip_members',
] as const;
export type MarketingSegment = (typeof MARKETING_SEGMENTS)[number];
export const MARKETING_SEGMENT_LABEL: Record<MarketingSegment, string> = {
  all_visitors: 'All visitors',
  members: 'Signed-in players',
  new_players: 'New players (account under 30 days)',
  opted_in_members: 'Players who opted in to marketing',
  vip_members: 'VIP members (Silver and above)',
};
export const ALWAYS_EXCLUDED = [
  'Self-excluded and cooling-off players',
  'Visitors in restricted regions (geo-blocked; no workaround hints)',
  'Players under an active responsible-gaming limit block or an account suspension',
  'Accounts that did not complete onboarding or confirm 18+',
] as const;
export const MARKETING_CONSENT_NOTE =
  'Marketing messages need the player’s recorded opt-in, carry a one-click unsubscribe and are never sent to the excluded groups. Service notices are separate.';

export const scheduleSchema = z.strictObject({
  /** null = from the moment the version is approved. */
  startsAt: isoDate.nullable(),
  /** null = ongoing. A countdown needs a real end time. */
  endsAt: isoDate.nullable(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

const compliance = {
  showAgeBadge: z.boolean(),
  showTermsLink: z.boolean(),
  termsHref: internalPathSchema,
};

// ── programme key terms (derived, never typed) ─────────────────────────────────────────────────────────────────────

export const PROMOTION_PROGRAMMES = [
  'welcome_offer',
  'daily_reward',
  'missions',
  'rakeback',
  'weekly_cashback',
  'weekly_tournament',
] as const;
export type PromotionProgramme = (typeof PROMOTION_PROGRAMMES)[number];
export const PROGRAMME_LABEL: Record<PromotionProgramme, string> = {
  welcome_offer: 'Welcome offer',
  daily_reward: 'Daily rewards',
  missions: 'Missions',
  rakeback: 'Rakeback',
  weekly_cashback: 'Weekly cashback',
  weekly_tournament: 'Weekly tournament',
};
export const PROGRAMME_TYPE_LABEL: Record<PromotionProgramme, string> = {
  welcome_offer: 'Welcome bonus',
  daily_reward: 'Streak',
  missions: 'Missions',
  rakeback: 'Rakeback',
  weekly_cashback: 'Cashback',
  weekly_tournament: 'Tournament',
};
export const PROGRAMME_HREF: Record<PromotionProgramme, string> = {
  welcome_offer: '/promotions/welcome',
  daily_reward: '/promotions/daily',
  missions: '/promotions/daily',
  rakeback: '/promotions/rakeback',
  weekly_cashback: '/promotions/rakeback',
  weekly_tournament: '/promotions/tournament',
};

export const keyTermsSchema = z.strictObject({
  amount: z.string(),
  wagering: z.string(),
  expiry: z.string(),
  eligibility: z.string(),
  contribution: z.string(),
  termsVersion: z.string(),
});
export type KeyTerms = z.infer<typeof keyTermsSchema>;
export const KEY_TERM_FIELDS: readonly { key: keyof KeyTerms; label: string }[] = [
  { key: 'amount', label: 'Amount' },
  { key: 'wagering', label: 'Wagering' },
  { key: 'expiry', label: 'Expiry' },
  { key: 'eligibility', label: 'Eligibility' },
  { key: 'contribution', label: 'Game contribution' },
];

const ELIGIBLE =
  '18+, finished onboarding, permitted region; never for self-excluded or cooling-off players';
const credits = (v: string) => `${v} DEMO credits`;
const grouped = (v: string) => money(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * The key terms of a programme, read from the published terms the engine enforces (`@gp/shared/promotions`). The author
 * edits copy only; the server stores THIS snapshot with every version.
 */
export function programmeKeyTerms(programme: PromotionProgramme): KeyTerms {
  const termsVersion = PROMO_TERMS_VERSION;
  switch (programme) {
    case 'welcome_offer': {
      const required = money(WELCOME_OFFER.bonus).times(WELCOME_OFFER.wageringMultiple).toFixed(2);
      const c = WELCOME_OFFER.contributionPercent;
      return {
        amount: `${credits(WELCOME_OFFER.bonus)} as a locked bonus balance; maximum opening bet ${WELCOME_OFFER.maxBet} while active`,
        wagering: `${WELCOME_OFFER.wageringMultiple}× (${grouped(required)} DEMO credits in settled bets)`,
        expiry: `${WELCOME_OFFER.durationDays} days to complete; can be forfeited at any time`,
        eligibility: `${ELIGIBLE}; opt-in with an unticked box`,
        contribution: `Originals ${c.originals}% · table games ${c.table}% · Global Pool ${c.globalPool}%`,
        termsVersion,
      };
    }
    case 'daily_reward':
      return {
        amount: `${DAILY_REWARD.streak[0]}–${DAILY_REWARD.streak[DAILY_REWARD.streak.length - 1]} DEMO credits a day · ${DAILY_REWARD.cycleTotal} per 7-day streak`,
        wagering: 'No wagering',
        expiry: `One claim per UTC day; a missed day restarts the streak at ${DAILY_REWARD.resetTimeUtc} UTC`,
        eligibility: ELIGIBLE,
        contribution: 'Not applicable',
        termsVersion,
      };
    case 'missions':
      return {
        amount: `Weekly missions: ${MISSIONS.map((m) => m.reward).join(' / ')} DEMO credits`,
        wagering: 'No wagering',
        expiry: 'Progress resets every Monday 00:00 UTC; counts settled bets only',
        eligibility: ELIGIBLE,
        contribution: 'Settled bets of the named game only',
        termsVersion,
      };
    case 'rakeback':
      return {
        amount: `${RAKEBACK.sharePercent}% of the published house edge on your own settled DEMO wagers`,
        wagering: 'No wagering',
        expiry: 'No expiry; claim any time',
        eligibility: ELIGIBLE,
        contribution: 'All playable games at their published house edge',
        termsVersion,
      };
    case 'weekly_cashback':
      return {
        amount: `${CASHBACK.percent}% of net DEMO losses of a UTC week (Mon–Sun); nothing for a winning week`,
        wagering: 'No wagering',
        expiry: 'Never expires; claimable from Monday 10:00 UTC after the week ends',
        eligibility: ELIGIBLE,
        contribution: 'Net result of settled DEMO bets',
        termsVersion,
      };
    case 'weekly_tournament':
      return {
        amount: `Prize pool ${grouped(TOURNAMENT.prizePool)} DEMO credits · top ${TOURNAMENT.topPaid} paid`,
        wagering: 'No wagering',
        expiry: 'Monday 00:00 – Sunday 23:59 UTC; settled one minute after the end',
        eligibility: ELIGIBLE,
        contribution: `${TOURNAMENT.pointsPerCredit} point per 1.00 DEMO credit wagered on ${TOURNAMENT.gameName} (settled rounds)`,
        termsVersion,
      };
  }
}

/** One line of key terms for banners and emails: always names the credits as DEMO. */
export function keyTermsLine(t: KeyTerms): string {
  return `${t.amount} · wagering: ${t.wagering} · ${t.expiry}`;
}

// ── content per kind ────────────────────────────────────────────────────────────────────────────────────────────────

export const BANNER_PLACEMENTS = [
  'lobby_hero',
  'lobby_side',
  'sidebar_tile',
  'mobile_home',
  'game_footer',
] as const;
export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];
export const BANNER_PLACEMENT_LABEL: Record<BannerPlacement, string> = {
  lobby_hero: 'Lobby hero',
  lobby_side: 'Lobby side',
  sidebar_tile: 'Sidebar promo tile',
  mobile_home: 'Mobile home',
  game_footer: 'Game page footer',
};
export const LOBBY_HERO_SLOTS = 3;
const promotionRef = z.string().regex(/^PR-\d{4,}$/, { error: 'Link a promotion, for example PR-0001' });

export const bannerContentSchema = z.strictObject({
  name: text(80),
  placement: z.enum(BANNER_PLACEMENTS),
  /** Lobby hero only (1–3). */
  slot: z.number().int().min(1).max(LOBBY_HERO_SLOTS).nullable(),
  eyebrow: text(60).nullable(),
  headline: text(90),
  body: text(220).nullable(),
  ctaLabel: text(30),
  ctaHref: internalPathSchema,
  linkedPromotionRef: promotionRef,
  /** Snapshot of the linked promotion's key terms line (server-filled at save). */
  keyTermsLine: z.string().max(600).nullable().optional(),
  ...compliance,
  countdown: z.enum(['none', 'promotion_end']),
  audience: z.enum(MARKETING_SEGMENTS),
  schedule: scheduleSchema,
});
export type BannerContent = z.infer<typeof bannerContentSchema>;

export const promotionContentSchema = z.strictObject({
  programme: z.enum(PROMOTION_PROGRAMMES),
  headline: text(90),
  body: text(400),
  ctaLabel: text(30).nullable(),
  ctaHref: internalPathSchema.nullable(),
  /** Server-filled from the programme at every save; anything sent by the client is replaced. */
  keyTerms: keyTermsSchema.optional(),
  ...compliance,
  countdown: z.enum(['none', 'schedule']),
  audience: z.enum(MARKETING_SEGMENTS),
  schedule: scheduleSchema,
});
export type PromotionContent = z.infer<typeof promotionContentSchema>;

export const ANNOUNCEMENT_TYPES = ['info', 'maintenance', 'warning', 'regulatory'] as const;
export type AnnouncementType = (typeof ANNOUNCEMENT_TYPES)[number];
export const ANNOUNCEMENT_TYPE_LABEL: Record<AnnouncementType, string> = {
  info: 'Info',
  maintenance: 'Maintenance',
  warning: 'Warning',
  regulatory: 'Regulatory notice',
};
export const announcementContentSchema = z.strictObject({
  type: z.enum(ANNOUNCEMENT_TYPES),
  title: text(90),
  message: text(500),
  statusHref: internalPathSchema.nullable(),
  /** Shown from → until (UTC). */
  schedule: scheduleSchema,
  /** Site banner + in-app notification. Email and push are not connected in this build. */
  channels: z.strictObject({ siteBanner: z.boolean(), inApp: z.boolean() }),
});
export type AnnouncementContent = z.infer<typeof announcementContentSchema>;

/**
 * Variables a notification may use; they are filled from live data at send time, never typed by hand. A per-player amount is
 * deliberately NOT a variable: a broadcast campaign cannot know what one player earned.
 */
export const NOTIFICATION_VARIABLES = ['close_time', 'round', 'handle'] as const;
export const notificationContentSchema = z.strictObject({
  name: text(60),
  category: z.literal('marketing'),
  title: text(70),
  body: text(240),
  ctaLabel: text(30).nullable(),
  ctaHref: internalPathSchema.nullable(),
  /** Marketing campaigns only ever reach opted-in players; the segment narrows that group further. */
  audience: z.enum(MARKETING_SEGMENTS),
  /** null = right after approval. */
  sendAt: isoDate.nullable(),
  ...compliance,
});
export type NotificationContent = z.infer<typeof notificationContentSchema>;

export const referralCampaignContentSchema = z.strictObject({
  name: text(80),
  headline: text(90),
  body: text(300),
  /** Which share channel (`?src=`) the campaign tracks; 'all' counts every channel. */
  shareChannel: z.enum(['all', ...REFERRAL_CHANNELS]),
  schedule: scheduleSchema,
  ...compliance,
});
export type ReferralCampaignContent = z.infer<typeof referralCampaignContentSchema>;

export const CMS_CATEGORIES = ['legal', 'promotions', 'help'] as const;
export type CmsCategory = (typeof CMS_CATEGORIES)[number];
export const CMS_CATEGORY_LABEL: Record<CmsCategory, string> = {
  legal: 'Legal',
  promotions: 'Promotions',
  help: 'Help',
};
export const CMS_TOKENS = ['{key_terms_block}', '{rg_link}'] as const;
const pageText = z.strictObject({ title: text(120), body: text(6000) });
export const cmsPageContentSchema = z.strictObject({
  category: z.enum(CMS_CATEGORIES),
  path: z
    .string()
    .trim()
    .max(80)
    .regex(/^\/[a-z0-9]+(?:[-/][a-z0-9]+)*$/, { error: 'Use lowercase letters, digits and dashes, for example /promotions/daily-rewards' }),
  linkedPromotionRef: promotionRef.nullable(),
  translations: z.strictObject({ en: pageText, pt: pageText.nullable() }),
  ...compliance,
});
export type CmsPageContent = z.infer<typeof cmsPageContentSchema>;

export interface MarketingContentByKind {
  banner: BannerContent;
  promotion: PromotionContent;
  announcement: AnnouncementContent;
  notification: NotificationContent;
  referral_campaign: ReferralCampaignContent;
  cms_page: CmsPageContent;
}
export const MARKETING_CONTENT_SCHEMAS = {
  banner: bannerContentSchema,
  promotion: promotionContentSchema,
  announcement: announcementContentSchema,
  notification: notificationContentSchema,
  referral_campaign: referralCampaignContentSchema,
  cms_page: cmsPageContentSchema,
} as const;

/** Name and one-line summary of an item's content (list rows, queue, headers). */
export function marketingTitle(kind: MarketingKind, content: unknown): string {
  const c = (content ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (kind) {
    case 'banner':
    case 'notification':
    case 'referral_campaign':
      return str(c.name) || '(untitled)';
    case 'promotion':
      return (
        PROGRAMME_LABEL[c.programme as PromotionProgramme] ?? (str(c.headline) || '(untitled)')
      );
    case 'announcement':
      return str(c.title) || '(untitled)';
    case 'cms_page': {
      const en = (c.translations as { en?: { title?: unknown } } | undefined)?.en;
      return str(en?.title) || '(untitled)';
    }
  }
}

/** The schedule of a content object (the notification's single send time is `startsAt`). */
export function contentSchedule(kind: MarketingKind, content: unknown): Schedule {
  const c = (content ?? {}) as Record<string, unknown>;
  if (kind === 'notification') {
    return { startsAt: typeof c.sendAt === 'string' ? c.sendAt : null, endsAt: null };
  }
  if (kind === 'cms_page') return { startsAt: null, endsAt: null };
  const s = c.schedule as Partial<Schedule> | undefined;
  return { startsAt: s?.startsAt ?? null, endsAt: s?.endsAt ?? null };
}

/** in force | scheduled | ended for an APPROVED version at `now` (UTC). */
export function approvedPhase(schedule: Schedule, now: Date): 'scheduled' | 'live' | 'ended' {
  const t = now.getTime();
  if (schedule.endsAt && Date.parse(schedule.endsAt) <= t) return 'ended';
  if (schedule.startsAt && Date.parse(schedule.startsAt) > t) return 'scheduled';
  return 'live';
}

// ── automated checks (pure) ─────────────────────────────────────────────────────────────────────────────────────────

export type CheckState = 'pass' | 'fail' | 'warn';
export interface MarketingCheck {
  key: string;
  label: string;
  state: CheckState;
  /** A failing blocking check stops approval; a warning never does. */
  blocking: boolean;
  /** Short result: "2 found", "present", "looping timer". */
  result: string;
  detail: string | null;
}
export interface MarketingFinding {
  n: number;
  field: string;
  title: string;
  detail: string;
  blocking: boolean;
}
export interface MarketingCheckReport {
  checks: MarketingCheck[];
  findings: MarketingFinding[];
  blocking: number;
  warnings: number;
  /** true when there is nothing blocking. */
  ok: boolean;
}

interface Rule {
  re: RegExp;
  title: string;
  detail: string;
}
/** Copy that may never appear in promotional or service content. Scanned over every text field. */
export const PROHIBITED_RULES: readonly Rule[] = [
  {
    re: /\brisk[- ]?free\b/i,
    title: 'Misleading claim: “risk-free”',
    detail: 'Play always carries risk and bonus funds carry wagering requirements.',
  },
  {
    re: /\bguarantee[ds]?\b|\bsure (win|thing|bet)\b|\bcan(?:'|’)?t lose\b|\bcannot lose\b|\bnever lose\b|\bwin every\b|\balways win\b/i,
    title: 'Prohibited claim: guaranteed wins',
    detail: 'Outcomes are random and provably fair; no win can be promised.',
  },
  {
    re: /\bbad luck\b|\bwin (it|your (money|losses)) back\b|\brecover (your )?losses\b|\bchase (your )?(losses|the)\b|\bget (it|your money|your losses) back\b|\bturn (it|things|your luck|your bad luck) around\b|\byou(?:'|’)?re due\b|\bnear[- ]?miss\b|\bone more (bet|spin|round)\b/i,
    title: 'Loss-chasing language',
    detail: 'Copy must not encourage players to win losses back or to play on after a loss.',
  },
  {
    re: /\brestarts? every\b|\bresets? every\b|\bcountdown (restarts|resets|loops)\b|\bloops?\b|\bhurry\b|\blast chance\b|\bonly \d+ (left|spots?|places?)\b|\bdon(?:'|’)?t miss out\b/i,
    title: 'Fake urgency',
    detail: 'Countdowns count to the real end time and never restart; no scarcity or pressure wording.',
  },
  {
    re: /\bvpn\b|\bproxy\b|\bbypass\b|\bwork ?around\b/i,
    title: 'Geo-restriction bypass wording',
    detail: 'No wording that hints at avoiding a regional restriction.',
  },
  {
    re: /\b(easy|quick|fast|free) money\b|\bget rich\b|\bbeat the (house|odds)\b|\b(better|higher|improved) (odds|winning chances?)\b|\bwin rate\b|\bimprove your odds\b/i,
    title: 'Odds or win-rate claim',
    detail: 'Promotions never change odds, house edge or outcomes, and cannot imply that they do.',
  },
];

/** Offer wording that does not belong in a service notice (announcements are not promotional). */
const OFFER_RE =
  /\b(bonus(es)?|offer|promo(tion)?s?|deposit now|claim|reward|cashback|rakeback|free spins?|prize pool)\b/i;
const TOKEN_RE = /\{([a-z_]+)\}/g;

/** Every string in a content object with its field path (translations and nested objects included). */
export function textFields(content: unknown, prefix = ''): { field: string; value: string }[] {
  if (typeof content === 'string') return [{ field: prefix, value: content }];
  if (Array.isArray(content)) {
    return content.flatMap((v, i) => textFields(v, `${prefix}[${i}]`));
  }
  if (content && typeof content === 'object') {
    return Object.entries(content as Record<string, unknown>).flatMap(([k, v]) =>
      // links, enums and the derived key terms are not copy
      ['ctaHref', 'termsHref', 'statusHref', 'path', 'keyTerms', 'keyTermsLine', 'programme'].includes(k)
        ? []
        : textFields(v, prefix ? `${prefix}.${k}` : k),
    );
  }
  return [];
}

export interface CheckContext {
  now: Date;
  /** Banner / CMS: the linked promotion item (null = not found). */
  linkedPromotion?: { ref: string; approved: boolean; keyTerms: KeyTerms | null } | null;
}

const FIELD_LABEL: Record<string, string> = {
  headline: 'Headline',
  body: 'Body',
  eyebrow: 'Eyebrow',
  title: 'Title',
  message: 'Message',
  name: 'Name',
  ctaLabel: 'Call to action',
  'translations.en.title': 'Page title (English)',
  'translations.en.body': 'Page body (English)',
  'translations.pt.title': 'Page title (Português)',
  'translations.pt.body': 'Page body (Português)',
};
const fieldLabel = (f: string) => FIELD_LABEL[f] ?? f;

const KINDS_WITH_OFFER_TRIO: readonly MarketingKind[] = [
  'banner',
  'promotion',
  'notification',
  'referral_campaign',
];

/** Same terms (key by key), every field filled. */
export function keyTermsComplete(t: Partial<KeyTerms> | undefined | null): string[] {
  const missing: string[] = [];
  for (const f of KEY_TERM_FIELDS) {
    if (!t || typeof t[f.key] !== 'string' || (t[f.key] as string).trim() === '') missing.push(f.label);
  }
  return missing;
}

export function runMarketingChecks(
  kind: MarketingKind,
  content: unknown,
  ctx: CheckContext,
): MarketingCheckReport {
  const c = (content ?? {}) as Record<string, unknown>;
  const checks: MarketingCheck[] = [];
  const findings: MarketingFinding[] = [];
  const add = (
    check: Omit<MarketingCheck, 'result' | 'detail'> & { result?: string; detail?: string | null },
  ) =>
    checks.push({
      ...check,
      result: check.result ?? (check.state === 'pass' ? 'ok' : check.state === 'warn' ? 'warning' : 'found'),
      detail: check.detail ?? null,
    });
  const find = (field: string, title: string, detail: string, blocking = true) =>
    findings.push({ n: findings.length + 1, field, title, detail, blocking });

  // 1. prohibited copy
  const hits: { field: string; rule: Rule; match: string }[] = [];
  for (const f of textFields(content)) {
    for (const rule of PROHIBITED_RULES) {
      const m = f.value.match(rule.re);
      if (m) hits.push({ field: f.field, rule, match: m[0] });
    }
  }
  add({
    key: 'prohibited_terms',
    label: 'Prohibited terms',
    state: hits.length ? 'fail' : 'pass',
    blocking: true,
    result: hits.length ? `${hits.length} found` : 'none found',
  });
  for (const h of hits) {
    find(h.field, `${h.rule.title}: “${h.match}”`, `${fieldLabel(h.field)} — ${h.rule.detail}`);
  }

  // 2. key terms (promotion: derived and compared with the programme; banner: from the linked promotion)
  if (kind === 'promotion') {
    const programme = c.programme as PromotionProgramme | undefined;
    const expected = programme && PROMOTION_PROGRAMMES.includes(programme) ? programmeKeyTerms(programme) : null;
    const given = c.keyTerms as Partial<KeyTerms> | undefined;
    const missing = keyTermsComplete(given);
    // compared field by field: a JSON store may reorder the keys of a stored object
    const mismatch =
      !!expected &&
      !!given &&
      missing.length === 0 &&
      (Object.keys(expected) as (keyof KeyTerms)[]).some((k) => given[k] !== expected[k]);
    add({
      key: 'key_terms',
      label: 'Key terms block',
      state: !expected || missing.length || mismatch ? 'fail' : 'pass',
      blocking: true,
      result: !expected
        ? 'no programme'
        : missing.length
          ? `${missing.length} fields missing`
          : mismatch
            ? 'differs from programme'
            : 'complete',
    });
    if (!expected) find('programme', 'Missing key terms', 'Choose the programme this offer promotes; its terms are shown beside the offer.');
    else if (missing.length)
      find('keyTerms', 'Missing key terms', `Add ${missing.join(', ').toLowerCase()}. Wagering, expiry and eligibility must be stated even when there is none.`);
    else if (mismatch)
      find('keyTerms', 'Key terms differ from the programme', 'Key terms must come from the programme record, not from free text.');
  } else if (kind === 'banner') {
    const lp = ctx.linkedPromotion;
    const ok = !!lp && lp.approved && !!lp.keyTerms && keyTermsComplete(lp.keyTerms).length === 0;
    add({
      key: 'linked_promotion',
      label: 'Linked promotion approved',
      state: ok ? 'pass' : 'fail',
      blocking: true,
      result: ok ? `${lp.ref} approved` : lp ? 'not approved yet' : 'not found',
    });
    if (!lp)
      find('linkedPromotionRef', 'Linked promotion not found', 'A banner must link an existing promotion; its key terms are shown on the banner.');
    else if (!ok)
      find('linkedPromotionRef', `Linked promotion ${lp.ref} is not approved`, 'A banner can only go live when its promotion has passed compliance review (by someone other than its author).');
  } else if (kind === 'cms_page') {
    const link = c.linkedPromotionRef as string | null | undefined;
    const body = [
      (c.translations as { en?: { body?: string } } | undefined)?.en?.body,
      (c.translations as { pt?: { body?: string } | null } | undefined)?.pt?.body,
    ]
      .filter(Boolean)
      .join('\n');
    const hasToken = body.includes('{key_terms_block}');
    const lp = ctx.linkedPromotion;
    let state: CheckState = 'pass';
    let result = link ? 'linked' : 'not needed';
    if (link && !hasToken) {
      state = 'fail';
      result = 'token missing';
      find('translations.en.body', 'Key terms block missing', 'A page about a promotion must contain {key_terms_block}, which renders the terms from the promotion record.');
    } else if (!link && hasToken) {
      state = 'fail';
      result = 'no promotion';
      find('linkedPromotionRef', 'No promotion linked', '{key_terms_block} renders the terms of a linked promotion — link one or remove the token.');
    } else if (link && (!lp || !lp.approved)) {
      state = 'fail';
      result = lp ? 'promotion not approved' : 'promotion not found';
      find('linkedPromotionRef', lp ? `Linked promotion ${lp.ref} is not approved` : 'Linked promotion not found', 'The page cannot go live before its promotion has passed compliance review.');
    }
    add({ key: 'key_terms', label: 'Key terms block linked', state, blocking: true, result });
    const promoPage = c.category === 'promotions';
    const rg = body.includes('{rg_link}');
    add({
      key: 'rg_link',
      label: 'Responsible-gaming link',
      state: !promoPage || rg ? 'pass' : 'fail',
      blocking: true,
      result: !promoPage ? 'not needed' : rg ? 'present' : 'missing',
    });
    if (promoPage && !rg) find('translations.en.body', 'Responsible-gaming link missing', 'Promotional pages contain {rg_link}.');
  }

  // 3. 18+ badge and "Terms apply" link
  const needsTrio =
    KINDS_WITH_OFFER_TRIO.includes(kind) ||
    (kind === 'cms_page' && (c.category === 'promotions' || !!c.linkedPromotionRef));
  if (needsTrio) {
    const age = c.showAgeBadge === true;
    const terms = c.showTermsLink === true && typeof c.termsHref === 'string' && c.termsHref !== '';
    add({
      key: 'age_terms',
      label: '18+ badge and “Terms apply”',
      state: age && terms ? 'pass' : 'fail',
      blocking: true,
      result: age && terms ? 'present' : [!age ? '18+ badge off' : '', !terms ? 'terms link off' : ''].filter(Boolean).join(' · '),
    });
    if (!age) find('showAgeBadge', '18+ badge hidden', 'The 18+ badge must be visible on every offer.');
    if (!terms) find('showTermsLink', '“Terms apply” link hidden', 'The link to the full terms must be visible next to the call to action.');
  }

  // 4. countdown + schedule (real times only)
  const schedule = contentSchedule(kind, content);
  if (kind !== 'cms_page') {
    const countdown = c.countdown as string | undefined;
    const needsEnd = countdown === 'schedule' || countdown === 'promotion_end';
    const looping = hits.some((h) => h.rule.title === 'Fake urgency');
    let state: CheckState = 'pass';
    let result = needsEnd ? 'real end time' : 'no countdown';
    if (needsEnd && kind === 'promotion' && !schedule.endsAt) {
      state = 'fail';
      result = 'no end time';
      find('schedule.endsAt', 'Countdown without a real end time', 'A countdown counts to the end time of the schedule — set one or remove the countdown.');
    }
    if (looping) {
      state = 'fail';
      result = 'looping timer';
    }
    if (kind === 'promotion' || kind === 'banner') {
      add({ key: 'countdown', label: 'Countdown source', state, blocking: true, result });
    }
    const start = schedule.startsAt ? Date.parse(schedule.startsAt) : null;
    const end = schedule.endsAt ? Date.parse(schedule.endsAt) : null;
    let sState: CheckState = 'pass';
    let sResult = 'real times (UTC)';
    if (start !== null && end !== null && end <= start) {
      sState = 'fail';
      sResult = 'ends before it starts';
      find('schedule.endsAt', 'Schedule ends before it starts', 'The end time must be after the start time.');
    } else if (end !== null && end <= ctx.now.getTime()) {
      sState = 'fail';
      sResult = 'already ended';
      find('schedule.endsAt', 'End time is in the past', 'A version that has already ended cannot be published — move the dates.');
    }
    add({ key: 'schedule', label: 'Dates are real and in UTC', state: sState, blocking: true, result: sResult });
  }

  // 5. kind-specific
  if (kind === 'announcement') {
    const a = c as { type?: string; title?: string; message?: string; channels?: { siteBanner?: boolean; inApp?: boolean } };
    const offer = textFields({ title: a.title, message: a.message }).find((f) => OFFER_RE.test(f.value));
    add({
      key: 'service_notice',
      label: 'Plain service notice (no offers)',
      state: offer ? 'fail' : 'pass',
      blocking: true,
      result: offer ? 'offer wording' : 'plain language',
    });
    if (offer) find(offer.field, 'Promotional wording in a service notice', 'Service notices cannot include offers, bonus links or deposit buttons — they also reach self-excluded players.');
    const channels = !!a.channels?.siteBanner || !!a.channels?.inApp;
    add({
      key: 'channels',
      label: 'At least one channel',
      state: channels ? 'pass' : 'fail',
      blocking: true,
      result: channels ? 'ok' : 'none selected',
    });
    if (!channels) find('channels', 'No channel selected', 'Choose the site banner, the in-app notification, or both.');
  }
  if (kind === 'notification') {
    const bad = new Set<string>();
    for (const f of textFields({ title: c.title, body: c.body })) {
      for (const m of f.value.matchAll(TOKEN_RE)) {
        if (!(NOTIFICATION_VARIABLES as readonly string[]).includes(m[1]!)) bad.add(`{${m[1]}}`);
      }
    }
    add({
      key: 'variables',
      label: 'Variables filled from live data',
      state: bad.size ? 'fail' : 'pass',
      blocking: true,
      result: bad.size ? [...bad].join(', ') : 'allowed only',
    });
    if (bad.size) find('body', 'Unknown variable', `${[...bad].join(', ')} is not available. Allowed: ${NOTIFICATION_VARIABLES.map((v) => `{${v}}`).join(' ')}.`);
    add({
      key: 'consent',
      label: 'Marketing opt-in only',
      state: 'pass',
      blocking: true,
      result: 'enforced on send',
      detail: MARKETING_CONSENT_NOTE,
    });
  }
  if (kind === 'cms_page') {
    const pt = (c.translations as { pt?: unknown } | undefined)?.pt;
    add({
      key: 'translation',
      label: 'Português translation',
      state: pt ? 'pass' : 'warn',
      blocking: false,
      result: pt ? 'present' : 'missing',
    });
    if (!pt) find('translations.pt', 'Portuguese translation missing', 'The page falls back to English until a translation is added and reviewed.', false);
  }

  // 6. audience exclusions are applied by the system (never an author choice)
  if (kind !== 'announcement' && kind !== 'cms_page') {
    add({
      key: 'audience',
      label: 'Audience exclusions',
      state: 'pass',
      blocking: true,
      result: 'applied automatically',
      detail: ALWAYS_EXCLUDED.join(' · '),
    });
  }

  const blocking = findings.filter((f) => f.blocking).length;
  const warnings = findings.filter((f) => !f.blocking).length;
  return { checks, findings, blocking, warnings, ok: blocking === 0 };
}

/** The review checklist every approval has to tick in full (approval also needs a note and a fresh 2FA code). */
export const REVIEW_CHECKLIST: readonly { key: string; label: string }[] = [
  { key: 'claims', label: 'No prohibited claims (risk-free, guaranteed, loss-chasing)' },
  { key: 'terms', label: '18+, “Terms apply” and the key terms are visible next to the offer' },
  { key: 'dates', label: 'Dates and times are real and in UTC' },
  { key: 'audience', label: 'Excluded audiences are unchanged and no consent rule is bypassed' },
  { key: 'translation', label: 'Translations (where present) reviewed' },
];

export { DEMO_CREDITS_LABEL as MARKETING_CREDITS_LABEL };
