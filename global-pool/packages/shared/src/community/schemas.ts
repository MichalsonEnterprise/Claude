import { z } from 'zod';

import {
  BOARD_METRICS,
  BOARD_PERIODS,
  MIN_PRIZE_OPTIONS,
  NAME_STYLES,
  WIN_PERIODS,
  WIN_SCOPES,
  WIN_SORTS,
} from './terms';

export const winnersQuerySchema = z
  .object({
    scope: z.enum(WIN_SCOPES).default('all'),
    /** `global-pool` or the slug of a playable Original. */
    game: z
      .string()
      .regex(/^[a-z][a-z-]{1,29}$/)
      .optional(),
    period: z.enum(WIN_PERIODS).default('7d'),
    minPrize: z.enum(MIN_PRIZE_OPTIONS).default('0'),
    /** Default: newest for "all wins" (pool prizes and DEMO credits are not comparable), highest win otherwise. */
    sort: z.enum(WIN_SORTS).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
  })
  .superRefine((q, ctx) => {
    if (q.scope === 'all' && q.sort && q.sort !== 'newest') {
      ctx.addIssue({
        code: 'custom',
        path: ['sort'],
        message:
          'Global Pool prizes and DEMO-credit game wins are different units — sort by amount or multiplier inside one scope',
      });
    }
    if (q.scope === 'pool' && q.sort === 'multiplier') {
      ctx.addIssue({
        code: 'custom',
        path: ['sort'],
        message: 'Global Pool prizes have no multiplier',
      });
    }
  });
export type WinnersQuery = z.infer<typeof winnersQuerySchema>;

export const leaderboardQuerySchema = z.object({
  period: z.enum(BOARD_PERIODS).default('week'),
  metric: z.enum(BOARD_METRICS).default('wagered'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(15),
});
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export const leaderboardMeQuerySchema = leaderboardQuerySchema.pick({ period: true, metric: true });
export type LeaderboardMeQuery = z.infer<typeof leaderboardMeQuerySchema>;

/** The opt-in is explicit: `showOnPublicBoards` has no default, so a request can never switch it on by omission. */
export const communityPreferencesSchema = z.object({
  showOnPublicBoards: z.boolean(),
  nameStyle: z.enum(NAME_STYLES).optional(),
});
export type CommunityPreferencesInput = z.infer<typeof communityPreferencesSchema>;
