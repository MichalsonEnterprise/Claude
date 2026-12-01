import { z } from 'zod';

/** One key per user intent (e.g. "claim this reward"); reused on retries. */
export const vipIdempotencyKeySchema = z.string().min(8).max(100);

export const vipClaimSchema = z.object({ idempotencyKey: vipIdempotencyKeySchema });
export type VipClaimInput = z.infer<typeof vipClaimSchema>;

export const vipRewardIdSchema = z.string().uuid();

export const vipPointsQuerySchema = z.object({
  filter: z.enum(['all', 'originals', 'table', 'vip']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(8),
});
export type VipPointsQuery = z.infer<typeof vipPointsQuerySchema>;

export const vipRewardsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type VipRewardsQuery = z.infer<typeof vipRewardsQuerySchema>;
