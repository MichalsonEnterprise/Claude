/**
 * Shared enums. Each enum is a const object (`TxStatus.COMPLETED`) plus a string-union type of its values
 * (`TxStatus`) and a values tuple (`TX_STATUSES`) for zod (`z.enum(TxStatus)` also works with zod 4).
 * Values are lowercase snake_case — keep Prisma enums in apps/api identical.
 */

type ValuesOf<T> = T[keyof T];
function valuesOf<const T extends Record<string, string>>(o: T): [ValuesOf<T>, ...ValuesOf<T>[]] {
  return Object.values(o) as [ValuesOf<T>, ...ValuesOf<T>[]];
}

// ── Ledger / balances ───────────────────────────────────────────────────────────────────────────

/** User balance buckets (computed from the append-only double-entry ledger). */
export const BalanceBucket = {
  AVAILABLE: 'available',
  LOCKED: 'locked',
  PENDING: 'pending',
  OWED: 'owed',
} as const;
export type BalanceBucket = ValuesOf<typeof BalanceBucket>;
export const BALANCE_BUCKETS = valuesOf(BalanceBucket);

/** Ledger account types: per-user buckets + system accounts. */
export const LedgerAccountType = {
  USER_AVAILABLE: 'user_available',
  USER_LOCKED: 'user_locked',
  USER_PENDING: 'user_pending',
  USER_OWED: 'user_owed',
  POOL: 'pool',
  FEES: 'fees',
  PRIZE_LIABILITY: 'prize_liability',
  REFUNDS: 'refunds',
  OPERATOR_REVENUE: 'operator_revenue',
  CHAIN_CLEARING: 'chain_clearing',
} as const;
export type LedgerAccountType = ValuesOf<typeof LedgerAccountType>;
export const LEDGER_ACCOUNT_TYPES = valuesOf(LedgerAccountType);

// ── Transactions ────────────────────────────────────────────────────────────────────────────────

export const TxType = {
  DEPOSIT: 'deposit',
  WITHDRAWAL: 'withdrawal',
  ENTRY_PURCHASE: 'entry_purchase',
  PLATFORM_FEE: 'platform_fee',
  PRIZE: 'prize',
  REFUND: 'refund',
  REWARD: 'reward',
  RAKEBACK: 'rakeback',
  CASHBACK: 'cashback',
  REFERRAL_COMMISSION: 'referral_commission',
} as const;
export type TxType = ValuesOf<typeof TxType>;
export const TX_TYPES = valuesOf(TxType);

