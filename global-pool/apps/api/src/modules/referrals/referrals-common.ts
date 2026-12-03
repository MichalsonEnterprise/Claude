import { createHmac } from 'node:crypto';

import { creditString } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import {
  REFERRAL_CREDITS_LABEL,
  REFERRAL_PROGRAM,
  REFERRAL_TERMS_VERSION,
  kycAtLeast,
  kycLabel,
  type KycLevelKey,
  type PayoutRequirement,
  type ReferralBase,
  type ReferralEligibility,
} from '@gp/shared/referrals';

/** Decimal / string from Prisma (or raw SQL) → a canonical credit string with 2–6 decimals. */
export const amountOf = (
  v: { toFixed(): string } | string | number | bigint | null | undefined,
): string =>
  creditString(
    v == null
      ? '0'
      : typeof v === 'string'
        ? v
        : typeof v === 'object'
          ? v.toFixed()
          : v.toString(),
  );

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/**
 * What a CANCELLED round does to a referral commission, in ONE place (fx24, wave-4 re-verification, runner#1). The ledger rule
 * (docs/API.md, posting `round_refund`; owner question (b) in NEXT_TASKS.md, unchanged): the STAKES of a cancelled round are refunded
 * to the players' Owed balance and the 0.05 USDT platform fee per entry is KEPT. The commission is a share of the platform fee of
 * SETTLED rounds, so a cancelled round earns none. No string may promise the player a fee back
 * (`src/common/fx24-fee-wording.spec.ts` scans apps/api, packages/shared and the docs).
 */
export const CANCELLED_ROUND_NO_COMMISSION_NOTE = (fees: string): string =>
  `No commission — the round was cancelled: stakes were refunded and its platform fees (${fees}) were kept`;
/** The one-line note of the stats chart for a cancelled round. */
export const cancelledRoundStatsNote = (roundNumber: number): string =>
  `Round #${roundNumber} was cancelled — stakes refunded, platform fee kept, so no commission`;

/** The part every referral view shares (DEMO labelling, server time, terms version). */
export function baseView(now: Date, eligibility: ReferralEligibility): ReferralBase {
  return {
    currency: 'DEMO',
    label: REFERRAL_CREDITS_LABEL,
    cashValue: false,
    isDemo: true,
    serverTime: now.toISOString(),
    termsVersion: REFERRAL_TERMS_VERSION,
    eligibility,
  };
}

/** `::ffff:1.2.3.4` → `1.2.3.4`; null / empty stay null. */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const t = ip.trim().toLowerCase();
  if (!t) return null;
  return t.startsWith('::ffff:') ? t.slice(7) : t;
}

/**
 * Pseudonymous hashes of a network address / device. HMAC with a key derived from a server secret: the raw address and
 * user agent are never stored, but equal inputs always give equal hashes (needed for the click de-duplication and the
 * fraud rules).
 */
export class Hasher {
  private readonly key: Buffer;
  constructor(secret: string) {
    this.key = createHmac('sha256', 'gp-referrals-v1').update(secret).digest();
  }
  private h(parts: (string | null)[]): string {
    return createHmac('sha256', this.key)
      .update(parts.map((p) => p ?? '').join('\u0000'))
      .digest('hex')
      .slice(0, 32);
  }
  ip(ip: string | null | undefined): string | null {
    const n = normalizeIp(ip);
    return n ? this.h(['ip', n]) : null;
  }
  /** Device = network address + user agent (the same browser on the same address). */
  device(ip: string | null | undefined, userAgent: string | null | undefined): string | null {
    const n = normalizeIp(ip);
    return n ? this.h(['dev', n, (userAgent ?? '').slice(0, 512)]) : null;
  }
  /**
   * The CLICK key (verify3 privacy#2): a keyed hash of the network address, the UTC day AND the invite code — and nothing
   * else. It can only be compared within one day and one code, so the click table cannot be used to follow a visitor across
   * days or codes, while "counted once per address per code per day" (the unique key) holds.
   *
   * The User-Agent is deliberately NOT part of it: it is a value the caller chooses, so a script could insert one counted
   * row per User-Agent string without limit (and inflate the referrer's click / conversion figures). The only thing a visitor
   * cannot cheaply vary is the address the request comes from, which the 60 / min / address throttle also bounds. (The
   * sign-up hashes of the fraud rules stay stable on purpose: they must recognise the same device at sign-up time.)
   */
  clickVisitor(ip: string | null | undefined, code: string, day: string): string | null {
    const n = normalizeIp(ip);
    return n ? this.h(['click', day, code, n]) : null;
  }
}

