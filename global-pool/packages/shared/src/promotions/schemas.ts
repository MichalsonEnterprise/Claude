import { z } from 'zod';

import { PROMO_TERMS_VERSION } from './terms';

/** One key per user intent (e.g. "claim today's reward"); reused on retries. */
export const promoIdempotencyKeySchema = z.string().min(8).max(100);

export const promoClaimSchema = z.object({ idempotencyKey: promoIdempotencyKeySchema });
export type PromoClaimInput = z.infer<typeof promoClaimSchema>;

/**
 * Welcome-offer opt-in: the consent is an EXPLICIT `true` (never pre-checked) and names the terms version the
 * player read — a stale version is refused so the player always accepts the terms they were shown.
 */
export const welcomeOptInSchema = z.object({
  accepted: z.literal(true, { error: 'Tick the box to opt in — it is never pre-ticked' }),
  termsVersion: z.string().min(1).max(40),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type WelcomeOptInInput = z.infer<typeof welcomeOptInSchema>;

/** Forfeit: the player confirms they understand that only the locked bonus is removed. */
export const welcomeForfeitSchema = z.object({
  confirmed: z.literal(true, { error: 'Confirm to forfeit the bonus' }),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type WelcomeForfeitInput = z.infer<typeof welcomeForfeitSchema>;

export const promoPreferencesSchema = z.object({ leaderboardPublic: z.boolean() });
export type PromoPreferencesInput = z.infer<typeof promoPreferencesSchema>;

export const missionClaimSchema = z.object({
  missionKey: z.string().min(1).max(80),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type MissionClaimInput = z.infer<typeof missionClaimSchema>;

export const cashbackClaimSchema = z.object({
  /** Monday (UTC, 'YYYY-MM-DD') of the finished week to claim. */
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type CashbackClaimInput = z.infer<typeof cashbackClaimSchema>;

export const CURRENT_TERMS_VERSION = PROMO_TERMS_VERSION;
