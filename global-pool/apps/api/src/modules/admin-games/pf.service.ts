import { Injectable } from '@nestjs/common';
import { FAIR_GAMES, fairGame } from '@gp/shared/fair';
import type { PfLogsQuery, PfVerifyQuery } from '@gp/shared/schemas';
import { Prisma } from '@prisma/client';

import { AppConfig } from '../../config/app-config';
import { AppError, notFound } from '../../common/errors';
import { maskHandle } from '../admin-ops/csv';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BetsService } from '../games/engine/bets.service';
import { HistoryService } from './history.service';
import { toTitle } from './titles';

interface EventRow {
  at: Date;
  kind: 'seed_committed' | 'seed_revealed' | 'round_committed' | 'round_revealed';
  slug: string;
  scope: string;
  handle: string | null;
  round_number: number | null;
  commitment: string;
  seed: string | null;
  nonce_text: string | null;
  crash_point: string | null;
  active: boolean;
}

const EVENT_LABEL: Record<EventRow['kind'], string> = {
  seed_committed: 'New seed committed',
  seed_revealed: 'Seed pair revealed',
  round_committed: 'Round committed',
  round_revealed: 'Round revealed',
};

const shortHash = (h: string | null) => (h ? `${h.slice(0, 6)}…${h.slice(-6)}` : null);
const INTEGRITY_SAMPLE = 50;

/**
 * ADM-G7 Provably fair logs: the append-only record of every server-seed COMMITMENT, rotation / REVEAL and Orbit Rush round
 * commit / reveal, with a re-verify tool. Admins see commitments (hashes) and REVEALED seeds only: the server seed of an
 * active pair is stored encrypted and is never selected, returned or logged here — the SQL below reads `server_seed` (the
 * plain value that exists only after a rotation) and `server_seed_hash`, never `server_seed_enc`. Nothing here can request,
 * influence or re-roll randomness.
 */