export const TxStatus = {
  PENDING: 'pending',
  CONFIRMING: 'confirming',
  UNDER_REVIEW: 'under_review',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const;
export type TxStatus = ValuesOf<typeof TxStatus>;
export const TX_STATUSES = valuesOf(TxStatus);

export const DepositStatus = {
  DETECTED: 'detected',
  CONFIRMING: 'confirming',
  CREDITED: 'credited',
  REJECTED: 'rejected',
} as const;
export type DepositStatus = ValuesOf<typeof DepositStatus>;
export const DEPOSIT_STATUSES = valuesOf(DepositStatus);

/** requested → risk_check → under_review | queued → broadcast → confirmed | failed; rejected / cancelled. */
export const WithdrawalStatus = {
  REQUESTED: 'requested',
  RISK_CHECK: 'risk_check',
  UNDER_REVIEW: 'under_review',
  QUEUED: 'queued',
  BROADCAST: 'broadcast',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const;
export type WithdrawalStatus = ValuesOf<typeof WithdrawalStatus>;
export const WITHDRAWAL_STATUSES = valuesOf(WithdrawalStatus);

/** Allowed withdrawal status transitions (state machine). Terminal states have no outgoing edges. */
export const WITHDRAWAL_TRANSITIONS: Readonly<
  Record<WithdrawalStatus, readonly WithdrawalStatus[]>
> = {
  requested: ['risk_check', 'cancelled'],
  risk_check: ['queued', 'under_review', 'rejected'],
  under_review: ['queued', 'rejected', 'cancelled'],
  // queued → failed: the transfer could not be sent (simulation revert); funds return to Available.
  queued: ['broadcast', 'cancelled', 'failed'],
  broadcast: ['confirmed', 'failed'],
  confirmed: [],
  failed: [],
  rejected: [],
  cancelled: [],
};

export function canTransitionWithdrawal(from: WithdrawalStatus, to: WithdrawalStatus): boolean {
  return WITHDRAWAL_TRANSITIONS[from].includes(to);
}

// ── Global Pool ─────────────────────────────────────────────────────────────────────────────────

export const RoundStatus = {
  SCHEDULED: 'scheduled',
  OPEN: 'open',
  /** Entries closed, awaiting the VRF request. */
  CLOSED: 'closed',
  /** VRF requested, awaiting fulfilment. */
  DRAWING: 'drawing',
  SETTLED: 'settled',
  /** Threshold not met or VRF timeout → entries refunded to Owed. */
  CANCELLED: 'cancelled',
} as const;
export type RoundStatus = ValuesOf<typeof RoundStatus>;
export const ROUND_STATUSES = valuesOf(RoundStatus);

export const EntryStatus = {
  ACTIVE: 'active',
  WON: 'won',
  NOT_WON: 'not_won',
  REFUND_OWED: 'refund_owed',
  REFUNDED: 'refunded',
} as const;
export type EntryStatus = ValuesOf<typeof EntryStatus>;
export const ENTRY_STATUSES = valuesOf(EntryStatus);

export const PrizeTier = {
  FIRST: 'first',
  SECOND: 'second',
  THIRD: 'third',
  RUNNER_UP: 'runner_up',
} as const;
export type PrizeTier = ValuesOf<typeof PrizeTier>;
export const PRIZE_TIERS = valuesOf(PrizeTier);

export const RandomnessProvider = {
  CHAINLINK_VRF_V2_5: 'chainlink_vrf_v2_5',
  MOCK: 'mock',
} as const;
export type RandomnessProvider = ValuesOf<typeof RandomnessProvider>;

// ── Compliance ──────────────────────────────────────────────────────────────────────────────────

/** L1 basic, L2 full ID + liveness, L3 enhanced / source of funds. */
export const KycLevel = {
  NONE: 'none',
  LEVEL_1: 'level_1',
  LEVEL_2: 'level_2',
  LEVEL_3: 'level_3',
} as const;
export type KycLevel = ValuesOf<typeof KycLevel>;
export const KYC_LEVELS = valuesOf(KycLevel);
/** Numeric rank for comparisons (`KYC_LEVEL_RANK[user.level] >= KYC_LEVEL_RANK.level_2`). */
export const KYC_LEVEL_RANK: Readonly<Record<KycLevel, number>> = {
  none: 0,
  level_1: 1,
  level_2: 2,
  level_3: 3,
};
export const KYC_LEVEL_LABEL: Readonly<Record<KycLevel, string>> = {
  none: 'Not verified',
  level_1: 'Level 1 — Basic',
  level_2: 'Level 2 — Full ID + liveness',
  level_3: 'Level 3 — Enhanced (source of funds)',
};

export const KycStatus = {
  NOT_STARTED: 'not_started',
  PENDING: 'pending',
  IN_REVIEW: 'in_review',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
  RESUBMISSION_REQUIRED: 'resubmission_required',
} as const;
export type KycStatus = ValuesOf<typeof KycStatus>;
export const KYC_STATUSES = valuesOf(KycStatus);

export const AmlRiskLevel = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical',
} as const;
export type AmlRiskLevel = ValuesOf<typeof AmlRiskLevel>;
export const AML_RISK_LEVELS = valuesOf(AmlRiskLevel);

/** Responsible-gaming limit types (enforced server-side). */
export const RgLimitType = {
  DEPOSIT: 'deposit',
  PARTICIPATION: 'participation',
  LOSS: 'loss',
  SESSION_TIME: 'session_time',
} as const;
export type RgLimitType = ValuesOf<typeof RgLimitType>;
export const RG_LIMIT_TYPES = valuesOf(RgLimitType);

export const RgPeriod = { DAY: 'day', WEEK: 'week', MONTH: 'month' } as const;
export type RgPeriod = ValuesOf<typeof RgPeriod>;
export const RG_PERIODS = valuesOf(RgPeriod);

export const SelfExclusionDuration = {
  H24: '24h',
  D7: '7d',
  D30: '30d',
  M6: '6m',
  Y1: '1y',
  Y5: '5y',
  PERMANENT: 'permanent',
} as const;
export type SelfExclusionDuration = ValuesOf<typeof SelfExclusionDuration>;
export const SELF_EXCLUSION_DURATIONS = valuesOf(SelfExclusionDuration);
/** Short breaks (RG6 cooling-off): honoured at once with a single confirmation. */
export const COOLING_OFF_DURATIONS = [
  '24h',
  '7d',
  '30d',
] as const satisfies readonly SelfExclusionDuration[];
export type CoolingOffDuration = (typeof COOLING_OFF_DURATIONS)[number];
/** Long self-exclusion periods (RG7): typed confirmation + acknowledgement (+ step-up TOTP when 2FA is on). */
export const LONG_SELF_EXCLUSION_DURATIONS = [
  '6m',
  '1y',
  '5y',
  'permanent',
] as const satisfies readonly SelfExclusionDuration[];
export type LongSelfExclusionDuration = (typeof LONG_SELF_EXCLUSION_DURATIONS)[number];
export const SELF_EXCLUSION_DURATION_LABEL: Readonly<Record<SelfExclusionDuration, string>> = {
  '24h': '24 hours',
  '7d': '7 days',
  '30d': '30 days',
  '6m': '6 months',
  '1y': '1 year',
  '5y': '5 years',
  permanent: 'Permanent',
};
export function isCoolingOffDuration(d: string): d is CoolingOffDuration {
  return (COOLING_OFF_DURATIONS as readonly string[]).includes(d);
}

/** Actions protected by step-up 2FA (own TOTP + anti-phishing code). */
export const StepUpPurpose = {
  WITHDRAWAL: 'withdrawal',
  WHITELIST_CHANGE: 'whitelist_change',
  SECURITY_SETTINGS: 'security_settings',
  /** Affiliate payout REQUEST (referrals module) — a request only; nothing is executed in the DEMO build. */
  REFERRAL_PAYOUT: 'referral_payout',
} as const;
export type StepUpPurpose = ValuesOf<typeof StepUpPurpose>;
export const STEP_UP_PURPOSES = valuesOf(StepUpPurpose);

// ── Catalogue / promotions ──────────────────────────────────────────────────────────────────────

export const GameCategory = {
  JACKPOT: 'jackpot',
  ORIGINALS: 'originals',
  TABLE: 'table',
  SLOTS: 'slots',
  LIVE: 'live',
  DRAWS: 'draws',
  BINGO: 'bingo',
} as const;
export type GameCategory = ValuesOf<typeof GameCategory>;
export const GAME_CATEGORIES = valuesOf(GameCategory);

export const PromotionType = {
  WELCOME: 'welcome',
  DAILY_REWARDS: 'daily_rewards',
  MISSIONS: 'missions',
  RAKEBACK: 'rakeback',
  CASHBACK: 'cashback',
  TOURNAMENT: 'tournament',
  VIP: 'vip',
} as const;
export type PromotionType = ValuesOf<typeof PromotionType>;
export const PROMOTION_TYPES = valuesOf(PromotionType);

export const VipTier = {
  BRONZE: 'bronze',
  SILVER: 'silver',
  GOLD: 'gold',
  PLATINUM: 'platinum',
  DIAMOND: 'diamond',
} as const;
export type VipTier = ValuesOf<typeof VipTier>;
export const VIP_TIERS = valuesOf(VipTier);

// ── Admin RBAC ──────────────────────────────────────────────────────────────────────────────────

export const AdminRole = {
  SUPER_ADMIN: 'super_admin',
  FINANCE: 'finance',
  COMPLIANCE: 'compliance',
  SUPPORT: 'support',
  MARKETING: 'marketing',
  READ_ONLY: 'read_only',
} as const;
export type AdminRole = ValuesOf<typeof AdminRole>;
export const ADMIN_ROLES = valuesOf(AdminRole);
export const ADMIN_ROLE_LABEL: Readonly<Record<AdminRole, string>> = {
  super_admin: 'Super Admin',
  finance: 'Finance',
  compliance: 'Compliance',
  support: 'Support',
  marketing: 'Marketing',
  read_only: 'Read-only (auditor)',
};

/**
 * Admin permissions. By design there is NO permission to edit round results, choose winners, pay out
 * arbitrarily, edit ledger rows or silently adjust balances — those capabilities do not exist.
 */
export const Permission = {
  DASHBOARD_READ: 'dashboard.read',
  USERS_READ: 'users.read',
  USERS_PII_READ: 'users.pii.read',
  USERS_RESTRICT: 'users.restrict',
  KYC_READ: 'kyc.read',
  KYC_REVIEW: 'kyc.review',
  AML_READ: 'aml.read',
  AML_RESOLVE: 'aml.resolve',
  /** fx8: append-only case note (the reason IS the note). Held by exactly the roles that hold `aml.resolve`. */
  AML_NOTE: 'aml.note',
  /** fx8: run ONE sanctions screening (reason + fresh authenticator code). Held by exactly the roles that hold `aml.resolve`. */
  AML_SCREEN: 'aml.screen',
  RG_READ: 'rg.read',
  GEO_RULES_MANAGE: 'compliance.geo_rules.manage',
  DEPOSITS_READ: 'deposits.read',
  WITHDRAWALS_READ: 'withdrawals.read',
  WITHDRAWALS_APPROVE: 'withdrawals.approve',
  WITHDRAWALS_REJECT: 'withdrawals.reject',
  LEDGER_READ: 'ledger.read',
  RECONCILIATION_READ: 'reconciliation.read',
  ROUNDS_READ: 'rounds.read',
  ROUNDS_SCHEDULE: 'rounds.schedule',
  GAMES_READ: 'games.read',
  GAMES_CONFIGURE: 'games.configure',
  PROMOTIONS_READ: 'marketing.promotions.read',
  PROMOTIONS_MANAGE: 'marketing.promotions.manage',
  PROMOTIONS_REVIEW: 'marketing.promotions.review',
  CMS_MANAGE: 'marketing.cms.manage',
  NOTIFICATIONS_SEND: 'notifications.send',
  AFFILIATES_READ: 'affiliates.read',
  AFFILIATES_MANAGE: 'affiliates.manage',
  AFFILIATE_PAYOUTS_APPROVE: 'affiliates.payouts.approve',
  /**
   * fx8: the lenient directions of the affiliate controls (dismiss a review-severity fraud case, approve / lift a suspended or
   * under-review affiliate). Reason + fresh authenticator code; Compliance and Super Admin only (Marketing keeps read + manage).
   */
  AFFILIATES_RELEASE: 'affiliates.release',
  SUPPORT_TICKETS_MANAGE: 'support.tickets.manage',
  REPORTS_EXPORT: 'reports.export',
  AUDIT_READ: 'audit.read',
  ADMINS_MANAGE: 'admins.manage',
  FEATURE_FLAGS_MANAGE: 'system.feature_flags.manage',
  /** adm-compliance: maintenance mode, status banners, incidents, API-setting proposals (reason + MFA; some need a second admin). */
  SYSTEM_CONFIG_MANAGE: 'system.config.manage',
  SYSTEM_READ: 'system.read',
} as const;
export type Permission = ValuesOf<typeof Permission>;
export const PERMISSIONS = valuesOf(Permission);

export interface PermissionPolicy {
  /** A written reason is mandatory. */
  requiresReason: boolean;
  /** Fresh MFA re-authentication (TOTP) is mandatory. */
  requiresMfa: boolean;
  /** 'always' | 'flagged' (only for risk-flagged items) | 'never' — second approver required. */
  fourEyes: 'always' | 'flagged' | 'never';
}

const NONE: PermissionPolicy = { requiresReason: false, requiresMfa: false, fourEyes: 'never' };
const REASON: PermissionPolicy = { requiresReason: true, requiresMfa: false, fourEyes: 'never' };
const REASON_MFA: PermissionPolicy = { requiresReason: true, requiresMfa: true, fourEyes: 'never' };
const REASON_MFA_4EYES: PermissionPolicy = {
  requiresReason: true,
  requiresMfa: true,
  fourEyes: 'always',
};

/** Guard policy per permission. Every use of a sensitive permission must also write an audit_logs row. */
export const PERMISSION_POLICY: Readonly<Record<Permission, PermissionPolicy>> = {
  'dashboard.read': NONE,
  'users.read': NONE,
  'users.pii.read': REASON,
  'users.restrict': REASON_MFA,
  'kyc.read': NONE,
  'kyc.review': REASON,
  'aml.read': NONE,
  'aml.resolve': REASON_MFA,
  // fx8: split out of aml.resolve so the policy table and the routes agree: a note's reason is the note itself, a screening run
  // takes a reason and a fresh code (dismiss / confirm-request stay on aml.resolve: reason + MFA)
  'aml.note': REASON,
  'aml.screen': REASON_MFA,
  'rg.read': NONE,
  'compliance.geo_rules.manage': REASON_MFA_4EYES,
  'deposits.read': NONE,
  'withdrawals.read': NONE,
  'withdrawals.approve': { requiresReason: true, requiresMfa: true, fourEyes: 'flagged' },
  'withdrawals.reject': REASON_MFA,
  'ledger.read': NONE,
  'reconciliation.read': NONE,
  'rounds.read': NONE,
  'rounds.schedule': REASON_MFA,
  'games.read': NONE,
  // adm-games: every change is a new immutable version applied only after a SECOND admin approves it (reason + MFA each)
  'games.configure': REASON_MFA_4EYES,
  'marketing.promotions.read': NONE,
  'marketing.promotions.manage': REASON,
  'marketing.promotions.review': REASON,
  'marketing.cms.manage': REASON,
  'notifications.send': REASON,
  'affiliates.read': NONE,
  'affiliates.manage': REASON,
  'affiliates.payouts.approve': REASON_MFA_4EYES,
  // fx8: releasing a held referral / lifting a suspension needs a fresh code, like voiding one does (Compliance + Super Admin only)
  'affiliates.release': REASON_MFA,
  'support.tickets.manage': NONE,
  'reports.export': REASON,
  'audit.read': NONE,
  'admins.manage': REASON_MFA_4EYES,
  'system.feature_flags.manage': REASON_MFA_4EYES,
  // adm-compliance: every use needs reason + MFA. A SECOND admin is needed only for maintenance mode, operational flags and
  // API-setting proposals (fx8: 'flagged' = for some changes, see PERMISSION_POLICY_NOTE); banner messages, the web-component
  // state and incidents are applied by ONE admin (reason + fresh code), an owner decision that is still open.
  'system.config.manage': { requiresReason: true, requiresMfa: true, fourEyes: 'flagged' },
  'system.read': NONE,
};

/**
 * Where a policy needs more than three flags to be true. Served next to the policy by `GET /admin/permissions` so the matrix
 * never claims more (or less) control than the routes enforce.
 */
export const PERMISSION_POLICY_NOTE: Readonly<Partial<Record<Permission, string>>> = {
  'system.config.manage':
    'Reason + fresh code for every use. A second admin is needed for maintenance mode, operational feature flags and API-setting proposals. Banner messages, the web-component state and incidents are applied by one admin (reason + fresh code).',
  'aml.note': 'The reason IS the note (at least 5 characters, append-only, kept in the case file); no fresh code.',
  'aml.screen': 'Reason + fresh code; runs one screening and records the result (never a clean certificate).',
  'affiliates.manage':
    'Reason only: review notes, keep on hold, escalate, suspend. Releasing a hold or lifting a suspension needs affiliates.release.',
  'affiliates.release':
    'Reason + fresh code: dismiss a review-severity fraud case, approve or lift a suspended / under-review affiliate.',
  'reports.export': 'Reason; the export is watermarked and audited. No fresh code.',
};

const READ_PERMISSIONS = PERMISSIONS.filter((p) => p.endsWith('.read') && p !== 'users.pii.read');

/** Default role → permission mapping (seeded into admin_roles / admin_permissions). */
export const ROLE_PERMISSIONS: Readonly<Record<AdminRole, readonly Permission[]>> = {
  super_admin: PERMISSIONS,
  finance: [
    'dashboard.read',
    'users.read',
    'deposits.read',
    'withdrawals.read',
    'withdrawals.approve',
    'withdrawals.reject',
    'ledger.read',
    'reconciliation.read',
    'rounds.read',
    'affiliates.read',
    'affiliates.payouts.approve',
    'reports.export',
    'audit.read',
  ],
  compliance: [
    'dashboard.read',
    'users.read',
    'users.pii.read',
    'users.restrict',
    'kyc.read',
    'kyc.review',
    'aml.read',
    'aml.resolve',
    'aml.note',
    'aml.screen',
    'rg.read',
    'compliance.geo_rules.manage',
    'deposits.read',
    'withdrawals.read',
    'withdrawals.approve',
    'withdrawals.reject',
    'rounds.read',
    // adm-compliance: Compliance is the second approver of maintenance mode / API-setting changes (dual control with Super Admin)
    'system.config.manage',
    // adm-games: Compliance is the second approver of game configuration / status changes (dual control with Super Admin)
    'games.read',
    'games.configure',
    'marketing.promotions.read',
    'marketing.promotions.review',
    // adm-growth: Compliance reviews referral fraud cases (ADM-A5) and sees the affiliate screens; it does not approve payouts.
    // fx8: it alone (with Super Admin) may release a hold / lift a suspension (affiliates.release).
    'affiliates.read',
    'affiliates.manage',
    'affiliates.release',
    'audit.read',
  ],
  support: [
    'dashboard.read',
    'users.read',
    'kyc.read',
    'rg.read',
    'deposits.read',
    'withdrawals.read',
    'rounds.read',
    'games.read',
    'support.tickets.manage',
  ],
  marketing: [
    'dashboard.read',
    'affiliates.read',
    'affiliates.manage',
    'marketing.promotions.read',
    'marketing.promotions.manage',
    'marketing.cms.manage',
    'notifications.send',
  ],
  read_only: READ_PERMISSIONS,
};

export function roleHasPermission(role: AdminRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

// ── Labels for UI ───────────────────────────────────────────────────────────────────────────────

export const TX_TYPE_LABEL: Readonly<Record<TxType, string>> = {
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  entry_purchase: 'Global Pool entries',
  platform_fee: 'Platform fee',
  prize: 'Prize',
  refund: 'Refund',
  reward: 'Reward',
  rakeback: 'Rakeback',
  cashback: 'Cashback',
  referral_commission: 'Referral commission',
};

export const TX_STATUS_LABEL: Readonly<Record<TxStatus, string>> = {
  pending: 'Pending',
  confirming: 'Confirming',
  under_review: 'Under review',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const WITHDRAWAL_STATUS_LABEL: Readonly<Record<WithdrawalStatus, string>> = {
  requested: 'Requested',
  risk_check: 'Security checks',
  under_review: 'Under review',
  queued: 'Queued',
  broadcast: 'Sent',
  confirmed: 'Completed',
  failed: 'Failed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const ROUND_STATUS_LABEL: Readonly<Record<RoundStatus, string>> = {
  scheduled: 'Scheduled',
  open: 'Open',
  closed: 'Closed — awaiting draw',
  drawing: 'Drawing (VRF requested)',
  settled: 'Settled',
  cancelled: 'Cancelled — refunds owed',
};

// ── Admin restrictions & four-eyes approvals (admin-a) ──────────────────────────────────────────

export const RestrictionType = {
  ACCOUNT_SUSPENDED: 'account_suspended',
  GAMING_BLOCKED: 'gaming_blocked',
  DEPOSITS_BLOCKED: 'deposits_blocked',
  WITHDRAWALS_FROZEN: 'withdrawals_frozen',
} as const;
export type RestrictionType = ValuesOf<typeof RestrictionType>;
export const RESTRICTION_TYPES = valuesOf(RestrictionType);

export const RESTRICTION_LABEL: Readonly<Record<RestrictionType, string>> = {
  account_suspended: 'Account suspended',
  gaming_blocked: 'Gaming blocked',
  deposits_blocked: 'Deposits blocked',
  withdrawals_frozen: 'Withdrawals on hold',
};

/** What the player can no longer do while the restriction is active (shown to admins before applying). */
export const RESTRICTION_IMPACT: Readonly<Record<RestrictionType, string>> = {
  account_suspended:
    'Pool entries, games and deposits are blocked. Withdrawals stay available unless a withdrawal hold is also active.',
  gaming_blocked: 'Pool entries and games are blocked. Deposits and withdrawals keep working.',
  deposits_blocked: 'Deposits are blocked. Entries and withdrawals keep working.',
  withdrawals_frozen:
    'New withdrawals are held for review. Balances are not changed and nothing is moved.',
};

/**
 * Restrictions that hold a player's withdrawals or suspend the whole account need FOUR EYES: the requesting admin
 * writes a reason and confirms with 2FA, then a different admin with `users.restrict` approves (reason + 2FA).
 * Protective restrictions (gaming / deposits blocked) apply immediately with reason + 2FA. Lifting never needs a
 * second approver. Restrictions never touch balances or ledger rows.
 */
export const RESTRICTION_REQUIRES_FOUR_EYES: Readonly<Record<RestrictionType, boolean>> = {
  account_suspended: true,
  gaming_blocked: false,
  deposits_blocked: false,
  withdrawals_frozen: true,
};

/** Four-eyes requests expire (and change nothing) after this many hours. */
export const FOUR_EYES_EXPIRY_HOURS = 4;

export const ApprovalStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
} as const;
export type ApprovalStatus = ValuesOf<typeof ApprovalStatus>;
export const APPROVAL_STATUSES = valuesOf(ApprovalStatus);

/** Four-eyes request actions and the permission a SECOND admin needs to decide them. */
export const FOUR_EYES_ACTION_PERMISSION = {
  'withdrawal.approve': 'withdrawals.approve',
  'user.restriction.apply': 'users.restrict',
  'admin.role.permissions.change': 'admins.manage',
} as const satisfies Readonly<Record<string, Permission>>;
export type FourEyesAction = keyof typeof FOUR_EYES_ACTION_PERMISSION;
export const FOUR_EYES_ACTIONS = Object.keys(FOUR_EYES_ACTION_PERMISSION) as [
  FourEyesAction,
  ...FourEyesAction[],
];

export const FOUR_EYES_ACTION_LABEL: Readonly<Record<FourEyesAction, string>> = {
  'withdrawal.approve': 'Release flagged withdrawal',
  'user.restriction.apply': 'Apply account restriction',
  'admin.role.permissions.change': 'Change role permissions',
};

/** Human labels for permission keys (permissions matrix, no-permission states). */
export const PERMISSION_LABEL: Readonly<Record<Permission, string>> = {
  'dashboard.read': 'View overview & KPIs',
  'users.read': 'View users',
  'users.pii.read': 'Reveal personal data',
  'users.restrict': 'Apply / lift restrictions',
  'kyc.read': 'View KYC',
  'kyc.review': 'Review KYC',
  'aml.read': 'View AML alerts',
  'aml.resolve': 'Resolve AML alerts',
  'aml.note': 'Add AML case notes',
  'aml.screen': 'Run sanctions screenings',
  'rg.read': 'View responsible gaming',
  'compliance.geo_rules.manage': 'Manage restricted countries',
  'deposits.read': 'View deposits',
  'withdrawals.read': 'View withdrawals',
  'withdrawals.approve': 'Approve withdrawals',
  'withdrawals.reject': 'Reject withdrawals',
  'ledger.read': 'View ledger',
  'reconciliation.read': 'View reconciliation',
  'rounds.read': 'View rounds',
  'rounds.schedule': 'Schedule rounds',
  'games.read': 'View games',
  'games.configure': 'Configure games',
  'marketing.promotions.read': 'View promotions',
  'marketing.promotions.manage': 'Manage promotions',
  'marketing.promotions.review': 'Compliance review of promotions',
  'marketing.cms.manage': 'Manage CMS',
  'notifications.send': 'Send notifications',
  'affiliates.read': 'View affiliates',
  'affiliates.manage': 'Manage affiliates',
  'affiliates.payouts.approve': 'Approve affiliate payouts',
  'affiliates.release': 'Release affiliate holds and suspensions',
  'support.tickets.manage': 'Manage support tickets',
  'reports.export': 'Export reports',
  'audit.read': 'View audit log',
  'admins.manage': 'Manage admins & roles',
  'system.feature_flags.manage': 'Manage feature flags',
  'system.config.manage': 'Manage system configuration',
  'system.read': 'View system settings',
};
