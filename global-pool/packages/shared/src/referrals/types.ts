/** REFERRALS — API view contracts shared by the API and the web (DEMO credits only; decimal strings, ISO times). */
import type {
  FraudRule,
  FraudSeverity,
  FraudStatus,
  InvitedFilter,
  InvitedStatus,
  KycLevelKey,
  PayoutStatus,
  ReferralChannel,
  ReferralStatus,
  StatsRange,
} from './terms';

export type ReferralBlockedReason =
  'onboarding' | 'suspended' | 'cooling_off' | 'self_excluded' | 'region' | 'funds_hold';

/** Whether the player can accrue / request payouts right now — information only, the server enforces each write. */
export interface ReferralEligibility {
  canRequest: boolean;
  blocked: { reason: ReferralBlockedReason; endsAt: string | null } | null;
}

/** The part every referral view shares (DEMO labelling, server time, terms version). */
export interface ReferralBase {
  currency: 'DEMO';
  label: string;
  cashValue: false;
  isDemo: true;
  serverTime: string;
  termsVersion: string;
  eligibility: ReferralEligibility;
}

export interface ReferralCodeView {
  code: string;
  /** Absolute link (`APP_URL` of the API) and the path the web uses. */
  link: string;
  path: string;
  createdAt: string;
}

/** "You joined with code X, invited by …" (what the invited player is shown). Never contains fraud information. */
export interface AttributionView {
  code: string;
  inviterMasked: string;
  inviterInitials: string;
  since: string;
  /** End of the inviter's 12-month commission window (information for the invited player). */
  channel: ReferralChannel;
}

export interface EarningsSummary {
  /** Everything earned so far, including pending: paidOut + inReview + available + pending. */
  lifetime: string;
  /** Settled commission that is not yet in a payout request. */
  available: string;
  /** Commission of rounds that have not settled yet. */
  pending: string;
  /** Reserved by open payout requests. */
  inReview: string;
  /** Always 0.00 while payout execution is disabled. */
  paidOut: string;
  /** Rounds whose commission is still pending (newest first, at most 5). */
  pendingRounds: { number: number; status: string; commission: string }[];
}

export interface PayoutRequirement {
  key: 'minimum' | 'kyc' | 'two_factor' | 'account' | 'open_request';
  met: boolean;
  label: string;
  detail: string;
}

export interface PayoutRules {
  minimum: string;
  fee: string;
  kycLevel: KycLevelKey;
  currentKyc: KycLevelKey;
  twoFactorEnabled: boolean;
  /** The step-up purpose the web asks for. */
  stepUpPurpose: 'referral_payout';
}

export interface OverviewView extends ReferralBase {
  code: ReferralCodeView;
  attribution: AttributionView | null;
  kpis: {
    clicks: { total: number; last30: number };
    signUps: { total: number; last30: number; ofClicksPercent: string | null };
    verified: { total: number; unverified: number };
    active: { total: number };
  };
  earnings: EarningsSummary;
  payout: {
    canRequest: boolean;
    requirements: PayoutRequirement[];
    rules: PayoutRules;
  };
}

// ── statistics ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface StatKpi {
  value: string;
  previous: string;
  changePercent: string | null;
}

export interface StatsView extends ReferralBase {
  range: StatsRange;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  kpis: { clicks: StatKpi; signUps: StatKpi; verified: StatKpi; earned: StatKpi };
  signUpsOfClicksPercent: string | null;
  verifiedOfSignUpsPercent: string | null;
  pendingTotal: string;
  funnel: {
    key: 'clicks' | 'signUps' | 'verified' | 'firstEntry';
    label: string;
    value: number;
    note: string;
  }[];
  /** One entry per UTC day of the range; `amount` is commission accrued that day, `pending` commission of open rounds. */
  daily: { date: string; amount: string; pending: string }[];
  dailyTotal: string;
  notes: { date: string; kind: 'cancelled' | 'pending'; text: string }[];
  channels: {
    channel: ReferralChannel;
    label: string;
    clicks: number;
    signUps: number;
    conversionPercent: string | null;
  }[];
  active: { count: number; verified: number };
}

