import type { Prisma } from '@prisma/client';
import { fairGame } from '@gp/shared/fair';
import {
  VIP_CREDITS_LABEL,
  VIP_TERMS_VERSION,
  rewardState,
  vipRewardText,
  type VipBase,
  type VipEligibility,
  type VipRewardKind,
  type VipRewardView,
} from '@gp/shared/vip';
import { creditString } from '@gp/shared/fair';

/** Credit amount string with 2–6 decimals, from a Prisma Decimal or a string. */
export const amountOf = (v: { toFixed(): string } | string): string =>
  creditString(typeof v === 'string' ? v : v.toFixed());

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Idempotent responses are stored as JSON: plain view objects are safe, this only satisfies the type. */
export const toJson = <T>(value: T): Prisma.InputJsonValue =>
  value as unknown as Prisma.InputJsonValue;

/** Public game name of a slug ('orbit-rush' → 'Orbit Rush'; unknown slugs read as the slug). */
export const gameName = (slug: string): string => fairGame(slug)?.name ?? slug;

/** The part every VIP view shares (DEMO labelling, server time, terms version). */
export function baseView(now: Date, playBalance: string, eligibility: VipEligibility): VipBase {
  return {
    currency: 'DEMO',
    label: VIP_CREDITS_LABEL,
    cashValue: false,
    isDemo: true,
    serverTime: now.toISOString(),
    termsVersion: VIP_TERMS_VERSION,
    playBalance,
    eligibility,
  };
}

/** A `vip_rewards` row (with its optional claim) as Prisma returns it. */
export interface RewardRow {
  id: string;
  kind: string;
  periodKey: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
  level: number | null;
  basisPoints: number | null;
  amount: { toFixed(): string } | string;
  availableAt: Date;
  expiresAt: Date | null;
  source: string;
  /** The claim; `grantKey` is the DEMO credit grant that was booked (null = marked claimed without a credit: seeded persona history). */
  claim: { claimedAt: Date; grantKey: string | null } | null;
}

export function rewardView(r: RewardRow, now: Date): VipRewardView {
  const text = vipRewardText({
    kind: r.kind as VipRewardKind,
    tier: r.tier,
    level: r.level,
    periodKey: r.periodKey,
  });
  return {
    id: r.id,
    kind: r.kind as VipRewardKind,
    title: text.title,
    detail: text.detail,
    amount: amountOf(r.amount),
    tier: r.tier,
    level: r.level,
    periodKey: r.periodKey,
    basisPoints: r.basisPoints,
    availableAt: r.availableAt.toISOString(),
    expiresAt: iso(r.expiresAt),
    state: rewardState(
      { availableAt: r.availableAt, expiresAt: r.expiresAt, claimed: r.claim !== null },
      now,
    ),
    claimedAt: iso(r.claim?.claimedAt),
    // from the claim's grant, NEVER from the reward source: a seeded reward that was really claimed IS credited
    credited: r.claim !== null && r.claim.grantKey !== null,
    source: r.source === 'demo_seed' ? 'demo_seed' : 'earned',
  };
}

/** Serialises every VIP write of one player (sync, claims) inside the transaction. */
export const vipLockKey = (userId: string): string => `vip:${userId}`;
