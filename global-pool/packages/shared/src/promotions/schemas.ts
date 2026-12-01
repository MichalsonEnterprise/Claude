import { z } from 'zod';

import { PROMO_TERMS_VERSION } from './terms';

/** One key per user intent (e.g. "claim today's reward"); reused on retries. */
export const promoIdempotencyKeySchema = z.string().min(8).max(100);

/**
 * Every claim / opt-in / forfeit body is STRICT: an unexpected key (a `currency`, a payout destination, …) answers
 * `400 VALIDATION_FAILED` instead of being ignored — promotions only ever pay DEMO credits, so there is nothing else to say.
 */
export const promoClaimSchema = z.strictObject({ idempotencyKey: promoIdempotencyKeySchema });
export type PromoClaimInput = z.infer<typeof promoClaimSchema>;

/**
 * Welcome-offer opt-in: the consent is an EXPLICIT `true` (never pre-checked) and names the terms version the
 * player read — a stale version is refused so the player always accepts the terms they were shown.
 */
export const welcomeOptInSchema = z.strictObject({
  accepted: z.literal(true, { error: 'Tick the box to opt in — it is never pre-ticked' }),
  termsVersion: z.string().min(1).max(40),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type WelcomeOptInInput = z.infer<typeof welcomeOptInSchema>;

/** Forfeit: the player confirms they understand that only the locked bonus is removed. */
export const welcomeForfeitSchema = z.strictObject({
  confirmed: z.literal(true, { error: 'Confirm to forfeit the bonus' }),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type WelcomeForfeitInput = z.infer<typeof welcomeForfeitSchema>;

export const promoPreferencesSchema = z.strictObject({ leaderboardPublic: z.boolean() });
export type PromoPreferencesInput = z.infer<typeof promoPreferencesSchema>;

export const missionClaimSchema = z.strictObject({
  missionKey: z.string().min(1).max(80),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type MissionClaimInput = z.infer<typeof missionClaimSchema>;

export const cashbackClaimSchema = z.strictObject({
  /** Monday (UTC, 'YYYY-MM-DD') of the finished week to claim. */
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  idempotencyKey: promoIdempotencyKeySchema,
});
export type CashbackClaimInput = z.infer<typeof cashbackClaimSchema>;

/** Page size of the "older weeks" cashback list (bounded: a player can have years of unclaimed weeks). */
export const CASHBACK_OLDER_PAGE_SIZE = 12;

/**
 * GET /promotions/cashback/older — the unclaimed, claimable weeks that are older than the 4-week table, newest first.
 * `before` = Monday (UTC) of the last week already shown; omitted = the first page.
 */
export const cashbackOlderQuerySchema = z.object({
  before: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(26).default(CASHBACK_OLDER_PAGE_SIZE),
});
export type CashbackOlderQuery = z.infer<typeof cashbackOlderQuerySchema>;

export const CURRENT_TERMS_VERSION = PROMO_TERMS_VERSION;
