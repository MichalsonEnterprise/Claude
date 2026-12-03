import { z } from 'zod';

import { isIsoCountryCode } from '../fair/config';
import { totpCodeSchema } from './auth';
import { paginationQuerySchema } from './common';
import { adminReasonSchema } from './admin-ops';
import { plainPublicText } from './public-text';

/**
 * Admin Games section (ADM-G1…G7). Reads are aggregates of append-only data; the only writes are:
 *   · a configuration CHANGE REQUEST (new immutable version: stake limits, enabled, regions) — applied only after a
 *     second, different admin approves it (reason + MFA each);
 *   · a status request (pause NEW bets, resume, maintenance window) — same dual control;
 *   · a flag for compliance review, CSV / JSON exports (audited).
 * There is deliberately NO schema that could choose, edit, re-roll or bias an outcome, a seed, a crash point, a card, a
 * winner or a payout, change a house edge / paytable / round timing, settle a round by hand or edit a settled bet.
 */

/** Game slug in a path or body (the API additionally checks it against the engine catalogue). */
export const gameSlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { error: 'Unknown game' })
  .max(40);

const stakeAmount = z
  .string()
  .regex(/^\d{1,7}\.\d{2}$/, { error: 'Enter an amount with 2 decimals, for example 10.00' });

export const gameSettingsInputSchema = z.object({
  minBet: stakeAmount,
  maxBet: stakeAmount,
  /** Roulette only (null for every other game). */
  tableMax: stakeAmount.nullable(),
  enabled: z.boolean(),
  blockedRegions: z
    .array(
      z
        .string()
        .regex(/^[A-Z]{2}$/, { error: 'Use two-letter country codes such as PT' })
        .refine(isIsoCountryCode, { error: 'Not an ISO 3166-1 country code (for example PT or DE)' }),
    )
    .max(100),
});
export type GameSettingsInput = z.infer<typeof gameSettingsInputSchema>;

const reasonCategory = z.string().trim().max(60).optional();

/** POST /admin/games/config/:slug/changes — propose a new version (reason + fresh MFA; needs a second approver). */
export const gameConfigChangeSchema = z.object({
  settings: gameSettingsInputSchema,
  /** The version the form was based on (0 = the published defaults); a newer one in force makes this stale (409). */
  baseVersion: z.number().int().min(0),
  reason: adminReasonSchema,
  reasonCategory,
  mfaCode: totpCodeSchema,
});
export type GameConfigChange = z.infer<typeof gameConfigChangeSchema>;

export const GAME_STATUS_ACTIONS = ['pause', 'resume', 'maintenance'] as const;
/**
 * How far ahead a maintenance window may START and how many windows of one title may be waiting to start (fx16, verify4 power#1). A
 * window is already limited to 24 hours; without these two limits a pair of admins could stack windows far into the future and the
 * status reading had to carry all of them. Enforced when the request is made AND again when it is approved.
 */
export const GAME_STATUS_MAX_AHEAD_DAYS = 90;
export const GAME_STATUS_MAX_OPEN_WINDOWS = 10;
export type GameStatusAction = (typeof GAME_STATUS_ACTIONS)[number];

/** POST /admin/games/status/:slug/requests — pause NEW bets, resume, or schedule a maintenance window. */
export const gameStatusRequestSchema = z
  .object({
    action: z.enum(GAME_STATUS_ACTIONS),
    /** Maintenance only: ISO start (default now) and end of the window. */
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    /**
     * Shown to players while the title is paused / in maintenance (plain text). Same best-effort guard as every other public
     * admin text (no links, handles, e-mail or wallet addresses: `publicTextProblem`, fx12 / security#5).
     */
    publicMessage: plainPublicText(z.string().trim().max(200)).optional(),
    reason: adminReasonSchema,
    reasonCategory,
    mfaCode: totpCodeSchema,
  })
  .superRefine((v, ctx) => {
    if (v.action === 'maintenance') {
      if (!v.endsAt) {
        ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'A maintenance window needs an end time' });
        return;
      }
      const start = v.startsAt ? Date.parse(v.startsAt) : Date.now();
      const end = Date.parse(v.endsAt);
      if (!(end > start)) {
        ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'The window must end after it starts' });
      }
      if (end - start > 24 * 3_600_000) {
        ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'A window is at most 24 hours — request another to extend it' });
      }
      if (start - Date.now() > GAME_STATUS_MAX_AHEAD_DAYS * 86_400_000) {
        ctx.addIssue({ code: 'custom', path: ['startsAt'], message: `A window can start at most ${GAME_STATUS_MAX_AHEAD_DAYS} days ahead` });
      }
    } else if (v.startsAt || v.endsAt) {
      ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Only a maintenance window has a start and an end' });
    }
  });
