import { Injectable } from '@nestjs/common';
import type { GameCatalogueQuery } from '@gp/shared/schemas';

import type { AuthAdmin } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { GameConfigAdminService, type RequestView } from './config-admin.service';
import { GameConfigService } from './game-config.service';
import {
  CATEGORY_LABEL,
  STATE_LABEL,
  edgeDisplay,
  globalSwitchBanner,
  titleState,
  toTitle,
  type TitleState,
} from './titles';

/** Distinct players per game in the last 24 h and open (unsettled) rounds per game — real counts, nothing estimated. */
export async function activityByGame(prisma: PrismaService, now: Date) {
  const since = new Date(now.getTime() - 86_400_000);
  const [players, bets, open, last] = await Promise.all([
    prisma.$queryRaw<{ slug: string; n: number }[]>`
      SELECT g.slug AS slug, COUNT(DISTINCT r.user_id)::int AS n
      FROM game_results r JOIN games g ON g.id = r.game_id
      WHERE r.created_at >= ${since} AND r.user_id IS NOT NULL
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush', COUNT(DISTINCT user_id)::int FROM crash_bets WHERE created_at >= ${since}`,
    prisma.$queryRaw<{ slug: string; n: number }[]>`
      SELECT g.slug AS slug, COUNT(*)::int AS n
      FROM game_results r JOIN games g ON g.id = r.game_id
      WHERE r.created_at >= ${since}
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush', COUNT(*)::int FROM crash_bets WHERE created_at >= ${since}`,
    prisma.$queryRaw<{ slug: string; n: number }[]>`
      SELECT g.slug AS slug, COUNT(*)::int AS n
      FROM game_results r JOIN games g ON g.id = r.game_id
      WHERE r.status = 'active'
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush', COUNT(*)::int FROM crash_rounds WHERE status <> 'crashed'`,
    prisma.$queryRaw<{ slug: string; at: Date | null }[]>`
      SELECT g.slug AS slug, MAX(r.created_at) AS at
      FROM game_results r JOIN games g ON g.id = r.game_id
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush', MAX(created_at) FROM crash_bets`,
  ]);
  const toMap = (rows: { slug: string; n: number }[]) => new Map(rows.map((r) => [r.slug, r.n]));
  return {
    players24h: toMap(players),
    bets24h: toMap(bets),
    openRounds: toMap(open),
    lastBetAt: new Map(last.filter((r) => r.at).map((r) => [r.slug, r.at!.toISOString()])),
  };
}

