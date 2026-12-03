/**
 * REFERRALS / AFFILIATE PROGRAM — published terms (typed config shared by the API and the web, so both always agree).
 *
 * Everything the referral programme pays is in DEMO credits: a play balance with NO cash value that is never bought,
 * withdrawn or converted to / from USDT and never touches the USDT ledger, wallet balances, pool or fee ledgers. The
 * commission is a published percentage of the platform fee rows of the invited players' qualifying Global Pool entries
 * (read-only: the fee ledger is never written by this module). Where the Figma frames (PUB-11, USR-R1…R5) show USDT,
 * the web mirrors the layout and shows DEMO credits instead.
 *
 * THE NUMBERS BELOW ARE DEMO PLACEHOLDERS taken from the Figma frames and demo-data.md. The commission model (the rate,
 * the 12-month window, tiers if any), the minimum payout, the KYC level required and the payout currency are the
 * OWNER's decision. The rate is fixed, published and identical for every player: there is no per-user rate, no hidden
 * term and no admin override. A payout is only ever a REQUEST; its execution stays disabled while
 * `REAL_MONEY_ENABLED=false` (this build).
 */
import { DEMO_CREDITS_CURRENCY, DEMO_CREDITS_LABEL } from '../fair/credits';
import { ENTRY_PRICE, PLATFORM_FEE_PER_ENTRY } from '../fees';

export const REFERRAL_CURRENCY = DEMO_CREDITS_CURRENCY;
export const REFERRAL_CREDITS_LABEL = DEMO_CREDITS_LABEL;
/** Version of the affiliate terms a player confirms when requesting a payout. */
export const REFERRAL_TERMS_VERSION = '2026-12-01.1';
export const REFERRAL_PLACEHOLDER_NOTE =
  'DEMO placeholder values — the commission rate, the 12-month window, the minimum payout and the KYC level are the owner’s decision.';
/** Shown wherever a payout is requested or listed: nothing is ever paid out in this build. */
export const PAYOUT_EXECUTION_DISABLED = 'Payout execution is disabled in this DEMO build.';
/**
 * What a filed request really is in this build (verify wave 3, claim d — the old copy said no review existed).
 *
 * A request RESERVES its amount and is reviewed by TWO admins in the DEMO admin console (one proposes, a different admin
 * confirms, each with a written reason): they can approve or reject it. An approval only marks the request approved — nothing is
 * paid, credited or converted, because payout execution is disabled; the amount stays reserved. A rejection releases the amount
 * and shows the player the neutral reason category the admins chose (never the admins' own words). The player can cancel a
 * request only while it is still Requested (referral-payouts.service.ts refuses it afterwards). A referral held by a fraud
 * check earns nothing until an admin releases the hold; if an admin confirms the fraud, the referral is voided and never earns.
 * This one wording is used by the API notice, the payout page, the affiliate programme page and the invited-players page.
 */
export const PAYOUT_EXECUTION_DISABLED_DETAIL =
  'In this DEMO build a payout request reserves its amount and is reviewed by two admins in the DEMO admin console, who can approve or reject it with a written reason. An approval only marks the request approved (the amount stays reserved): nothing is paid, credited or converted, because payout execution is disabled. A rejected request releases the amount and shows you the reason category the admins chose. You can cancel a request only while it is still Requested. DEMO credits have no cash value.';
/** The fraud-hold sentence of the invited-players page and the affiliate terms. */
export const FRAUD_HOLD_NOTE =
  'A player held by a fraud check earns nothing until an admin releases the hold. If an admin confirms the fraud, the referral is voided and never earns.';
/** Where a request can be cancelled. */
export const PAYOUT_CANCEL_NOTE =
  'You can cancel a request yourself only while it is still Requested; once it is Approved or Rejected it can no longer be cancelled.';

export type KycLevelKey = 'none' | 'level_1' | 'level_2' | 'level_3';
export const KYC_ORDER: readonly KycLevelKey[] = ['none', 'level_1', 'level_2', 'level_3'];

export const REFERRAL_PROGRAM = {
  /** 20 % of the platform fee of a qualifying entry. */
  rateBps: 2000,
  ratePercent: '20',
  /** Platform fee per qualifying entry (read from the fee ledger; this is the published example). */
  platformFeePerEntry: PLATFORM_FEE_PER_ENTRY,
  entryPrice: ENTRY_PRICE,
  /** Commission per entry at the published numbers: 0.05 × 20 % = 0.01. */
  commissionPerEntry: '0.01',
  /** Commission runs this many months from the invited player's sign-up (UTC). */
  earningMonths: 12,
  /** The invited player must reach this KYC level before commission starts. */
  minKycToEarn: 'level_1' as KycLevelKey,
  /** The referrer needs this KYC level (and 2FA) to request a payout. */
  minKycToPayout: 'level_2' as KycLevelKey,
  minimumPayout: '20.00',
  payoutFee: '0.00',
  twoFactorRequired: true,
  /** One open payout request at a time. */
  oneOpenRequest: true,
  /** Repeat clicks from one device on the same UTC day count once. */
  clickDedupe: 'once per device per UTC day',
  /** ≥ this many sign-ups from one network address for one referrer within `ipClusterWindowDays` are put under review. */
  ipClusterThreshold: 3,
  ipClusterWindowDays: 7,
  codeMinLength: 4,
  codeMaxLength: 16,
  /** A player can only be attributed once, at onboarding; it is never re-assigned. */
  attributedAt: 'onboarding',
} as const;

