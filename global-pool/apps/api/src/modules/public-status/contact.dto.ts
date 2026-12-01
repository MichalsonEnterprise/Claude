import { z } from 'zod';

/** Topics of the public contact form (PUB-15) — the Prisma `ContactTopic` enum. */
export const CONTACT_TOPICS = [
  'account_security',
  'account_recovery',
  'deposits',
  'withdrawals',
  'global_pool',
  'games',
  'responsible_gaming',
  'other',
] as const;

export const CONTACT_MESSAGE_MIN = 20;
export const CONTACT_MESSAGE_MAX = 4_000;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `At most ${max} characters` })
    .optional()
    .transform((v) => (v ? v : undefined));

/** Same rules as `apps/web/src/lib/api/public-status.ts` (`contactSchema`) — keep the two in step. */
export const contactMessageSchema = z.object({
  topic: z.enum(CONTACT_TOPICS, { error: 'Choose a topic so we can route your message' }),
  name: optionalText(80),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ error: 'Enter a full email address, e.g. name@example.com' })),
  accountRef: optionalText(40),
  reference: optionalText(60),
  message: z
    .string()
    .trim()
    .min(CONTACT_MESSAGE_MIN, { error: `Add a little more detail — at least ${CONTACT_MESSAGE_MIN} characters` })
    .max(CONTACT_MESSAGE_MAX, { error: `At most ${CONTACT_MESSAGE_MAX} characters` }),
  /** One per user intent; a resend with the same key returns the same reference. */
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/),
});
export type ContactMessageInput = z.infer<typeof contactMessageSchema>;
