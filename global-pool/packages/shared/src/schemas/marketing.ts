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
import {
  ANNOUNCEMENT_LINK_HELP,
  isAnnouncementLinkAllowed,
  offerWording,
  resolveLinkPath,
  scanCopy,
  scanEssentialNotice,
  scanPublicPageInvitation,
  type CopyHit,
} from './marketing-copy';
import { plainPublicText, publicTextIssue, publicTextProblem, type PublicTextIssue } from './public-text';

export * from './marketing-copy';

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
/** What the guard's message names ("…is not allowed in marketing text"). */
export const MARKETING_TEXT_SUBJECT = 'marketing text';
/**
 * EVERY free text of EVERY marketing kind (title, message, headline, eyebrow, body, call-to-action label, name, CMS title and body, each
 * translation) goes through the SAME best-effort guard as the S5 / S6 status texts (verify4 security#0): no link or web address of any
 * shape, e-mail address, @handle, wallet address, phone number, IP literal, markup (HTML, markdown links, entities) and no request for a
 * password, code, recovery phrase or "verify / confirm / update your wallet / account / password". Applied here so the web form and the
 * API share it, and again as the BLOCKING M6 check `public_text` (an old stored item cannot be approved).
 */
const copy = (max: number) => plainPublicText(text(max), MARKETING_TEXT_SUBJECT);
/**
 * A same-site path only (never an external link, never a protocol-relative URL). The path must also RESOLVE: no `.` / `..`
 * segment (however it is spelled: `%2e`, `%252e`, a full-width dot, trailing dots), no `//`, no backslash, no control or
 * invisible character and no scheme — see `resolveLinkPath` (verify wave 3 pass 2, security#1).
 */