// ── share channels (the `src` query parameter of the link) ─────────────────────────────────────────────────────────

export const REFERRAL_CHANNELS = ['link', 'telegram', 'x', 'email', 'qr'] as const;
export type ReferralChannel = (typeof REFERRAL_CHANNELS)[number];
export const REFERRAL_CHANNEL_LABEL: Record<ReferralChannel, string> = {
  link: 'Copied link',
  telegram: 'Telegram',
  x: 'X',
  email: 'Email',
  qr: 'QR code',
};

// ── statistics ranges ─────────────────────────────────────────────────────────────────────────────────────────────

export const STATS_RANGES = ['7d', '30d', '90d'] as const;
export type StatsRange = (typeof STATS_RANGES)[number];
export const STATS_RANGE_DAYS: Record<StatsRange, number> = { '7d': 7, '30d': 30, '90d': 90 };
export const STATS_RANGE_LABEL: Record<StatsRange, string> = {
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
};

// ── invited users ─────────────────────────────────────────────────────────────────────────────────────────────────

export const INVITED_FILTERS = ['all', 'active', 'inactive', 'unverified'] as const;
export type InvitedFilter = (typeof INVITED_FILTERS)[number];
export const INVITED_FILTER_LABEL: Record<InvitedFilter, string> = {
  all: 'All',
  active: 'Active',
  inactive: 'Inactive',
  unverified: 'Unverified',
};
/** A referred player is "active" when they made a qualifying entry in the last N days. */
export const ACTIVE_WINDOW_DAYS = 30;

export const INVITED_STATUSES = ['active', 'inactive', 'unverified', 'under_review'] as const;
export type InvitedStatus = (typeof INVITED_STATUSES)[number];

// ── payouts ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const PAYOUT_STATUSES = ['requested', 'approved', 'rejected', 'cancelled', 'paid'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export const PAYOUT_STATUS_LABEL: Record<PayoutStatus, string> = {
  requested: 'Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  paid: 'Paid',
};
/** A request in these states reserves its amount (it cannot be requested twice). */
export const PAYOUT_RESERVING: readonly PayoutStatus[] = ['requested', 'approved', 'paid'];
/** A request in these states is "open": at most one per player. */
export const PAYOUT_OPEN: readonly PayoutStatus[] = ['requested', 'approved'];

// ── fraud rules (rule-based, recorded as flags, visible to admin review) ─────────────────────────────────────────

export const FRAUD_RULES = [
  'self_referral',
  'shared_wallet',
  'shared_ip',
  'ip_cluster',
  'duplicate_device',
] as const;
export type FraudRule = (typeof FRAUD_RULES)[number];
export type FraudSeverity = 'block' | 'review';

export const FRAUD_RULE_INFO: Record<
  FraudRule,
  { severity: FraudSeverity; label: string; description: string }
> = {
  self_referral: {
    severity: 'block',
    label: 'Self-referral',
    description: 'The invited account is the code owner’s own account.',
  },
  shared_wallet: {
    severity: 'block',
    label: 'Shared wallet',
    description: 'The invited account has the same linked wallet address as the code owner.',
  },
  shared_ip: {
    severity: 'review',
    label: 'Shared network address',
    description:
      'The sign-up came from a network address the code owner also used in the last 30 days.',
  },
  ip_cluster: {
    severity: 'review',
    label: 'Sign-up cluster',
    description: `Several sign-ups for the same code came from one network address within ${REFERRAL_PROGRAM.ipClusterWindowDays} days.`,
  },
  duplicate_device: {
    severity: 'review',
    label: 'Duplicate device',
    description:
      'The sign-up has the same device fingerprint and network address as the code owner or another invited account.',
  },
};

export const FRAUD_STATUSES = ['open', 'cleared', 'confirmed'] as const;
export type FraudStatus = (typeof FRAUD_STATUSES)[number];

/** Referral row status: `active` earns, `under_review` is held for admin review, `void` never earns. */
export const REFERRAL_STATUSES = ['active', 'under_review', 'void'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

// ── calculator (PUB-11) defaults ──────────────────────────────────────────────────────────────────────────────────

export const CALCULATOR = {
  defaults: { players: 40, entriesPerPlayer: 120 },
  min: { players: 0, entriesPerPlayer: 0 },
  max: { players: 100_000, entriesPerPlayer: 5_000 },
  scenarios: [
    { key: 'starter', label: 'Starter · 10 players', players: 10, entriesPerPlayer: 120 },
    { key: 'growing', label: 'Growing · 40 players', players: 40, entriesPerPlayer: 120 },
    { key: 'established', label: 'Established · 250 players', players: 250, entriesPerPlayer: 120 },
  ],
} as const;
