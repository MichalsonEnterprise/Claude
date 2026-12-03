import type { Prisma } from '@prisma/client';
import {
  PROMO_CREDITS_LABEL,
  PROMO_TERMS_VERSION,
  type PromoBase,
  type PromoClaimKind,
  type PromoClaimView,
} from '@gp/shared/promotions';
import { creditString } from '@gp/shared/fair';

/** Row shape of `promo_claims` as read with raw SQL / Prisma. */
export interface ClaimRow {
  id: string;
  userId: string;
  kind: string;
  claimKey: string;
  amount: { toFixed(): string } | string;
  periodKey: string | null;
  details: unknown;
  createdAt: Date;
}

/** Credit amount string with 2–6 decimals, from a Prisma Decimal or a string. */
export const amountOf = (v: { toFixed(): string } | string): string =>
  creditString(typeof v === 'string' ? v : v.toFixed());

const CLAIM_LABEL: Record<PromoClaimKind, string> = {
  daily_reward: 'Daily reward',
  mission: 'Mission reward',
  rakeback: 'Rakeback claim',
  cashback: 'Weekly cashback',
  welcome_release: 'Welcome bonus released',
  tournament_prize: 'Tournament prize',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-11-09' → '9 Nov' (falls back to the raw key). */
function shortDate(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''}` : day;
}

export function claimLabel(kind: string, details: unknown, periodKey: string | null): string {
  const d = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>;
  if (kind === 'daily_reward' && typeof d.streakDay === 'number') {
    return `Daily reward · day ${d.streakDay}`;
  }
  if (kind === 'mission' && typeof d.title === 'string') return `Mission · ${d.title}`;
  if (kind === 'tournament_prize' && typeof d.title === 'string') {
    return `${d.title} · rank ${typeof d.rank === 'number' ? d.rank : ''}`.trim();
  }
  if (kind === 'cashback' && periodKey) return `Weekly cashback · week of ${shortDate(periodKey)}`;
  return CLAIM_LABEL[kind as PromoClaimKind] ?? 'Promotion';
}

export function claimView(r: ClaimRow): PromoClaimView {
  return {
    id: r.id,
    kind: r.kind as PromoClaimKind,
    label: claimLabel(r.kind, r.details, r.periodKey),
    amount: amountOf(r.amount),
    periodKey: r.periodKey,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The part every promotions view shares (DEMO labelling, server time, terms version). */
export function baseView(
  now: Date,
  playBalance: string,
  eligibility: PromoBase['eligibility'],
): PromoBase {
  return {
    currency: 'DEMO',
    label: PROMO_CREDITS_LABEL,
    cashValue: false,
    isDemo: true,
    serverTime: now.toISOString(),
    termsVersion: PROMO_TERMS_VERSION,
    playBalance,
    eligibility,
  };
}

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Idempotent responses are stored as JSON: plain view objects are safe, this only satisfies the type. */
export const toJson = <T>(value: T): Prisma.InputJsonValue =>
  value as unknown as Prisma.InputJsonValue;