/** ADM-G1 Games list and the catalogue part of ADM-G3 Game status. */
@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: GameConfigService,
    private readonly requests: GameConfigAdminService,
  ) {}

  /** Every title with its configuration + status in force; `switchedOff` = the S6 global switch (a "live" title is then `paused_global`). */
  async titles(now = new Date()) {
    const games = await this.prisma.game.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const titles = games.map(toTitle);
    const [effective, switchedOff] = await Promise.all([
      this.config.all(
        titles.filter((t) => t.engine).map((t) => t.slug),
        now,
      ),
      this.config.gamesSwitchedOff(),
    ]);
    const rows = titles.map((title) => {
      const e = effective.get(title.slug);
      const enabled = title.engine ? (e?.config.settings.enabled ?? true) : title.dbEnabled;
      const state = titleState(title, enabled, e?.status.state ?? 'live', switchedOff);
      return { title, config: e?.config ?? null, status: e?.status ?? null, state };
    });
    return Object.assign(rows, { switchedOff });
  }

  async list(admin: AuthAdmin, query: GameCatalogueQuery) {
    const now = new Date();
    const [rows, activity, pending] = await Promise.all([
      this.titles(now),
      activityByGame(this.prisma, now),
      this.requests.requests(admin, { status: 'pending', take: 100 }),
    ]);
    const pendingBySlug = new Map<string, RequestView[]>();
    for (const r of pending)
      pendingBySlug.set(r.game.slug, [...(pendingBySlug.get(r.game.slug) ?? []), r]);

    const count = (s: TitleState) => rows.filter((r) => r.state === s).length;
    const kpis = {
      titles: rows.length,
      live: count('live'),
      playable: rows.filter((r) => r.title.engine).length,
      paused: count('paused'),
      /** Titles that would be live but refuse new stakes because the S6 global switch is off (fx14, power#2). */
      pausedByGlobalSwitch: count('paused_global'),
      maintenance: count('maintenance'),
      disabled: count('disabled'),
      catalogueOnly: count('catalogue_only'),
      managedElsewhere: count('managed_elsewhere'),
      pausedTitles: rows.filter((r) => r.state === 'paused').map((r) => r.title.name),
      maintenanceTitles: rows.filter((r) => r.state === 'maintenance').map((r) => r.title.name),
      pendingRequests: pending.length,
      pendingRefs: pending.map((p) => p.ref ?? p.approvalRef),
      pendingTitles: [...new Set(pending.map((p) => p.game.name))],
    };

    const q = query.q?.toLowerCase();
    const filtered = rows.filter((r) => {
      if (query.category && r.title.category !== query.category) return false;
      // "paused" also lists the titles paused by the global switch (they refuse new stakes just the same)
      if (query.status && r.state !== query.status && !(query.status === 'paused' && r.state === 'paused_global')) return false;
      if (q) {
        const hay =
          `${r.title.name} ${r.title.provider ?? ''} ${r.title.mechanic} ${r.title.slug} v${r.config?.version ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const total = filtered.length;
    const start = (query.page - 1) * query.pageSize;
    const page = filtered.slice(start, start + query.pageSize);
    const categoryCounts = Object.entries(CATEGORY_LABEL).map(([key, label]) => ({
      key,
      label,
      count: rows.filter((r) => r.title.category === key).length,
    }));

    return {
      generatedAt: now.toISOString(),
      kpis,
      /** The global games switch (S6): `banner` is non-null while it is OFF — every title then refuses new stakes. */
      globalSwitch: { off: rows.switchedOff, flag: 'games.simulation.enabled' },
      banner: globalSwitchBanner(rows.switchedOff),
      categories: categoryCounts.filter((c) => c.count > 0),
      items: page.map((r) => this.row(r, activity, pendingBySlug.get(r.title.slug) ?? [])),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      note: 'Limits are changed in Configuration and need a second approver. House edge, RNG and paytables are the engine’s published rules and read-only here; no external certificate is on record.',
      currency: 'DEMO',
      controls: 'versioned-dual-approved',
      isDemo: true,
    };
  }

  private row(
    r: Awaited<ReturnType<CatalogueService['titles']>>[number],
    activity: Awaited<ReturnType<typeof activityByGame>>,
    pending: RequestView[],
  ) {
    const { title, config, status, state } = r;
    const settings = config?.settings;
    const pendingConfig = pending.find((p) => p.kind === 'config') ?? null;
    return {
      slug: title.slug,
      name: title.name,
      category: title.category,
      categoryLabel: title.categoryLabel,
      provider: title.provider,
      mechanic: title.mechanic,
      engine: Boolean(title.engine),
      state,
      stateLabel: STATE_LABEL[state],
      houseEdge: edgeDisplay(title),
      limits: title.engine
        ? {
            minBet: settings!.minBet,
            maxBet: settings!.maxBet,
            tableMax: settings!.tableMax,
            perSpot: title.engine.kind === 'roulette',
          }
        : null,
      players24h: title.engine ? (activity.players24h.get(title.slug) ?? 0) : null,
      config: title.engine
        ? {
            version: config!.version,
            ref: config!.ref,
            label: config!.version === 0 ? 'Published rules' : `v${config!.version} · in force`,
            rulesVersion: title.engine.rulesVersion,
            pending: pendingConfig
              ? {
                  ref: pendingConfig.ref ?? pendingConfig.approvalRef,
                  approvalId: pendingConfig.approvalId,
                }
              : null,
          }
        : null,
      status: {
        state: status?.state ?? 'live',
        since: status?.since ?? null,
        until: status?.until ?? null,
        ref: status?.ref ?? null,
        pending: pending.find((p) => p.kind === 'status')?.approvalRef ?? null,
        /** true when this title would be live but the S6 global switch refuses its new stakes (state `paused_global`). */
        pausedByGlobalSwitch: state === 'paused_global',
      },
    };
  }

  // ── ADM-G3 ────────────────────────────────────────────────────────────────────────────────────

  async statusPage(admin: AuthAdmin) {
    const now = new Date();
    const [rows, activity, requests, incidents, health] = await Promise.all([
      this.titles(now),
      activityByGame(this.prisma, now),
      this.requests.requests(admin, { status: 'pending', take: 100 }),
      this.prisma.platformIncident.findMany({
        where: { status: { not: 'resolved' } },
        orderBy: { startedAt: 'desc' },
        take: 10,
      }),
      this.engineHealth(now),
    ]);
    const engine = rows.filter((r) => r.title.engine);
    const count = (s: TitleState) => rows.filter((r) => r.state === s).length;
    const switchedOff = rows.switchedOff;
    const windows = engine
      .filter((r) => r.status && (r.status.state === 'maintenance' || r.status.upcoming))
      .map((r) => ({
        game: { slug: r.title.slug, name: r.title.name },
        active:
          r.status!.state === 'maintenance'
            ? {
                ref: r.status!.ref,
                since: r.status!.since,
                until: r.status!.until,
                message: r.status!.publicMessage,
              }
            : null,
        upcoming: r.status!.upcoming,
      }));
    return {
      generatedAt: now.toISOString(),
      health: {
        titles: rows.length,
        playable: engine.length,
        /** Alias of `acceptingNewBets` kept for older clients — it counts titles that accept NEW bets, not "uptime". */
        operational: engine.filter((r) => r.state === 'live').length,
        /**
         * Playable titles that are not paused, in maintenance or disabled (fx8, truth#9: the old label said "Operational"). 0 while the S6
         * global switch is off: it refuses every new stake (fx14, power#2).
         */
        acceptingNewBets: engine.filter((r) => r.state === 'live').length,
        paused: count('paused'),
        /** Playable titles that would accept new bets but the S6 global switch refuses them. */
        pausedByGlobalSwitch: count('paused_global'),
        maintenance: count('maintenance'),
        disabled: count('disabled'),
        catalogueOnly: count('catalogue_only'),
      },
      globalSwitch: { off: switchedOff, flag: 'games.simulation.enabled' },
      banner: globalSwitchBanner(switchedOff),
      checks: [
        {
          key: 'global_switch',
          label: 'Global games switch (S6)',
          tone: switchedOff ? 'warning' : 'ok',
          detail: switchedOff
            ? 'OFF: every new stake is refused (503 GAMES_PAUSED); rounds in progress can be finished.'
            : 'ON: titles accept new stakes unless their own status or configuration says otherwise.',
        },
        ...health,
      ],
      incidents: incidents.map((i) => ({
        id: i.id,
        ref: `INC-${i.number}`,
        title: i.title,
        status: i.status,
        impact: i.impact,
        components: i.components,
        startedAt: i.startedAt.toISOString(),
      })),
      cards: engine.map((r) => ({
        slug: r.title.slug,
        name: r.title.name,
        category: r.title.categoryLabel,
        mechanic: r.title.mechanic,
        state: r.state,
        stateLabel: STATE_LABEL[r.state],
        since: r.status?.since ?? null,
        until: r.status?.until ?? null,
        ref: r.status?.ref ?? null,
        publicMessage: r.status?.publicMessage ?? null,
        bets24h: activity.bets24h.get(r.title.slug) ?? 0,
        players24h: activity.players24h.get(r.title.slug) ?? 0,
        openRounds: activity.openRounds.get(r.title.slug) ?? 0,
        lastBetAt: activity.lastBetAt.get(r.title.slug) ?? null,
        pending: requests.find((q) => q.kind === 'status' && q.game.slug === r.title.slug) ?? null,
      })),
      windows,
      requests: requests.filter((q) => q.kind === 'status'),
      canRequest: admin.permissions.includes('games.configure'),
      capabilities: {
        allowed: [
          'Pause new bets on a title',
          'Resume a paused title',
          'Schedule a maintenance window',
          'Hide a title from the lobby (Configuration: enabled)',
        ],
        notAvailable: [
          'Cancel, re-run or replay a round',
          'Change a result, multiplier or card',
          'Void a win or edit a payout',
          'View unrevealed server seeds',
        ],
      },
    };
  }

  /**
   * Honest engine checks from real data (no uptime or latency figures are invented). Each row says exactly what was checked
   * (fx8, truth#9): the round-loop row reads "last round activity", not "running"; the settlement row names its two queries; the
   * seed-pair row is a real query (a stored, well-formed commitment hash per ACTIVE pair), never a hard-coded "ok".
   */
  private async engineHealth(now: Date) {
    const staleBefore = new Date(now.getTime() - 6 * 3_600_000);
    const [chain, liveRound, lastRound, idleRounds, stuckCrash, activePairs, pairsWithoutHash] =
      await Promise.all([
        this.prisma.crashChain.findFirst({ where: { active: true }, orderBy: { createdAt: 'desc' } }),
        this.prisma.crashRound.findFirst({
          where: { status: { not: 'crashed' } },
          orderBy: { number: 'desc' },
        }),
        this.prisma.crashRound.findFirst({
          orderBy: { number: 'desc' },
          select: { updatedAt: true, number: true },
        }),
        this.prisma.gameResult.count({ where: { status: 'active', updatedAt: { lt: staleBefore } } }),
        this.prisma.$queryRaw<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM crash_bets b JOIN crash_rounds r ON r.id = b.round_id
          WHERE b.status = 'active' AND r.status = 'crashed'`,
        this.prisma.gameSession.count({ where: { status: 'active' } }),
        this.prisma.$queryRaw<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM game_sessions
          WHERE status = 'active' AND (server_seed_hash IS NULL OR server_seed_hash !~ '^[0-9a-f]{64}$')`,
      ]);
    const recent = Boolean(lastRound && now.getTime() - lastRound.updatedAt.getTime() < 60_000);
    const seedsLeft = chain ? chain.length - chain.nextIndex : null;
    return [
      {
        key: 'crash_loop',
        label: 'Orbit Rush round activity',
        tone: recent ? 'ok' : 'neutral',
        detail: recent
          ? `Round #${liveRound?.number ?? lastRound?.number} · last round activity less than 60 s ago`
          : 'No round activity in the last 60 s (the loop is off in this environment, or between rounds)',
      },
      {
        key: 'crash_chain',
        label: 'Orbit Rush seed chain',
        tone: seedsLeft === null ? 'neutral' : seedsLeft > 100 ? 'ok' : 'warning',
        detail:
          seedsLeft === null
            ? 'No chain committed yet'
            : `${seedsLeft.toLocaleString('en-US')} of ${chain!.length.toLocaleString('en-US')} committed seeds left`,
      },
      {
        key: 'settlement',
        label: 'Settlement',
        tone: stuckCrash[0]!.n === 0 && idleRounds === 0 ? 'ok' : 'warning',
        detail:
          stuckCrash[0]!.n === 0 && idleRounds === 0
            ? 'No Orbit Rush bet is unsettled after a crash and no stateful round has been idle for 6 h'
            : `${stuckCrash[0]!.n} Orbit Rush bet(s) unsettled after the crash · ${idleRounds} stateful round(s) idle for over 6 h`,
      },
      {
        key: 'seed_pairs',
        label: 'Player seed pairs',
        tone: pairsWithoutHash[0]!.n === 0 ? 'ok' : 'warning',
        detail:
          pairsWithoutHash[0]!.n === 0
            ? `${activePairs.toLocaleString('en-US')} active ${activePairs === 1 ? 'pair' : 'pairs'}, each with a stored commitment hash (whether every bet came after its commitment is checked in Statistics)`
            : `${pairsWithoutHash[0]!.n} of ${activePairs.toLocaleString('en-US')} active ${activePairs === 1 ? 'pair has' : 'pairs have'} no valid stored commitment hash`,
      },
    ];
  }
}
