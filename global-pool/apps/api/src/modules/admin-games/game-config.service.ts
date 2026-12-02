import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  checkStakeAgainstSettings,
  defaultGameSettings,
  fairGame,
  normalizeGameSettings,
  type GameSettings,
} from '@gp/shared/fair';
import type { Request } from 'express';

import { AppError } from '../../common/errors';
import { PublicTextWithholder } from '../../common/public-text-guard';
import { PrismaService, type Db } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { GeoService } from '../compliance/geo.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';

export type GameStatusState = 'live' | 'paused' | 'maintenance';

/** The operational kill switch of ALL DEMO-credit games (S6 "Switch off Games"): refuses every NEW stake, nothing else. */
export const GAMES_SIMULATION_FLAG = 'games.simulation.enabled';

/** The configuration in force for one game. version 0 = the engine's published defaults (no admin version approved yet). */
export interface EffectiveGameConfig {
  slug: string;
  version: number;
  /** Change-request reference of the version in force ("GC-0418"), null for the defaults. */
  ref: string | null;
  settings: GameSettings;
  effectiveFrom: string | null;
  versionId: string | null;
}

export interface GameStatusView {
  state: GameStatusState;
  /** Since when the state holds (null = always, the default). */
  since: string | null;
  /** A maintenance window's end. */
  until: string | null;
  ref: string | null;
  publicMessage: string | null;
  /** The next scheduled maintenance window, if any. */
  upcoming: {
    startsAt: string;
    endsAt: string | null;
    ref: string;
    publicMessage: string | null;
  } | null;
}

export const configRef = (n: number) => `GC-${String(n).padStart(4, '0')}`;
export const statusRef = (n: number) => `GS-${String(n).padStart(4, '0')}`;

const CACHE_MS = 2_000;