export type GameStatusRequest = z.infer<typeof gameStatusRequestSchema>;

/** POST /admin/games/requests/:id/decision — the second admin (never the requester). */
export const gameRequestDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: adminReasonSchema,
  reasonCategory,
  mfaCode: totpCodeSchema,
});
export type GameRequestDecision = z.infer<typeof gameRequestDecisionSchema>;

/** POST /admin/games/requests/:id/withdraw — the requester takes their own pending request back. */
export const gameRequestWithdrawSchema = z.object({ reason: adminReasonSchema });

export const GAME_STATUS_FILTERS = ['live', 'paused', 'maintenance', 'disabled', 'catalogue_only'] as const;
export type GameStatusFilter = (typeof GAME_STATUS_FILTERS)[number];

const optionalSearch = z.string().trim().min(1).max(64).optional();

export const gameCatalogueQuerySchema = paginationQuerySchema.extend({
  q: optionalSearch,
  category: z.string().trim().max(40).optional(),
  status: z.enum(GAME_STATUS_FILTERS).optional(),
});
export type GameCatalogueQuery = z.infer<typeof gameCatalogueQuerySchema>;

export const GAME_STATS_PERIODS = ['24h', '7d', '30d'] as const;
export type GameStatsPeriod = (typeof GAME_STATS_PERIODS)[number];
export const gameStatsQuerySchema = z.object({ period: z.enum(GAME_STATS_PERIODS).default('30d') });

const isoInstant = z.iso.datetime({ offset: true });

export const gameHistoryQuerySchema = paginationQuerySchema.extend({
  game: gameSlugSchema.optional(),
  /** A bet reference (D-10482, CRB-77), a round number, a player handle or a server-seed hash prefix. */
  q: optionalSearch,
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  status: z.enum(['settled', 'active']).optional(),
  /** Smallest stake (2 decimals). */
  minStake: stakeAmount.optional(),
  result: z.enum(['win', 'loss']).optional(),
});
export type GameHistoryQuery = z.infer<typeof gameHistoryQuerySchema>;

export const PF_EVENT_KINDS = [
  'seed_committed',
  'seed_revealed',
  'round_committed',
  'round_revealed',
] as const;
export type PfEventKind = (typeof PF_EVENT_KINDS)[number];

export const pfLogsQuerySchema = paginationQuerySchema.extend({
  game: gameSlugSchema.optional(),
  event: z.enum(PF_EVENT_KINDS).optional(),
  /** Player handle, round number or a hash prefix. */
  q: optionalSearch,
});
export type PfLogsQuery = z.infer<typeof pfLogsQuerySchema>;

export const pfVerifyQuerySchema = z.object({
  game: gameSlugSchema,
  /** Bet reference: D-10482 / CRB-77, or a Pool … "CR-55102" round number for Orbit Rush. */
  ref: z.string().trim().min(2).max(40),
});
export type PfVerifyQuery = z.infer<typeof pfVerifyQuerySchema>;

/** POST /admin/games/rounds/flags — flag a game or round for Compliance review (an audit note; changes nothing). */
export const roundFlagSchema = z.object({
  game: gameSlugSchema,
  /** Round / bet reference the flag is about (optional: the whole title). */
  ref: z.string().trim().max(40).optional(),
  reason: adminReasonSchema,
});
export type RoundFlag = z.infer<typeof roundFlagSchema>;

export const GAME_EXPORT_DATASETS = ['catalogue', 'history', 'statistics', 'pf_logs'] as const;
export type GameExportDataset = (typeof GAME_EXPORT_DATASETS)[number];
export const GAME_EXPORT_ROW_LIMIT = 50_000;

/** POST /admin/games/exports — CSV (catalogue, history, statistics) or JSON (pf_logs); reason required, audited with the filters. */
export const gameExportSchema = z.object({
  dataset: z.enum(GAME_EXPORT_DATASETS),
  game: gameSlugSchema.optional(),
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  period: z.enum(GAME_STATS_PERIODS).optional(),
  reason: adminReasonSchema,
});
export type GameExport = z.infer<typeof gameExportSchema>;