export const internalPathSchema = z
  .string()
  .trim()
  .max(120)
  .regex(/^\/(?!\/)[A-Za-z0-9\-._~/?=&#%]*$/, { error: 'Use a path on this site, for example /promotions' })
  .refine((v) => resolveLinkPath(v) !== null, {
    error: 'Use a plain path: no “.” or “..” segments (also when written as %2e), no “//”, no backslash',
  });
const isoDate = z.iso.datetime({ offset: true });

/**
 * Who a banner / promotion / campaign is shown to. The exclusions below apply to EVERY segment and cannot be switched off.
 * There is NO loyalty-tier segment (verify wave 3, security#8): a tier tracks play volume, so promotions aimed at the
 * highest-volume players are a vulnerable-customer risk. `vip_members` survives only as a RETIRED value of old stored content:
 * it reaches nobody, the schemas refuse it and the automated check blocks a version that still names it.
 */
export const MARKETING_SEGMENTS = [
  'all_visitors',
  'members',
  'new_players',
  'opted_in_members',
] as const;
export type MarketingSegment = (typeof MARKETING_SEGMENTS)[number];
/** Segment values an OLD stored version may still carry (never offered, never delivered). */
export const RETIRED_SEGMENTS = ['vip_members'] as const;
export const MARKETING_SEGMENT_LABEL: Record<MarketingSegment | (typeof RETIRED_SEGMENTS)[number], string> = {
  all_visitors: 'All visitors',
  members: 'Signed-in players',
  new_players: 'New players (account under 30 days)',
  opted_in_members: 'Players who opted in to marketing',
  vip_members: 'VIP members (retired: reaches nobody)',
};
export const ALWAYS_EXCLUDED = [
  'Self-excluded and cooling-off players',
  'Visitors in restricted regions (geo-blocked; no workaround hints)',
  'Players under an active responsible-gaming limit block or an account suspension',
  'Accounts that did not complete onboarding or confirm 18+',
] as const;
export const MARKETING_CONSENT_NOTE =
  'Marketing messages reach only players with a recorded opt-in, who can switch Promotions off any time in Account > Notifications; never sent to self-excluded, cooling-off, restricted or non-consenting players. Service notices are separate.';

/**
 * Who a service notice (announcement) reaches, by TYPE (verify wave 3 security#1, verify3 security#0). The author picks the type,
 * so the type decides how far a notice may travel, and only the one that must reach everybody goes everywhere:
 *
 *  - REGULATORY (a legal / licence / terms notice): every ACTIVE account, self-excluded and cooling-off players included — the only
 *    type that reaches players who cannot play;
 *  - MAINTENANCE and WARNING (operational notices): signed-in players who finished onboarding and 18+ confirmation and who are NOT
 *    self-excluded, cooling off, suspended or gaming-blocked — a player who cannot play has nothing to act on, so these never
 *    reach them. Restricted-region players are still reached (they can sign in and withdraw; owner question);
 *  - INFO: like marketing — only players with the recorded in-app opt-in, never self-excluded or cooling-off players.
 *
 * The site banner, when selected, is shown to every visitor whatever the type. All three non-info types are "essential": they get
 * the stricter second scan (no play / return wording, a service topic is required) and a checklist item of their own.
 */
export const ANNOUNCEMENT_ESSENTIAL_TYPES = ['maintenance', 'warning', 'regulatory'] as const;
export const isEssentialAnnouncement = (type: unknown): boolean =>
  (ANNOUNCEMENT_ESSENTIAL_TYPES as readonly unknown[]).includes(type);
export type AnnouncementAudienceTier = 'every_account' | 'active_players' | 'opted_in';
/** Delivery tier of an announcement type; an unknown type is the narrowest tier (fail closed). */
export function announcementAudienceTier(type: unknown): AnnouncementAudienceTier {
  if (type === 'regulatory') return 'every_account';
  if (type === 'maintenance' || type === 'warning') return 'active_players';
  return 'opted_in';
}
export const ANNOUNCEMENT_TIER_NOTE: Record<AnnouncementAudienceTier, string> = {
  every_account:
    'In-app: every active account, self-excluded and cooling-off players included (a regulatory notice is the only type that may reach them). Site banner: every visitor.',
  active_players:
    'In-app: signed-in players who finished onboarding and are not self-excluded, cooling off, suspended or gaming-blocked. Self-excluded and cooling-off players never receive it. Site banner: every visitor.',
  opted_in:
    'In-app: only players with a recorded opt-in (Promotions switched on in Account > Notifications) who are not self-excluded or cooling off. Site banner: every visitor.',
};
export const ANNOUNCEMENT_TIER_LABEL: Record<AnnouncementAudienceTier, string> = {
  every_account: 'Every active account',
  active_players: 'Active players (not excluded, cooling off or suspended)',
  opted_in: 'Opted-in players only',
};
/** What the audience preview says for ONE type (exactly who gets it). */
export const announcementAudienceNote = (type: unknown): string => ANNOUNCEMENT_TIER_NOTE[announcementAudienceTier(type)];
/** Every announcement type with who receives it (the audience preview lists all four). */
export const ANNOUNCEMENT_AUDIENCE_BY_TYPE: readonly {
  type: AnnouncementType;
  tier: AnnouncementAudienceTier;
  label: string;
  note: string;
}[] = (['regulatory', 'maintenance', 'warning', 'info'] as const).map((type) => {
  const tier = announcementAudienceTier(type);
  return { type, tier, label: ANNOUNCEMENT_TIER_LABEL[tier], note: ANNOUNCEMENT_TIER_NOTE[tier] };
});
/**
 * Kept for older readers: `essential` is the maintenance / warning / regulatory sentence, `info` the opt-in one. New code uses
 * `announcementAudienceNote(type)` — a maintenance notice and a regulatory notice do NOT reach the same accounts.
 */
export const ANNOUNCEMENT_AUDIENCE_NOTE = {
  essential:
    'Regulatory notice: every active account, self-excluded and cooling-off players included. Maintenance and warning notices: active players only (never self-excluded, cooling-off, suspended or not-onboarded accounts). Site banner: every visitor.',
  info: ANNOUNCEMENT_TIER_NOTE.opted_in,
} as const;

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
  name: copy(80),
  placement: z.enum(BANNER_PLACEMENTS),
  /** Lobby hero only (1–3). */
  slot: z.number().int().min(1).max(LOBBY_HERO_SLOTS).nullable(),
  eyebrow: copy(60).nullable(),
  headline: copy(90),
  body: copy(220).nullable(),
  ctaLabel: copy(30),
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
  headline: copy(90),
  body: copy(400),
  ctaLabel: copy(30).nullable(),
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
  title: copy(90),
  message: copy(500),
  /** Informational pages only (a service notice is not an advertisement): see ANNOUNCEMENT_LINK_PATHS. */
  statusHref: internalPathSchema.refine(isAnnouncementLinkAllowed, { error: ANNOUNCEMENT_LINK_HELP }).nullable(),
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
  name: copy(60),
  category: z.literal('marketing'),
  title: copy(70),
  body: copy(240),
  ctaLabel: copy(30).nullable(),
  ctaHref: internalPathSchema.nullable(),
  /** Marketing campaigns only ever reach opted-in players; the segment narrows that group further. */
  audience: z.enum(MARKETING_SEGMENTS),
  /** null = right after approval. */
  sendAt: isoDate.nullable(),
  ...compliance,
});
export type NotificationContent = z.infer<typeof notificationContentSchema>;