/** How a status event reads at an instant: the latest event that is still in effect (a finished window falls back). */
export function resolveStatus(
  events: readonly {
    state: string;
    startsAt: Date;
    endsAt: Date | null;
    refNumber: number;
    publicMessage: string | null;
    createdAt: Date;
  }[],
  now: Date,
): GameStatusView {
  const sorted = [...events].sort(
    (a, b) =>
      b.startsAt.getTime() - a.startsAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const upcomingEvent = [...sorted]
    .filter((e) => e.state === 'maintenance' && e.startsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  const upcoming = upcomingEvent
    ? {
        startsAt: upcomingEvent.startsAt.toISOString(),
        endsAt: upcomingEvent.endsAt?.toISOString() ?? null,
        ref: statusRef(upcomingEvent.refNumber),
        publicMessage: upcomingEvent.publicMessage,
      }
    : null;
  for (const e of sorted) {
    if (e.startsAt > now) continue;
    if (e.state === 'maintenance' && e.endsAt && e.endsAt <= now) continue; // window over → previous state
    if (e.state === 'live') {
      return {
        state: 'live',
        since: e.startsAt.toISOString(),
        until: null,
        ref: statusRef(e.refNumber),
        publicMessage: null,
        upcoming,
      };
    }
    return {
      state: e.state === 'maintenance' ? 'maintenance' : 'paused',
      since: e.startsAt.toISOString(),
      until: e.endsAt?.toISOString() ?? null,
      ref: statusRef(e.refNumber),
      publicMessage: e.publicMessage,
      upcoming,
    };
  }
  return { state: 'live', since: null, until: null, ref: null, publicMessage: null, upcoming };
}

interface StatusEventRow {
  game_slug: string;
  state: string;
  starts_at: Date;
  ends_at: Date | null;
  ref_number: number;
  public_message: string | null;
  created_at: Date;
}
type StatusEvent = Parameters<typeof resolveStatus>[0][number];
/** verify5 security#2: a public message that fails the public-text guard (an old request, a hand-written row) is withheld on every read. */
const statusTexts = new PublicTextWithholder(new Logger('GameStatus'));
const toEvent = (r: StatusEventRow): StatusEvent => ({
  state: r.state,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  refNumber: r.ref_number,
  publicMessage: statusTexts.clean(`${statusRef(r.ref_number)} public message`, r.public_message),
  createdAt: r.created_at,
});

/**
 * The ONLY two events a status reading needs, per game, whatever the history holds (fx16, verify4 power#1): the event IN FORCE (the
 * latest one that has started, a maintenance window that is over skipped so the state falls back to the one before it) and the NEXT
 * window that has not started. The first version read the 50 newest events by `starts_at`: with 50 or more windows scheduled ahead the
 * pause in force was cut out of the list, the gate answered "live" and a paused title took stakes while the console said Paused.
 * Two `DISTINCT ON` queries, one row per game each, however many events exist.
 */
async function statusEventsFor(db: Db, slugs: readonly string[], now: Date): Promise<Map<string, StatusEvent[]>> {
  const out = new Map<string, StatusEvent[]>();
  if (slugs.length === 0) return out;
  const list = Prisma.join(slugs);
  const [inForce, upcoming] = await Promise.all([
    db.$queryRaw<StatusEventRow[]>(Prisma.sql`
      SELECT DISTINCT ON (game_slug) game_slug, state, starts_at, ends_at, ref_number, public_message, created_at
        FROM game_status_events
       WHERE game_slug IN (${list}) AND starts_at <= ${utcTs(now)}
         AND NOT (state = 'maintenance' AND ends_at IS NOT NULL AND ends_at <= ${utcTs(now)})
       ORDER BY game_slug, starts_at DESC, created_at DESC`),
    db.$queryRaw<StatusEventRow[]>(Prisma.sql`
      SELECT DISTINCT ON (game_slug) game_slug, state, starts_at, ends_at, ref_number, public_message, created_at
        FROM game_status_events
       WHERE game_slug IN (${list}) AND state = 'maintenance' AND starts_at > ${utcTs(now)}
       ORDER BY game_slug, starts_at ASC, created_at DESC`),
  ]);
  for (const r of [...inForce, ...upcoming]) out.set(r.game_slug, [...(out.get(r.game_slug) ?? []), toEvent(r)]);
  return out;
}

/**
 * The configuration and status in force for every game (ADM-G2 / ADM-G3). READ side only: versions and status events are
 * written by `GameConfigAdminService` after a second admin approved them. The games engine asks this service before it
 * accepts a NEW bet:
 *   · the title must be enabled and not paused / in maintenance (bets and rounds already accepted are never touched);
 *   · the stake must sit inside the configured limits (which can only narrow the engine's published limits);
 *   · the player's region (declared country, and the request location at the HTTP edge) must not be switched off.
 * Nothing here reads or changes a seed, an odds value or an outcome.
 */
@Injectable()
export class GameConfigService {
  private cache = new Map<
    string,
    { at: number; config: EffectiveGameConfig; status: GameStatusView }
  >();
  /**
   * Bumped by `invalidate()`: a read that STARTED before it must not put its (older) rows back into the cache after the approval
   * committed — the same pattern as `FeatureFlagsService` and `GeoService` (verify4 power#5). Without it "applies at once on this
   * instance" held only within the 2 s cache bound.
   */
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
    private readonly flags: FeatureFlagsService,
  ) {}

  /** true when the global games switch (S6) is OFF: new stakes are refused for every title; reads and open rounds are untouched. */
  async gamesSwitchedOff(db: Db = this.prisma): Promise<boolean> {
    return !(await this.flags.isEnabled(GAMES_SIMULATION_FLAG, db));
  }

  /** Drop the short cache so an approval applies at once on this instance. */
  invalidate(slug?: string): void {
    this.generation += 1;
    if (slug) this.cache.delete(slug);
    else this.cache.clear();
  }

  async effective(slug: string, now?: Date, db: Db = this.prisma): Promise<EffectiveGameConfig> {
    return (await this.load(slug, now, db)).config;
  }

  async status(slug: string, now?: Date, db: Db = this.prisma): Promise<GameStatusView> {
    return (await this.load(slug, now, db)).status;
  }

  /** Every game at once (lists): one query per table. */
  async all(requested: readonly string[], now: Date = new Date(), db: Db = this.prisma) {
    // catalogue-only titles and the pool have no engine rules, hence no configuration or status of their own
    const slugs = requested.filter((s) => fairGame(s) !== null);
    const [activations, events] = await Promise.all([
      db.gameConfigActivation.findMany({
        where: { gameSlug: { in: [...slugs] }, effectiveFrom: { lte: now } },
        orderBy: { version: 'desc' },
      }),
      statusEventsFor(db, slugs, now),
    ]);
    const latest = new Map<string, (typeof activations)[number]>();
    for (const a of activations) if (!latest.has(a.gameSlug)) latest.set(a.gameSlug, a);
    const versions = latest.size
      ? await db.gameConfigVersion.findMany({
          where: { id: { in: [...latest.values()].map((a) => a.versionId) } },
        })
      : [];
    const byId = new Map(versions.map((v) => [v.id, v]));
    const out = new Map<string, { config: EffectiveGameConfig; status: GameStatusView }>();
    for (const slug of slugs) {
      const act = latest.get(slug);
      const ver = act ? byId.get(act.versionId) : undefined;
      out.set(slug, {
        config: this.toConfig(slug, act, ver),
        status: resolveStatus(events.get(slug) ?? [], now),
      });
    }
    return out;
  }

  /** `now` omitted = real time (the short cache applies); an explicit instant always reads the database. */
  private async load(slug: string, at: Date | undefined, db: Db) {
    const now = at ?? new Date();
    const hit = at ? undefined : this.cache.get(slug);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const generation = this.generation;
    const activation = await db.gameConfigActivation.findFirst({
      where: { gameSlug: slug, effectiveFrom: { lte: now } },
      orderBy: { version: 'desc' },
    });
    const version = activation
      ? await db.gameConfigVersion.findUnique({ where: { id: activation.versionId } })
      : null;
    const events = await statusEventsFor(db, [slug], now);
    const value = {
      at: Date.now(),
      config: this.toConfig(slug, activation ?? undefined, version ?? undefined),
      status: resolveStatus(events.get(slug) ?? [], now),
    };
    // an approval that committed while this read was running has invalidated the cache: its rows may be older than the commit
    if (!at && generation === this.generation) this.cache.set(slug, value);
    return value;
  }

  private toConfig(
    slug: string,
    activation?: { effectiveFrom: Date; version: number; versionId: string },
    version?: { settings: unknown; refNumber: number },
  ): EffectiveGameConfig {
    if (!activation || !version) {
      return {
        slug,
        version: 0,
        ref: null,
        settings: defaultGameSettings(slug),
        effectiveFrom: null,
        versionId: null,
      };
    }
    return {
      slug,
      version: activation.version,
      ref: configRef(version.refNumber),
      settings: normalizeGameSettings(version.settings as GameSettings),
      effectiveFrom: activation.effectiveFrom.toISOString(),
      versionId: activation.versionId,
    };
  }

  /**
   * Gate for a NEW bet / round (call it inside the bet transaction, after the idempotency lookup, so a replay of an
   * accepted bet is never refused). Throws a refusal that nothing was booked for. It refuses: the global games switch (S6),
   * a title that is not offered (`enabled: false` in its configuration), a pause, a maintenance window, a switched-off region.
   * "Not offered" and "paused" only ever refuse NEW stakes: the player's history, seeds, open-round recovery, reveal, cash-out
   * and verification keep working (`SeedsService.gameRow` does not look at the configuration).
   *
   * `where` carries BOTH locations: the player's declared country AND the request itself (its location header). The request
   * location is checked here, in the bet transaction, exactly like the declared country, so no URL spelling (`/GAMES/…`,
   * `//games/…`, a trailing slash) can route around it (fx8, power#0); `GameRegionGuard` at the HTTP edge is only an early
   * refusal for the same rule. `request` is REQUIRED on purpose: a new caller cannot forget it.
   */
  async assertAcceptsNewBets(
    slug: string,
    where: { declaredCountry: string | null; request: Request },
    now?: Date,
    db: Db = this.prisma,
  ): Promise<void> {
    if (!fairGame(slug)) return; // catalogue-only titles never reach the engine
    const { config, status } = await this.load(slug, now, db);
    const name = fairGame(slug)!.name;
    // The global switch of S6 (fx12, power#0): checked HERE because every new stake already passes this gate, and ONLY here — a
    // settle, cash-out, step, reveal, history or any read never calls it, so a player can always finish and read what they started.
    if (await this.gamesSwitchedOff(db)) {
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        'Games are paused by an operator control right now. Rounds already in progress can be finished and your history stays available.',
        { flag: GAMES_SIMULATION_FLAG, reason: 'GAMES_PAUSED', game: slug },
      );
    }
    if (!config.settings.enabled) {
      throw new AppError('SERVICE_UNAVAILABLE', `${name} is not available right now`, {
        flag: `games.${slug}.disabled`,
        reason: 'GAME_DISABLED',
        game: slug,
      });
    }
    if (status.state === 'paused') {
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        `${name} is paused for new bets right now. Rounds already in progress can be finished.`,
        {
          flag: `games.${slug}.paused`,
          reason: 'GAME_PAUSED',
          game: slug,
          since: status.since,
          ref: status.ref,
          publicMessage: status.publicMessage,
        },
      );
    }
    if (status.state === 'maintenance') {
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        `${name} is in maintenance${status.until ? ` until ${status.until.slice(11, 16)} UTC` : ''}. Your balance is not affected.`,
        {
          flag: `games.${slug}.maintenance`,
          reason: 'GAME_MAINTENANCE',
          game: slug,
          until: status.until,
          ref: status.ref,
          publicMessage: status.publicMessage,
        },
      );
    }
    if (where.declaredCountry) this.assertRegion(slug, config.settings, where.declaredCountry);
    const { country } = this.geo.requestCountry(where.request);
    if (country) this.assertRegion(slug, config.settings, country);
  }

  /** The request location (CDN country header) against the title's switched-off regions — the HTTP edge calls this. */
  async assertRequestRegion(slug: string, req: Request, now?: Date): Promise<void> {
    if (!fairGame(slug)) return;
    const { config } = await this.load(slug, now, this.prisma);
    if (config.settings.blockedRegions.length === 0) return;
    const { country } = this.geo.requestCountry(req);
    if (country) this.assertRegion(slug, config.settings, country);
  }

  private assertRegion(slug: string, settings: GameSettings, country: string): void {
    if (settings.blockedRegions.includes(country.toUpperCase())) {
      throw new AppError(
        'GEO_RESTRICTED',
        `${fairGame(slug)?.name ?? 'This game'} is not available in your region`,
        { reason: 'GAME_REGION_BLOCKED', game: slug, country: country.toUpperCase() },
      );
    }
  }

  /**
   * The configured stake limits (inside the engine's published ones). Same refusal shape as the engine's own limit
   * errors (`400 BAD_REQUEST`, `details.reason = BET_BELOW_MIN | BET_ABOVE_MAX`), plus the limit and version.
   */
  async assertStake(
    slug: string,
    stake: string,
    spots?: readonly string[],
    now?: Date,
    db: Db = this.prisma,
  ): Promise<void> {
    if (!fairGame(slug)) return;
    const { config } = await this.load(slug, now, db);
    const res = checkStakeAgainstSettings(config.settings, stake, spots);
    if (res.ok) return;
    const below = res.reason === 'BET_BELOW_MIN';
    throw new AppError(
      'BAD_REQUEST',
      below
        ? `Stake is below the minimum of ${res.limit}`
        : `Stake is above the maximum of ${res.limit}`,
      {
        reason: res.reason,
        limit: res.limit,
        source: 'game_config',
        configVersion: config.version,
        currency: 'DEMO',
      },
    );
  }
}
