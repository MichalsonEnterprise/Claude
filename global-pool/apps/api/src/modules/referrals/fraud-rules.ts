import {
  FRAUD_RULE_INFO,
  REFERRAL_PROGRAM,
  type FraudRule,
  type FraudSeverity,
  type ReferralStatus,
} from '@gp/shared/referrals';

/** Everything the (pure) fraud rules need to know about one new attribution. */
export interface FraudContext {
  referrerUserId: string;
  referredUserId: string;
  referrerWallets: readonly string[];
  referredWallets: readonly string[];
  /** Hashed network addresses / devices the code owner used in the last 30 days (their sessions). */
  referrerIpHashes: readonly string[];
  referrerDeviceHashes: readonly string[];
  /** The new sign-up. */
  signupIpHash: string | null;
  deviceHash: string | null;
  /** The code owner's OTHER referrals inside the cluster window (not the new one). */
  siblings: readonly { userId: string; signupIpHash: string | null; deviceHash: string | null }[];
}

export interface FlagDraft {
  rule: FraudRule;
  severity: FraudSeverity;
  details: Record<string, unknown>;
}

export interface FraudEvaluation {
  flags: FlagDraft[];
  /** Sibling referrals that belong to a detected cluster (they are put under review too). */
  clusterMembers: string[];
  /** The status the referral gets: a `block` rule voids it, a `review` rule holds it, otherwise it is active. */
  status: ReferralStatus;
}

const norm = (a: string) => a.trim().toLowerCase();

/**
 * Rule-based fraud checks at attribution. Pure and deterministic — the same context always gives the same flags — and
 * conservative: a `block` rule (self-referral, shared wallet) voids the referral so it never earns; a `review` rule
 * (shared network address, sign-up cluster, duplicate device) only HOLDS it for admin review. Nothing here uses a
 * hidden or per-user threshold; the cluster size is published in `REFERRAL_PROGRAM`.
 */
export function evaluateFraudRules(ctx: FraudContext): FraudEvaluation {
  const flags: FlagDraft[] = [];
  let clusterMembers: string[] = [];

  if (ctx.referrerUserId === ctx.referredUserId) {
    flags.push({ rule: 'self_referral', severity: 'block', details: { reason: 'same_account' } });
  }

  const owner = new Set(ctx.referrerWallets.map(norm));
  const sharedWallets = ctx.referredWallets.map(norm).filter((w) => owner.has(w));
  if (sharedWallets.length > 0) {
    // The address itself is not stored in the flag (it is a personal identifier): only how many matched.
    flags.push({
      rule: 'shared_wallet',
      severity: 'block',
      details: { matches: sharedWallets.length },
    });
  }

  if (ctx.signupIpHash && ctx.referrerIpHashes.includes(ctx.signupIpHash)) {
    flags.push({ rule: 'shared_ip', severity: 'review', details: { with: 'code_owner' } });
  }

  if (ctx.signupIpHash) {
    const same = ctx.siblings.filter((s) => s.signupIpHash === ctx.signupIpHash);
    if (same.length + 1 >= REFERRAL_PROGRAM.ipClusterThreshold) {
      clusterMembers = same.map((s) => s.userId);
      flags.push({
        rule: 'ip_cluster',
        severity: 'review',
        details: { size: same.length + 1, windowDays: REFERRAL_PROGRAM.ipClusterWindowDays },
      });
    }
  }

  if (ctx.deviceHash) {
    const withOwner = ctx.referrerDeviceHashes.includes(ctx.deviceHash);
    const withSibling = ctx.siblings.some((s) => s.deviceHash === ctx.deviceHash);
    if (withOwner || withSibling) {
      flags.push({
        rule: 'duplicate_device',
        severity: 'review',
        details: { with: withOwner ? 'code_owner' : 'other_invited_account' },
      });
    }
  }

  const status: ReferralStatus = flags.some((f) => f.severity === 'block')
    ? 'void'
    : flags.length > 0
      ? 'under_review'
      : 'active';
  return { flags, clusterMembers, status };
}

/** Plain-language label for the admin review list. */
export const flagLabel = (rule: FraudRule): string => FRAUD_RULE_INFO[rule].label;