export const referralCampaignContentSchema = z.strictObject({
  name: copy(80),
  headline: copy(90),
  body: copy(300),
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
/** Every `{token}` in a CMS text that is not one of {@link CMS_TOKENS} (a stray brace pair with other content is a token too). */
export function unknownCmsTokens(value: string): string[] {
  return [...new Set((value.match(/\{[^{}\n]{0,60}\}/gu) ?? []).filter((t) => !(CMS_TOKENS as readonly string[]).includes(t)))];
}

/**
 * CMS pages never take over a page the player app already owns (verify wave 3 pass 2, security#12): the legal pages and the
 * responsible-gaming pages are written and versioned in the app, and so is every other first path segment below. `/promotions`
 * is the one folder CMS pages may live in; the five pages the app already has there are reserved by their exact path.
 * (`test/marketing-copy.test.ts` compares this list with the folders of `apps/web/src/app` so a new player route cannot be forgotten.)
 */
export const CMS_RESERVED_PREFIXES = [
  '/legal',
  '/responsible-gaming',
  '/2fa',
  '/about',
  '/account',
  '/account-recovery',
  '/admin',
  '/affiliates',
  '/age-restricted',
  '/api',
  '/auth-preview',
  '/compliance-preview',
  '/contact',
  '/dashboard',
  '/design-system',
  '/docs',
  '/faq',
  '/favourites',
  '/games',
  '/history',
  '/how-it-works',
  '/leaderboard',
  '/maintenance',
  '/marketing',
  '/networks',
  '/notifications',
  '/official-channels',
  '/onboarding',
  '/pool',
  '/provably-fair',
  '/r',
  '/recently-played',
  '/region-unavailable',
  '/reset-password',
  '/restricted',
  '/security',
  '/sign-in',
  '/sign-up',
  '/status',
  '/support',
  '/transactions',
  '/verify',
  '/vip',
  '/wallet',
  '/winners',
] as const;
export const CMS_RESERVED_EXACT = [
  '/promotions',
  '/promotions/daily',
  '/promotions/rakeback',
  '/promotions/terms',
  '/promotions/tournament',
  '/promotions/welcome',
] as const;

/** true when a CMS page may not use `path` (a page of the player app lives there). */
export function isReservedCmsPath(path: string): boolean {
  const p = path.trim().toLowerCase().replace(/\/+$/u, '');
  if ((CMS_RESERVED_EXACT as readonly string[]).includes(p)) return true;
  return CMS_RESERVED_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}
export const CMS_RESERVED_HELP =
  'This path belongs to a page of the player app (legal, responsible gaming, games, wallet, account, promotions pages that already exist …). Choose another path, for example /promotions/daily-rewards.';

/**
 * A CMS page body is PLAIN TEXT: no HTML, no script, no link, no e-mail, no handle, no wallet address (the guard above) and no token
 * except the two the page renderer fills from the records themselves — `{key_terms_block}` (the linked promotion's terms) and
 * `{rg_link}` (the responsible-gaming link, a path of this site). Anything else in braces is refused.
 */
const cmsBody = copy(6000).refine((v) => unknownCmsTokens(v).length === 0, {
  error: (iss) => `Only ${CMS_TOKENS.join(' and ')} are allowed in braces (found ${unknownCmsTokens(String(iss.input)).join(', ')})`,
});
const pageText = z.strictObject({ title: copy(120), body: cmsBody });
export const cmsPageContentSchema = z.strictObject({
  category: z.enum(CMS_CATEGORIES),
  path: z
    .string()
    .trim()
    .max(80)
    .regex(/^\/[a-z0-9]+(?:[-/][a-z0-9]+)*$/, { error: 'Use lowercase letters, digits and dashes, for example /promotions/daily-rewards' })
    .refine((v) => !isReservedCmsPath(v), { error: CMS_RESERVED_HELP }),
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
  /** A failing blocking check stops APPROVAL (not submission); a warning never does. */
  blocking: boolean;
  /** Short result: "2 found", "present", "urgency wording". */
  result: string;
  detail: string | null;
  /**
   * true = a POLICY the system applies on send / on delivery (shown as "Policy · enforced at dispatch"), not a check this
   * report verified. Its `state` stays 'pass' only so older readers keep working: it must never be drawn as a green check.
   */
  policy?: boolean;
}
export interface MarketingFinding {
  n: number;
  field: string;
  title: string;
  detail: string;
  blocking: boolean;
  /** The key of the check that raised it, when the finding belongs to one of the hard text rules (`public_text`). */
  check?: string;
}
export interface MarketingCheckReport {
  checks: MarketingCheck[];
  findings: MarketingFinding[];
  blocking: number;
  warnings: number;
  /** true when there is nothing blocking (= the item CAN be approved; it can always be submitted). */
  ok: boolean;
  /** What "blocking" means: it blocks approval, not submission (see `BLOCKING_MEANING`). */
  blockingMeaning?: string;
}

/**
 * What "blocking" means in this report (verify wave 3 pass 2, runner#2): a blocking finding blocks APPROVAL, not SUBMISSION. The
 * item can still be submitted for review (it then sits in the queue with its findings), the reviewer cannot approve it while one
 * is open (409 BLOCKING_FINDINGS, and the review screen disables Approve), and the author fixes the text in a new version.
 */
export const BLOCKING_MEANING =
  'A blocking finding blocks approval, not submission: the item can be submitted for review, but cannot be approved while one is open.';

const TOKEN_RE = /\{([a-z_]+)\}/g;

const LINK_KEYS = ['ctaHref', 'termsHref', 'statusHref', 'path'] as const;
const NOT_COPY_KEYS = [...LINK_KEYS, 'keyTerms', 'keyTermsLine', 'programme'];

/** Every string in a content object with its field path (translations and nested objects included). Links are not copy. */
export function textFields(content: unknown, prefix = ''): { field: string; value: string }[] {
  if (typeof content === 'string') return [{ field: prefix, value: content }];
  if (Array.isArray(content)) {
    return content.flatMap((v, i) => textFields(v, `${prefix}[${i}]`));
  }
  if (content && typeof content === 'object') {
    return Object.entries(content as Record<string, unknown>).flatMap(([k, v]) =>
      // links, enums and the derived key terms are not copy
      NOT_COPY_KEYS.includes(k) ? [] : textFields(v, prefix ? `${prefix}.${k}` : k),
    );
  }
  return [];
}

/** The link fields of a content object (`ctaHref`, `termsHref`, `statusHref`, a CMS `path`): scanned like copy, wherever they sit. */
export function linkFields(content: unknown, prefix = ''): { field: string; value: string }[] {
  if (Array.isArray(content)) return content.flatMap((v, i) => linkFields(v, `${prefix}[${i}]`));
  if (content && typeof content === 'object') {
    return Object.entries(content as Record<string, unknown>).flatMap(([k, v]) => {
      const path = prefix ? `${prefix}.${k}` : k;
      if ((LINK_KEYS as readonly string[]).includes(k)) return typeof v === 'string' && v.trim() ? [{ field: path, value: v }] : [];
      return typeof v === 'object' ? linkFields(v, path) : [];
    });
  }
  return [];
}

const PUBLIC_TEXT_KEYS: Record<Exclude<MarketingKind, 'cms_page'>, readonly string[]> = {
  banner: ['name', 'eyebrow', 'headline', 'body', 'ctaLabel'],
  promotion: ['headline', 'body', 'ctaLabel'],
  announcement: ['title', 'message'],
  notification: ['name', 'title', 'body', 'ctaLabel'],
  referral_campaign: ['name', 'headline', 'body'],
};

/**
 * Every free text of an item that a player or a visitor can read (or that an admin typed as copy), with its field path: the fields the
 * public-text guard looks at (verify4 security#0). Links, enums, dates, the derived key terms and the programme are NOT copy. Values
 * that are not strings (an old or hand-written row) are skipped.
 */
export function publicTextFields(kind: MarketingKind, content: unknown): { field: string; value: string }[] {
  const c = (content ?? {}) as Record<string, unknown>;
  const out: { field: string; value: string }[] = [];
  const push = (field: string, v: unknown) => {
    if (typeof v === 'string' && v.trim() !== '') out.push({ field, value: v });
  };
  if (kind === 'cms_page') {
    const tr = (c.translations ?? {}) as Record<string, { title?: unknown; body?: unknown } | null | undefined>;
    for (const lang of ['en', 'pt'] as const) {
      push(`translations.${lang}.title`, tr[lang]?.title);
      push(`translations.${lang}.body`, tr[lang]?.body);
    }
    return out;
  }
  for (const key of PUBLIC_TEXT_KEYS[kind]) push(key, c[key]);
  return out;
}

const PUBLIC_TEXT_FINDING_TITLE: Record<PublicTextIssue, string> = {
  html: 'Markup in public text',
  link: 'Link in public text',
  host: 'Web address in public text',
  email: 'E-mail address in public text',
  handle: '@handle in public text',
  ip: 'IP address in public text',
  phone: 'Phone number in public text',
  credential: 'Request for a password, code or recovery phrase',
  account_request: 'Request to verify, confirm or update a wallet, account or password',
  iban: 'Bank account number (IBAN) in public text',
  wallet: 'Wallet address or hash in public text',
};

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
  ctaHref: 'Call-to-action link',
  statusHref: 'Notice link',
  termsHref: 'Terms link',
  path: 'Page path',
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
  const find = (field: string, title: string, detail: string, blocking = true, check?: string) =>
    findings.push({ n: findings.length + 1, field, title, detail, blocking, ...(check ? { check } : {}) });

  // 1. prohibited copy: an ADVISORY word-list scan of the normalised text (links included). The reviewer's checklist is the
  // control; a scan without a match is shown as "no match", never as "verified".
  const schedule = contentSchedule(kind, content);
  const realEnd = !!schedule.endsAt;
  const hits: { field: string; hit: CopyHit }[] = [];
  for (const f of [...textFields(content), ...linkFields(content)]) {
    for (const hit of scanCopy(f.value, { realEnd, serviceNotice: kind === 'announcement' })) hits.push({ field: f.field, hit });
  }
  const blockingHits = hits.filter((h) => h.hit.blocking);
  const warnHits = hits.filter((h) => !h.hit.blocking);
  add({
    key: 'prohibited_terms',
    label: 'Prohibited wording scan (advisory)',
    state: blockingHits.length ? 'fail' : warnHits.length ? 'warn' : 'pass',
    blocking: true,
    result: blockingHits.length
      ? `${blockingHits.length} found`
      : warnHits.length
        ? `${warnHits.length} to check`
        : 'no match',
    detail:
      'A word list cannot catch every phrasing. The scan reads the text after removing look-alike letters, hidden characters and dash or space tricks, but it is advisory: the reviewer’s checklist (“No prohibited claims”) is the control. ' +
      BLOCKING_MEANING,
  });
  for (const h of hits) {
    find(
      h.field,
      `${h.hit.rule.title}: “${h.hit.match}”`,
      `${fieldLabel(h.field)} — ${h.hit.rule.detail}`,
      h.hit.blocking,
    );
  }

  // 1b. public text (fx16, verify4 security#0): no link, e-mail, handle, wallet address, phone number, markup or request for credentials in
  // ANY copy field of ANY kind. Blocking, and re-run at approval, so an item stored before this rule existed cannot be approved. A CMS
  // body may hold only the two tokens the renderer fills ({key_terms_block}, {rg_link}).
  const textProblems: { field: string; issue: PublicTextIssue; problem: string }[] = [];
  for (const f of publicTextFields(kind, content)) {
    const issue = publicTextIssue(f.value);
    if (issue) textProblems.push({ field: f.field, issue, problem: publicTextProblem(f.value, MARKETING_TEXT_SUBJECT) ?? '' });
  }
  const strayTokens: { field: string; tokens: string[] }[] = [];
  if (kind === 'cms_page') {
    for (const f of publicTextFields(kind, content)) {
      if (!f.field.endsWith('.body')) continue;
      const tokens = unknownCmsTokens(f.value);
      if (tokens.length) strayTokens.push({ field: f.field, tokens });
    }
  }
  const publicTextFound = textProblems.length + strayTokens.length;
  add({
    key: 'public_text',
    label: 'Plain public text: no links, contact details, markup or credential requests',
    state: publicTextFound ? 'fail' : 'pass',
    blocking: true,
    result: publicTextFound ? `${publicTextFound} found` : 'plain text',
    detail:
      'Every text a player can read must be plain text: no link or web address, e-mail address, @handle, wallet address, phone number, HTML or markdown, and no request to enter, send, verify or confirm a password, code, recovery phrase, wallet or account. ' +
      (kind === 'cms_page' ? 'A CMS page body may use only the tokens ' + CMS_TOKENS.join(' and ') + '. ' : '') +
      'This is a best-effort shape check, not a security boundary: the reviewer reads the text too. ' +
      BLOCKING_MEANING,
  });
  for (const p of textProblems) {
    find(p.field, `${PUBLIC_TEXT_FINDING_TITLE[p.issue]}`, `${fieldLabel(p.field)} — ${p.problem}. Rewrite it as plain text.`, true, 'public_text');
  }
  for (const t of strayTokens) {
    find(t.field, 'Unknown token in a page body', `${fieldLabel(t.field)} — ${t.tokens.join(', ')} is not a token. Only ${CMS_TOKENS.join(' and ')} are filled in.`, true, 'public_text');
  }

  // 1c. a PUBLIC PAGE (CMS) may describe a bonus, a deposit limit or a draw but not invite (fx18, verify4 runner#3): it is shown to everybody,
  // self-excluded and cooling-off players included. The inviting forms only (an imperative with its target, "play now", "we miss you",
  // "claim your seat"): never the nouns, so a terms page still says "bonus", "deposit" and "round". The add-funds calls are the
  // `funds_call` rule of the prohibited scan, which every kind gets.
  if (kind === 'cms_page') {
    const invites: { field: string; words: string[] }[] = [];
    for (const f of publicTextFields(kind, content)) {
      const words = scanPublicPageInvitation([f.value]);
      if (words.length) invites.push({ field: f.field, words });
    }
    add({
      key: 'public_page_wording',
      label: 'Public page: describes, never invites to play, enter, claim or come back (advisory)',
      state: invites.length ? 'fail' : 'pass',
      blocking: true,
      result: invites.length ? `${invites.length} found` : 'no invitation',
      detail:
        'A page is shown to everybody, self-excluded and cooling-off players included. It may DESCRIBE a bonus, a limit, a draw or a round, but not invite: no “play now”, “start playing”, “we miss you”, “return to the tables”, “claim your seat”, “join the next draw”, “enter round 1250 now”, “claim your welcome bonus”. English wording only: the reviewer reads the Português text. ' +
        BLOCKING_MEANING,
    });
    for (const i of invites) {
      find(
        i.field,
        'Invitation to play, enter, claim or come back in a public page',
        `${fieldLabel(i.field)} — “${i.words.slice(0, 4).join('”, “')}”: a page can reach self-excluded players. Describe what the product is instead of asking the reader to act.`,
        true,
        'public_page_wording',
      );
    }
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
  if (kind !== 'cms_page') {
    const countdown = c.countdown as string | undefined;
    const needsEnd = countdown === 'schedule' || countdown === 'promotion_end';
    // "looping timer" only when a countdown is actually set and the copy says it restarts; urgency copy alone is "urgency wording"
    const looping = !!countdown && countdown !== 'none' && blockingHits.some((h) => h.hit.rule.loops);
    const urgency = blockingHits.some((h) => h.hit.rule.title === 'Fake urgency');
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
    } else if (urgency) {
      state = 'fail';
      result = 'urgency wording';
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
    const a = c as {
      type?: string;
      title?: string;
      message?: string;
      statusHref?: string | null;
      channels?: { siteBanner?: boolean; inApp?: boolean };
    };
    const offer = textFields({ title: a.title, message: a.message })
      .map((f) => ({ f, word: offerWording(f.value) }))
      .find((x) => x.word);
    const href = typeof a.statusHref === 'string' ? a.statusHref.trim() : '';
    // judged on the RESOLVED path ('/legal/../games' is a game), and the offer wording scan reads the resolved path too
    const resolved = href === '' ? null : resolveLinkPath(href);
    const linkBad = href !== '' && (resolved === null || !isAnnouncementLinkAllowed(href) || offerWording(resolved) !== null);
    add({
      key: 'service_notice',
      label: 'Plain service notice (no offers, informational link only)',
      state: offer || linkBad ? 'fail' : 'pass',
      blocking: true,
      result: offer ? 'offer wording' : linkBad ? 'link not allowed' : 'plain language',
    });
    if (offer)
      find(
        offer.f.field,
        'Promotional wording in a service notice',
        `“${offer.word}”: service notices cannot include offers, calls to play or deposit, or bonus links — they can reach self-excluded players.`,
      );
    if (linkBad) find('statusHref', 'Link not allowed in a service notice', ANNOUNCEMENT_LINK_HELP);
    const channels = !!a.channels?.siteBanner || !!a.channels?.inApp;
    add({
      key: 'channels',
      label: 'At least one channel',
      state: channels ? 'pass' : 'fail',
      blocking: true,
      result: channels ? 'ok' : 'none selected',
    });
    if (!channels) find('channels', 'No channel selected', 'Choose the site banner, the in-app notification, or both.');
    const essential = isEssentialAnnouncement(a.type);
    if (essential) {
      // verify3 security#0: an essential notice (maintenance, warning, regulatory) may reach players who cannot play, so it is
      // scanned a second time — no play / entry / return wording, offer, add-funds call, game, seat, table, round or draw — and it
      // must name a service topic. Advisory like every scan: the reviewer's "this really is a service notice" item is the control.
      const scan = scanEssentialNotice([a.title ?? '', a.message ?? '']);
      const bad = scan.wording.length > 0;
      const noTopic = !scan.hasServiceTopic;
      add({
        key: 'essential_notice',
        label: 'Essential notice: service topic only, no play wording (advisory)',
        state: bad || noTopic ? 'fail' : 'pass',
        blocking: true,
        result: bad ? 'play or offer wording' : noTopic ? 'no service topic' : 'service topic',
        detail:
          'Maintenance, warning and regulatory notices can reach players who cannot play, so they may only talk about the service: no “play”, “join”, “come back”, “we miss you”, game names, seats, tables, rounds, draws, the pool, prizes or offers, and the text must name what it is about (maintenance, security, a statement, limits, a legal notice …). ' +
          BLOCKING_MEANING,
      });
      if (bad)
        find(
          'message',
          'Play or return-to-play wording in an essential notice',
          `“${scan.wording.slice(0, 4).join('”, “')}”: an essential notice can reach self-excluded and cooling-off players. It must not invite anyone to play, enter, join or come back — rewrite it as a plain service statement.`,
        );
      if (noTopic)
        find(
          'message',
          'Essential notice names no service topic',
          'Say what the notice is about: maintenance or downtime, security or account access, a statement, limits, or a legal / regulatory change.',
        );
    }
    if (!essential && a.channels?.siteBanner) {
      // fx16 (verify4 security#2): the site banner of ANY type is shown to every visitor, self-excluded and cooling-off players included,
      // so an INFO notice with the banner on gets the inviting-wording scan of the essential types (not the "names a service topic" rule)
      const banner = scanEssentialNotice([a.title ?? '', a.message ?? '']);
      const bad = banner.wording.length > 0;
      add({
        key: 'site_banner_notice',
        label: 'Site banner: no play wording (shown to every visitor, advisory)',
        state: bad ? 'fail' : 'pass',
        blocking: true,
        result: bad ? 'play or offer wording' : 'plain language',
        detail:
          'The site banner is shown to every visitor, self-excluded and cooling-off players included, whatever the type: no invitation to play, join, enter, claim, bet or come back, no offer, no game title and no news of the catalogue. ' +
          BLOCKING_MEANING,
      });
      if (bad)
        find(
          'message',
          'Play or return-to-play wording in a site banner',
          `“${banner.wording.slice(0, 4).join('”, “')}”: the site banner is shown to every visitor, including self-excluded players. Rewrite it as a plain statement, or switch the site banner off.`,
        );
    }
    add({
      key: 'service_audience',
      label: 'Who receives it',
      state: 'pass',
      blocking: false,
      policy: true,
      result: ANNOUNCEMENT_TIER_LABEL[announcementAudienceTier(a.type)].toLowerCase(),
      detail: announcementAudienceNote(a.type),
    });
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
      blocking: false,
      policy: true,
      result: 'policy · enforced at dispatch',
      detail: MARKETING_CONSENT_NOTE,
    });
  }
  if (kind === 'cms_page') {
    const cmsPath = typeof c.path === 'string' ? c.path : '';
    const reserved = cmsPath !== '' && isReservedCmsPath(cmsPath);
    add({
      key: 'cms_path',
      label: 'Page path is free',
      state: reserved ? 'fail' : 'pass',
      blocking: true,
      result: reserved ? 'reserved path' : 'ok',
      detail: reserved ? CMS_RESERVED_HELP : 'One live page per path is enforced when a version is approved.',
    });
    if (reserved) find('path', 'Reserved page path', CMS_RESERVED_HELP);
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

  // 6. audience: a retired segment (a loyalty tier) is refused; the exclusions are a POLICY the system applies on delivery
  const audience = c.audience;
  if (typeof audience === 'string' && !(MARKETING_SEGMENTS as readonly string[]).includes(audience)) {
    add({ key: 'audience_segment', label: 'Audience segment', state: 'fail', blocking: true, result: 'segment not available' });
    find(
      'audience',
      'Audience segment not available',
      'Loyalty-tier targeting (VIP members) was removed: a tier tracks play volume. Choose another segment.',
    );
  }
  if (kind !== 'announcement' && kind !== 'cms_page') {
    add({
      key: 'audience',
      label: 'Audience exclusions',
      state: 'pass',
      blocking: false,
      policy: true,
      result: 'policy · enforced at dispatch',
      detail: ALWAYS_EXCLUDED.join(' · '),
    });
  }

  const blocking = findings.filter((f) => f.blocking).length;
  const warnings = findings.filter((f) => !f.blocking).length;
  return { checks, findings, blocking, warnings, ok: blocking === 0, blockingMeaning: BLOCKING_MEANING };
}

/** The review checklist every approval has to tick in full (approval also needs a note and a fresh 2FA code). */
export const REVIEW_CHECKLIST: readonly { key: string; label: string }[] = [
  { key: 'claims', label: 'No prohibited claims (risk-free, guaranteed, loss-chasing)' },
  { key: 'terms', label: '18+, “Terms apply” and the key terms are visible next to the offer' },
  { key: 'dates', label: 'Dates and times are real and in UTC' },
  { key: 'audience', label: 'Excluded audiences are unchanged and no consent rule is bypassed' },
  { key: 'translation', label: 'Translations (where present) reviewed' },
];

/**
 * The item an ANNOUNCEMENT adds to the checklist (verify3 security#0): the scanner is advisory and the author chooses the type, so the
 * reviewer confirms in so many words that this is a service notice and not a promotion — before it can reach anybody.
 */
export const SERVICE_NOTICE_CHECK = {
  key: 'service_notice',
  label: 'This really is a service notice (maintenance, safety or a legal notice) — not a promotion, an invitation to play or a way to bring players back',
} as const;

/**
 * The checklist for one kind of item: the five common items, plus the service-notice confirmation for every announcement. Approval
 * is refused (400 `VALIDATION_FAILED`, `field: checklist`) until each one is ticked.
 */
export function reviewChecklistFor(kind: string): readonly { key: string; label: string }[] {
  return kind === 'announcement' ? [...REVIEW_CHECKLIST, SERVICE_NOTICE_CHECK] : REVIEW_CHECKLIST;
}

export { DEMO_CREDITS_LABEL as MARKETING_CREDITS_LABEL };