@Injectable()
export class PfService {
  private integrityCache: {
    at: number;
    value: Awaited<ReturnType<PfService['computeIntegrity']>>;
  } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly bets: BetsService,
    private readonly history: HistoryService,
    private readonly appConfig: AppConfig,
  ) {}

  private eventsSql(query: Pick<PfLogsQuery, 'game' | 'event' | 'q'>): Prisma.Sql {
    const q = query.q?.trim();
    const hashPrefix = q && /^[0-9a-f]{6,64}$/i.test(q) ? `${q.toLowerCase()}%` : null;
    const roundNumber = q ? /^(?:CR-)?(\d{1,9})$/i.exec(q) : null;
    const handle =
      q && !hashPrefix && !roundNumber
        ? `%${q.replace(/^@/, '').replace(/[\\%_]/g, (c) => `\\${c}`)}%`
        : null;
    const wantPairs = !query.game || query.game !== 'orbit-rush';
    const wantRounds = !query.game || query.game === 'orbit-rush';
    const pairFilter: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.game && query.game !== 'orbit-rush')
      pairFilter.push(Prisma.sql`g.slug = ${query.game}`);
    if (hashPrefix) pairFilter.push(Prisma.sql`s.server_seed_hash LIKE ${hashPrefix}`);
    if (handle) pairFilter.push(Prisma.sql`u.handle ILIKE ${handle}`);
    if (roundNumber) pairFilter.push(Prisma.sql`FALSE`);
    const roundFilter: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (hashPrefix) roundFilter.push(Prisma.sql`cr.commitment LIKE ${hashPrefix}`);
    if (roundNumber) roundFilter.push(Prisma.sql`cr.number = ${Number(roundNumber[1])}`);
    if (handle) roundFilter.push(Prisma.sql`FALSE`);
    const pairs = Prisma.sql`
      SELECT s.created_at AS at, 'seed_committed'::text AS kind, g.slug AS slug, 'Player seed pair'::text AS scope, u.handle AS handle,
             NULL::int AS round_number, s.server_seed_hash AS commitment, NULL::text AS seed,
             'from 0'::text AS nonce_text, NULL::text AS crash_point, (s.status::text = 'active') AS active
      FROM game_sessions s JOIN games g ON g.id = s.game_id JOIN users u ON u.id = s.user_id
      WHERE ${Prisma.join(pairFilter, ' AND ')}
      UNION ALL
      SELECT COALESCE(s.ended_at, s.updated_at) AS at, 'seed_revealed'::text, g.slug, 'Player seed pair'::text, u.handle,
             NULL::int, s.server_seed_hash, s.server_seed, ('0 – ' || GREATEST(s.nonce - 1, 0)::text)::text, NULL::text, FALSE
      FROM game_sessions s JOIN games g ON g.id = s.game_id JOIN users u ON u.id = s.user_id
      WHERE s.status::text <> 'active' AND s.server_seed IS NOT NULL AND ${Prisma.join(pairFilter, ' AND ')}`;
    const rounds = Prisma.sql`
      SELECT cr.betting_opens_at AS at, 'round_committed'::text AS kind, 'orbit-rush'::text AS slug, 'Round'::text AS scope, NULL::text AS handle,
             cr.number AS round_number, cr.commitment AS commitment, NULL::text AS seed, NULL::text AS nonce_text,
             NULL::text AS crash_point, (cr.status::text <> 'crashed') AS active
      FROM crash_rounds cr WHERE ${Prisma.join(roundFilter, ' AND ')}
      UNION ALL
      SELECT cr.crashed_at, 'round_revealed'::text, 'orbit-rush'::text, 'Round'::text, NULL::text,
             cr.number, cr.commitment, cr.seed, NULL::text, cr.crash_point::text, FALSE
      FROM crash_rounds cr WHERE cr.status::text = 'crashed' AND cr.seed IS NOT NULL AND ${Prisma.join(roundFilter, ' AND ')}`;
    const union =
      wantPairs && wantRounds
        ? Prisma.sql`${pairs} UNION ALL ${rounds}`
        : wantRounds
          ? rounds
          : pairs;
    return Prisma.sql`SELECT * FROM (${union}) e ${query.event ? Prisma.sql`WHERE e.kind = ${query.event}` : Prisma.empty}`;
  }

  /**
   * `maskHandles`: the audited EXPORT passes true so the file carries "@n•••k" exactly like the history, catalogue and
   * statistics exports (fx8, runner#5); the on-screen G7 view (games.read holders) shows the handle as before — an open owner
   * decision.
   */
  async logs(query: PfLogsQuery, opts: { maskHandles?: boolean } = {}) {
    const base = this.eventsSql(query);
    const offset = (query.page - 1) * query.pageSize;
    const [rows, count] = await Promise.all([
      this.prisma.$queryRaw<
        EventRow[]
      >`${base} ORDER BY at DESC, kind LIMIT ${query.pageSize} OFFSET ${offset}`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM (${base}) c`,
    ]);
    const games = await this.prisma.game.findMany({
      select: {
        slug: true,
        name: true,
        category: true,
        mechanic: true,
        edgeLabel: true,
        mode: true,
        enabled: true,
      },
    });
    const byslug = new Map(games.map((g) => [g.slug, toTitle(g)]));
    const total = count[0]?.n ?? 0;
    return {
      items: rows.map((r) => ({
        at: r.at.toISOString(),
        kind: r.kind,
        event: EVENT_LABEL[r.kind],
        game: { slug: r.slug, name: byslug.get(r.slug)?.name ?? r.slug },
        scope:
          r.kind === 'round_committed' || r.kind === 'round_revealed'
            ? `Round #${r.round_number}${r.crash_point ? ` · crashed ${r.crash_point}×` : ''}`
            : `${r.scope}${r.handle ? ` · ${opts.maskHandles ? maskHandle(r.handle) : `@${r.handle}`}` : ''}`,
        commitment: r.commitment,
        commitmentShort: shortHash(r.commitment),
        // Only a REVEALED seed is ever returned: it is NULL for every active pair / live round.
        revealedSeed: r.seed,
        revealedSeedShort: shortHash(r.seed),
        nonce: r.nonce_text,
        status:
          r.kind === 'seed_committed'
            ? r.active
              ? 'active'
              : 'rotated'
            : r.kind === 'round_committed'
              ? r.active
                ? 'active'
                : 'revealed'
              : 'revealed',
        sealed: r.seed === null,
      })),
      games: [...byslug.values()]
        .filter((t) => t.engine)
        .map((t) => ({ slug: t.slug, name: t.name })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      note: 'Append-only. Hashes and revealed seeds only — an unrevealed server seed is sealed (encrypted) and can be read by no admin role.',
      isDemo: true,
    };
  }

  async summary(now = new Date()) {
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const prev = new Date(since.getTime() - 30 * 86_400_000);
    const [
      pairs,
      pairsPrev,
      revealedPairs,
      revealedRounds,
      active,
      rounds30,
      committed,
      integrity,
    ] = await Promise.all([
      this.prisma.gameSession.count({ where: { createdAt: { gte: since } } }),
      this.prisma.gameSession.count({ where: { createdAt: { gte: prev, lt: since } } }),
      this.prisma.gameSession.count({
        where: { status: 'finished', serverSeed: { not: null }, endedAt: { gte: since } },
      }),
      this.prisma.crashRound.count({ where: { status: 'crashed', crashedAt: { gte: since } } }),
      this.prisma.gameSession.count({ where: { status: 'active' } }),
      this.prisma.crashRound.count({ where: { bettingOpensAt: { gte: since } } }),
      this.prisma.$queryRaw<{ total: number; bad: number }[]>`
        SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE r.created_at < s.created_at)::int AS bad
        FROM game_results r JOIN game_sessions s ON s.id = r.session_id WHERE r.created_at >= ${since}`,
      this.integrity(),
    ]);
    return {
      generatedAt: now.toISOString(),
      seedPairsCommitted: { value: pairs, previous: pairsPrev, since: since.toISOString() },
      seedsRevealed: {
        pairs: revealedPairs,
        rounds: revealedRounds,
        value: revealedPairs + revealedRounds,
        stillActive: active,
      },
      rounds: { committed: rounds30, revealed: revealedRounds },
      committedBeforeFirstBet: {
        total: committed[0]?.total ?? 0,
        violations: committed[0]?.bad ?? 0,
      },
      integrity,
      isDemo: true,
    };
  }

  /** Server-side re-derivation of the latest revealed bets (sampled; cached for a minute). */
  async integrity() {
    if (this.integrityCache && Date.now() - this.integrityCache.at < 60_000)
      return this.integrityCache.value;
    const value = await this.computeIntegrity();
    this.integrityCache = { at: Date.now(), value };
    return value;
  }

  private async computeIntegrity() {
    const rows = await this.prisma.$queryRaw<{ id: string; user_id: string }[]>`
      SELECT r.id::text AS id, r.user_id::text AS user_id
      FROM game_results r JOIN game_sessions s ON s.id = r.session_id
      WHERE r.status = 'settled' AND r.user_id IS NOT NULL AND s.status::text <> 'active' AND s.server_seed IS NOT NULL
      ORDER BY r.created_at DESC LIMIT ${INTEGRITY_SAMPLE}`;
    let matches = 0;
    let mismatches = 0;
    let notReplayable = 0;
    for (const r of rows) {
      try {
        const v = await this.bets.verification(r.user_id, r.id);
        if (v.replayable === false) notReplayable += 1;
        else if (v.matches === true && v.commitmentValid !== false) matches += 1;
        else mismatches += 1;
      } catch {
        notReplayable += 1;
      }
    }
    return {
      sample: rows.length,
      matches,
      mismatches,
      notReplayable,
      sampleSize: INTEGRITY_SAMPLE,
    };
  }

  /** The re-verify tool: a bet reference (D-10482, CRB-77) or an Orbit Rush round number (CR-55102). */
  async verify(query: PfVerifyQuery) {
    const info = fairGame(query.game);
    if (!info) throw notFound('Game');
    const ref = query.ref.trim();
    if (query.game === 'orbit-rush') {
      const crashBet = /^CRB-(\d{1,9})$/i.exec(ref);
      if (crashBet) {
        const bet = await this.prisma.crashBet.findFirst({
          where: { refNumber: Number(crashBet[1]) },
          select: { id: true },
        });
        if (!bet) throw notFound('Bet');
        return this.history.detail(bet.id);
      }
      const m = /^(?:CR-)?(\d{1,9})$/i.exec(ref);
      if (!m)
        throw new AppError(
          'BAD_REQUEST',
          'Use a round number like CR-55102 or a bet reference like CRB-77',
          { reason: 'BAD_REF' },
        );
      const round = await this.prisma.crashRound.findUnique({ where: { number: Number(m[1]) } });
      if (!round) throw notFound('Round');
      const chain = await this.prisma.crashChain.findUniqueOrThrow({
        where: { id: round.chainId },
      });
      const crashed = round.status === 'crashed' && Boolean(round.seed);
      return {
        kind: 'round' as const,
        game: { slug: 'orbit-rush', name: info.name },
        ref: `CR-${round.number}`,
        fairness: {
          serverSeedHash: round.commitment,
          serverSeed: crashed ? round.seed : null,
          clientSeed: chain.salt,
          nonce: 0,
          revealed: crashed,
          chainCommitment: chain.commitment,
          recorded: crashed && round.crashPoint ? round.crashPoint.toFixed(2) : null,
          message: crashed
            ? 'The round seed was revealed at the crash. Verify it with the public verifier: seed → commitment → chain commitment → crash point.'
            : 'The round seed is revealed when the round crashes.',
        },
        isDemo: true,
      };
    }
    const m = /^([A-Za-z]{1,3})-(\d{1,9})$/.exec(ref);
    if (!m || m[1]!.toUpperCase() !== info.refPrefix) {
      throw new AppError(
        'BAD_REQUEST',
        `Use a ${info.name} bet reference like ${info.refPrefix}-10482`,
        { reason: 'BAD_REF' },
      );
    }
    const bet = await this.prisma.gameResult.findFirst({
      where: { refNumber: Number(m[2]), session: { game: { slug: query.game } } },
      select: { id: true },
    });
    if (!bet) throw notFound('Bet');
    return this.history.detail(bet.id);
  }

  /** The VRF panel: latest Global Pool randomness requests (read-only — nothing here can request or influence one). */
  async vrf() {
    const [requests, next] = await Promise.all([
      this.prisma.randomnessRequest.findMany({
        orderBy: { requestedAt: 'desc' },
        take: 5,
        include: { round: { select: { number: true, status: true, closesAt: true } } },
      }),
      this.prisma.round.findFirst({
        where: { status: { in: ['open', 'closed', 'drawing'] } },
        orderBy: { closesAt: 'asc' },
      }),
    ]);
    const env = this.appConfig.env as unknown as Record<string, unknown>;
    return {
      provider: typeof env.RANDOMNESS_PROVIDER === 'string' ? env.RANDOMNESS_PROVIDER : 'mock',
      network: 'Arbitrum Sepolia (421614)',
      contract:
        typeof env.POOL_CONTRACT_ADDRESS === 'string' && env.POOL_CONTRACT_ADDRESS
          ? env.POOL_CONTRACT_ADDRESS
          : null,
      nextDraw: next
        ? {
            roundNumber: next.number,
            status: next.status,
            closesAt: next.closesAt.toISOString(),
            entries: next.entriesCount,
            requested: requests.some((r) => r.round.number === next.number),
          }
        : null,
      items: requests.map((r) => ({
        roundNumber: r.round.number,
        roundStatus: r.round.status,
        status: r.status,
        provider: r.provider,
        requestId: r.requestId,
        requestedAt: r.requestedAt.toISOString(),
        fulfilledAt: r.fulfilledAt?.toISOString() ?? null,
        confirmations: r.confirmations,
        randomWord: r.randomWord,
        failureReason: r.failureReason,
      })),
      note: 'This panel can read requests and proofs. It cannot request, re-request, reject or delay randomness — the pool contract does that at the real close time.',
      isDemo: true,
      fairGames: Object.keys(FAIR_GAMES).length,
    };
  }
}