/** The masked-handle search: a query matches the pieces of the MASKED handle only (never the real handle). */
export function matchesMasked(masked: string, query: string | undefined): boolean {
  const q = (query ?? '').trim().toLowerCase().replace(/^@/, '');
  if (!q) return true;
  const m = masked.toLowerCase().replace(/^@/, '');
  if (q.includes('•')) return m.includes(q);
  return m.split('•').some((piece) => piece.length > 0 && piece.includes(q));
}

/** Exclusion rows of a player (as stored) → was the player on a break / self-excluded at `at`? */
export interface ExclusionWindow {
  duration: string;
  startsAt: Date;
  endsAt: Date | null;
  reopenedAt: Date | null;
}
const REOPEN_REQUIRED = new Set(['6m', '1y', '5y']);

export function wasExcludedAt(rows: readonly ExclusionWindow[], at: Date): boolean {
  return rows.some((r) => {
    if (r.startsAt.getTime() > at.getTime()) return false;
    if (r.endsAt === null || r.endsAt.getTime() > at.getTime()) return true;
    // A long self-exclusion does not reopen at its end: it stays active until the player reopened the account.
    return (
      REOPEN_REQUIRED.has(r.duration) &&
      (r.reopenedAt === null || r.reopenedAt.getTime() > at.getTime())
    );
  });
}

// ── payout requirements ──────────────────────────────────────────────────────────────────────────────────────────

const BLOCKED_TEXT: Record<string, string> = {
  onboarding: 'Finish setting up your account first',
  suspended: 'Your account is restricted — contact support',
  cooling_off: 'You are on a break — payout requests are paused until it ends',
  self_excluded: 'You are self-excluded — payout requests are paused',
  region: 'Payout requests are not available in your region',
  funds_hold: 'A hold on your account pauses payout requests — contact support',
};

/**
 * What an open request means for filing another. A REQUESTED one can be cancelled. An APPROVED one can not (it is marked
 * approved, the amount stays reserved, and payout execution is disabled, so it never leaves the open state in this DEMO build).
 */
export function openRequestText(status?: string | null): string {
  return status === 'approved'
    ? 'Your approved request stays open: it can no longer be cancelled, and payout execution is disabled in this DEMO build, so another request cannot be filed meanwhile'
    : 'You already have an open payout request — cancel it to file another';
}

/** The published requirements of a payout request, with what the player has right now. */
export function buildRequirements(input: {
  available: string;
  kyc: KycLevelKey;
  twoFactorEnabled: boolean;
  openRequest: boolean;
  /** Status of the open request: a Requested one can be cancelled, an Approved one can not (verify wave 3, claim d). */
  openStatus?: string | null;
  eligibility: ReferralEligibility;
}): PayoutRequirement[] {
  const min = REFERRAL_PROGRAM.minimumPayout;
  const have = money(input.available);
  const minOk = have.gte(min);
  const kycOk = kycAtLeast(input.kyc, REFERRAL_PROGRAM.minKycToPayout);
  const needLevel = kycLabel(REFERRAL_PROGRAM.minKycToPayout).replace('L', 'Level ');
  const out: PayoutRequirement[] = [
    {
      key: 'minimum',
      met: minOk,
      label: `Minimum ${min} DEMO credits`,
      detail: minOk
        ? `You have ${have.toFixed(2)}`
        : `You have ${have.toFixed(2)} (${money(min).minus(have).toFixed(2)} to go)`,
    },
    {
      key: 'kyc',
      met: kycOk,
      label: `KYC ${needLevel}`,
      detail: kycOk
        ? 'Verified'
        : `You are on ${input.kyc === 'none' ? 'no verification yet' : `Level ${kycLabel(input.kyc).slice(1)}`}`,
    },
    {
      key: 'two_factor',
      met: input.twoFactorEnabled,
      label: '2FA on',
      detail: input.twoFactorEnabled
        ? 'Confirm with your authenticator code'
        : 'Set up two-step sign-in first',
    },
  ];
  if (input.eligibility.blocked) {
    out.push({
      key: 'account',
      met: false,
      label: 'Account in good standing',
      detail: BLOCKED_TEXT[input.eligibility.blocked.reason] ?? 'Payout requests are paused',
    });
  }
  if (input.openRequest) {
    out.push({
      key: 'open_request',
      met: false,
      label: 'One open request at a time',
      detail: openRequestText(input.openStatus),
    });
  }
  return out;
}