// ── invited users ───────────────────────────────────────────────────────────────────────────────────────────────

export interface InvitedRow {
  id: string;
  initials: string;
  handleMasked: string;
  joinedAt: string;
  kyc: KycLevelKey;
  status: InvitedStatus;
  /** Settled-round totals: qualifying entries, platform fees they paid and the commission earned from them. */
  entries: number;
  fees: string;
  commission: string;
  /** End of this player's 12-month commission window; null while they have not completed KYC (it starts after). */
  earningUntil: string | null;
  startsAfterKyc: boolean;
  isDemo: boolean;
}

export interface InvitedView extends ReferralBase {
  filter: InvitedFilter;
  counts: Record<InvitedFilter, number>;
  items: InvitedRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Totals over ALL invited players (not just the page). */
  totals: { players: number; entries: number; fees: string; commission: string };
}

// ── earnings ────────────────────────────────────────────────────────────────────────────────────────────────────

export type RoundEarningState = 'pending' | 'available' | 'cancelled' | 'skipped' | 'paused';

export interface RoundEarning {
  roundNumber: number;
  roundStatus: string;
  state: RoundEarningState;
  entries: number;
  fees: string;
  commission: string;
  /** Round settlement time (accrued rows) or null. */
  settledAt: string | null;
  note: string;
  isDemo: boolean;
}

export interface EarningsView extends ReferralBase {
  summary: EarningsSummary;
  monthly: { month: string; amount: string; partial: boolean }[];
  /** "How your 20% is calculated" for the current UTC month (settled rounds only). */
  worked: {
    month: string;
    entries: number;
    feePerEntry: string;
    fees: string;
    ratePercent: string;
    commission: string;
  };
  rounds: { items: RoundEarning[]; total: number; page: number; pageSize: number };
}

// ── payouts ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PayoutRow {
  id: string;
  reference: string;
  amount: string;
  status: PayoutStatus;
  requestedAt: string;
  decidedAt: string | null;
  /** Reason of a rejection (plain language) — null otherwise. */
  reason: string | null;
  isDemo: boolean;
}

export interface PayoutsView extends ReferralBase {
  summary: EarningsSummary;
  requirements: PayoutRequirement[];
  rules: PayoutRules;
  /** The largest amount that can be requested now (2 decimals), '0.00' when nothing. */
  maxRequest: string;
  openRequest: PayoutRow | null;
  items: PayoutRow[];
  total: number;
  /** Payout execution is disabled in this build — shown next to the call to action. */
  executionDisabled: true;
  notice: string;
}

export interface PayoutRequestResult {
  payout: PayoutRow;
  summary: EarningsSummary;
  replayed: boolean;
}

export interface PayoutCancelResult {
  payout: PayoutRow;
  summary: EarningsSummary;
}

// ── public code check / click ───────────────────────────────────────────────────────────────────────────────────

export interface CodeCheckView {
  valid: boolean;
  code: string;
  /** Masked inviter handle, e.g. '@no•••ova' — null when the code is not valid. */
  inviterMasked: string | null;
  inviterInitials: string | null;
}

export interface ClickResult {
  /** false = a repeat click from the same device within 24 h (counted once) or an unknown code. */
  counted: boolean;
}

// ── admin review ────────────────────────────────────────────────────────────────────────────────────────────────

export interface AdminFraudFlagView {
  id: string;
  rule: FraudRule;
  severity: FraudSeverity;
  status: FraudStatus;
  referrer: { id: string; handle: string | null; publicId: string };
  referred: { id: string; handle: string | null; publicId: string };
  referralStatus: ReferralStatus | null;
  details: Record<string, unknown>;
  createdAt: string;
  reviewedAt: string | null;
}
