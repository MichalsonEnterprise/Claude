import { z } from 'zod';

import { normalizeReferralCode } from './calc';
import {
  INVITED_FILTERS,
  REFERRAL_CHANNELS,
  REFERRAL_PROGRAM,
  REFERRAL_TERMS_VERSION,
  STATS_RANGES,
} from './terms';

/** One key per user intent (e.g. "request this payout"); reused on retries. */
export const referralIdempotencyKeySchema = z.string().trim().min(8).max(100);

/** A referral code as typed or stored: normalised to upper case; rejected when it cannot be a code. */
export const referralCodeSchema = z
  .string()
  .trim()
  .min(1, { error: 'Enter a referral code' })
  .max(40)
  .transform((v, ctx) => {
    const code = normalizeReferralCode(v);
    if (!code) {
      ctx.addIssue({
        code: 'custom',
        message: `A referral code has ${REFERRAL_PROGRAM.codeMinLength}–${REFERRAL_PROGRAM.codeMaxLength} letters or digits`,
      });
      return z.NEVER;
    }
    return code;
  });

/** Public click record: `src` = the share channel of the link (unknown → "Copied link"). */
export const referralClickSchema = z.object({
  code: referralCodeSchema,
  channel: z.enum(REFERRAL_CHANNELS).default('link'),
});
export type ReferralClickInput = z.input<typeof referralClickSchema>;

export const statsQuerySchema = z.object({
  range: z.enum(STATS_RANGES).default('30d'),
});

export const invitedQuerySchema = z.object({
  filter: z.enum(INVITED_FILTERS).default('all'),
  q: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

/**
 * Payout REQUEST. The amount is a 2-decimal string; the confirmation is an explicit `true` (never pre-ticked) and names
 * the affiliate-terms version the player read, so the player always confirms the terms they were shown. 2FA comes as a
 * step-up token (`x-step-up-token`) or a fresh authenticator code in `totpCode`. STRICT: an unexpected key (a `currency`,
 * a destination address, …) answers 400 instead of being ignored — payout requests are DEMO credits only.
 */
export const payoutRequestSchema = z.strictObject({
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, { error: 'Enter an amount like 48.60' }),
  confirmTerms: z.literal(true, { error: 'Tick the confirmation to request a payout' }),
  termsVersion: z.string().min(1).max(40).default(REFERRAL_TERMS_VERSION),
  totpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/)
    .optional(),
  idempotencyKey: referralIdempotencyKeySchema,
});
export type PayoutRequestInput = z.input<typeof payoutRequestSchema>;

export const payoutCancelSchema = z.strictObject({ idempotencyKey: referralIdempotencyKeySchema });
