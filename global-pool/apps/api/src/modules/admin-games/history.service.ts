import { Injectable } from '@nestjs/common';
import { FAIR_GAMES, fairGame } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import type { GameHistoryQuery } from '@gp/shared/schemas';
import { Prisma } from '@prisma/client';

import { notFound } from '../../common/errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BetsService } from '../games/engine/bets.service';
import { CrashEngineService } from '../games/engine/crash.service';
import { credits, refOf } from '../games/engine/games-common';
import { GameConfigService } from './game-config.service';
import { netOf, resultLabel, type BetFacts } from './result-labels';
import { toTitle } from './titles';

interface UnionRow {
  id: string;
  kind: 'bet' | 'crash';
  slug: string;
  ref_number: number;
  at: Date;
  status: string;
  stake: string;
  payout: string;
  handle: string | null;
  public_id: string;
  hash: string | null;
  revealed: boolean;
  round_number: number | null;
  params: Record<string, unknown> | null;
  outcome: Record<string, unknown> | null;
  state: Record<string, unknown> | null;
  cash_out_multiplier: string | null;
  cash_out_kind: string | null;
  auto_cash_out: string | null;
  crash_point: string | null;
  round_status: string | null;
}

const REF = /^([A-Za-z]{1,3})-(\d{1,9})$/;

/**
 * ADM-G6 Game history: a searchable, read-only, newest-first record of every settled bet and open round across the engine
 * titles. Rows are append-only data: there is no endpoint to edit, delete, hide or re-settle a bet. Every row links to its
 * proof (commitment hash; the server seed only once the pair was rotated / the round crashed) and the server's own
 * re-derivation of the result.
 */
@Injectable()
export class HistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bets: BetsService,
    private readonly crash: CrashEngineService,
    private readonly config: GameConfigService,
  ) {}

  /** WHERE fragments shared by the page, the count and the export. `alias` differs per table. */
  private filters(query: GameHistoryQuery, kind: 'bet' | 'crash'): Prisma.Sql {
    const t = kind === 'bet' ? Prisma.raw('r') : Prisma.raw('b');
    const created = Prisma.sql`${t}.created_at`;
    const parts: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.from) parts.push(Prisma.sql`${created} >= ${new Date(query.from)}`);
    if (query.to) parts.push(Prisma.sql`${created} <= ${new Date(query.to)}`);
    if (query.status) {
      parts.push(
        query.status === 'active'
          ? Prisma.sql`${t}.status::text = 'active'`
          : Prisma.sql`${t}.status::text <> 'active'`,
      );
    }
    if (query.minStake) parts.push(Prisma.sql`${t}.stake >= ${query.minStake}::numeric`);
    if (query.result === 'win')
      parts.push(Prisma.sql`${t}.status::text <> 'active' AND ${t}.payout > ${t}.stake`);
    if (query.result === 'loss')
      parts.push(Prisma.sql`${t}.status::text <> 'active' AND ${t}.payout < ${t}.stake`);
    const q = query.q?.trim();
    if (q) {
      const ref = REF.exec(q);
      if (ref) {
        const prefix = ref[1]!.toUpperCase();
        const n = Number(ref[2]);
        if (kind === 'crash') {
          // CRB-77 = a crash bet; CR-55102 = a crash round
          parts.push(
            prefix === 'CRB'
              ? Prisma.sql`b.ref_number = ${n}`
              : prefix === 'CR'
                ? Prisma.sql`cr.number = ${n}`
                : Prisma.sql`FALSE`,
          );
        } else {
          parts.push(Prisma.sql`r.ref_number = ${n} AND g.slug = ANY(${slugsWithPrefix(prefix)})`);
        }
      } else if (/^[0-9a-f]{6,64}$/i.test(q)) {
        parts.push(
          kind === 'bet'
            ? Prisma.sql`s.server_seed_hash LIKE ${`${q.toLowerCase()}%`}`
            : Prisma.sql`cr.commitment LIKE ${`${q.toLowerCase()}%`}`,
        );
      } else {
        parts.push(
          Prisma.sql`u.handle ILIKE ${`%${q.replace(/^@/, '').replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`,
        );
      }
    }
    return Prisma.join(parts, ' AND ');
  }

  async page(query: GameHistoryQuery) {
    const includeBets = !query.game || query.game !== 'orbit-rush';
    const includeCrash = !query.game || query.game === 'orbit-rush';
    const gameFilter =
      query.game && query.game !== 'orbit-rush'
        ? Prisma.sql`AND g.slug = ${query.game}`
        : Prisma.empty;
    const betSql = Prisma.sql`
      SELECT r.id::text AS id, 'bet'::text AS kind, g.slug AS slug, r.ref_number AS ref_number,
             COALESCE(r.settled_at, r.created_at) AS at, r.status::text AS status, r.stake::text AS stake, r.payout::text AS payout,
             u.handle AS handle, u.public_id AS public_id, s.server_seed_hash AS hash, (s.status::text <> 'active') AS revealed,
             NULL::int AS round_number, r.params AS params, r.outcome AS outcome, r.state AS state,
             NULL::text AS cash_out_multiplier, NULL::text AS cash_out_kind, NULL::text AS auto_cash_out,
             NULL::text AS crash_point, NULL::text AS round_status
      FROM game_results r
      JOIN games g ON g.id = r.game_id
      JOIN game_sessions s ON s.id = r.session_id
      JOIN users u ON u.id = r.user_id
      WHERE r.user_id IS NOT NULL ${gameFilter} AND ${this.filters(query, 'bet')}`;
    const crashSql = Prisma.sql`
      SELECT b.id::text AS id, 'crash'::text AS kind, 'orbit-rush'::text AS slug, b.ref_number AS ref_number,
             COALESCE(b.cashed_out_at, b.updated_at) AS at, b.status::text AS status, b.stake::text AS stake, b.payout::text AS payout,
             u.handle AS handle, u.public_id AS public_id, cr.commitment AS hash, (cr.status::text = 'crashed') AS revealed,
             cr.number AS round_number, NULL::jsonb AS params, NULL::jsonb AS outcome, NULL::jsonb AS state,
             b.cash_out_multiplier::text AS cash_out_multiplier, b.cash_out_kind AS cash_out_kind, b.auto_cash_out::text AS auto_cash_out,
             cr.crash_point::text AS crash_point, cr.status::text AS round_status
      FROM crash_bets b
      JOIN crash_rounds cr ON cr.id = b.round_id
      JOIN users u ON u.id = b.user_id
      WHERE ${this.filters(query, 'crash')}`;
    const union =
      includeBets && includeCrash
        ? Prisma.sql`${betSql} UNION ALL ${crashSql}`
        : includeCrash
          ? crashSql
          : betSql;
    const offset = (query.page - 1) * query.pageSize;
    const [rows, countRows, sums] = await Promise.all([
      this.prisma.$queryRaw<
        UnionRow[]
      >`SELECT * FROM (${union}) x ORDER BY at DESC, id LIMIT ${query.pageSize} OFFSET ${offset}`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM (${union}) x`,
      this.prisma.$queryRaw<{ stake: string; payout: string }[]>`
        SELECT COALESCE(SUM(stake::numeric), 0)::text AS stake, COALESCE(SUM(payout::numeric), 0)::text AS payout FROM (${union}) x WHERE status <> 'active'`,
    ]);
    const total = countRows[0]?.n ?? 0;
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
    return {
      items: rows.map((r) => this.item(r, byslug)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      summary: {
        wagered: credits(sums[0]?.stake),
        returned: credits(sums[0]?.payout),
        net: credits(
          money(sums[0]?.payout ?? '0')
            .minus(money(sums[0]?.stake ?? '0'))
            .toFixed(),
        ),
      },
      games: [...byslug.values()]
        .filter((t) => t.engine)
        .map((t) => ({ slug: t.slug, name: t.name })),
      note: 'History is append-only: no admin can edit, delete, hide or re-settle a bet. Exports are written to the audit log with the filters used.',
      currency: 'DEMO',
      isDemo: true,
    };
  }

  private facts(r: UnionRow): BetFacts {
    return {
      slug: r.slug,
      status: r.status,
      stake: r.stake,
      payout: r.payout,
      params: r.params,
      outcome: r.outcome,
      state: r.state,
      ...(r.kind === 'crash'
        ? {
            crash: {
              cashOutMultiplier: r.cash_out_multiplier,
              cashOutKind: r.cash_out_kind,
              autoCashOut: r.auto_cash_out,
              crashPoint: r.crash_point,
              roundStatus: r.round_status ?? 'crashed',
            },
          }
        : {}),
    };
  }

  private item(r: UnionRow, titles: Map<string, ReturnType<typeof toTitle>>) {
    const t = titles.get(r.slug);
    const label = resultLabel(this.facts(r));
    const ref = r.kind === 'crash' ? `CRB-${r.ref_number}` : refOf(r.slug, r.ref_number);
    const settled = r.status !== 'active';
    return {
      id: r.id,
      kind: r.kind,
      ref,
      at: r.at.toISOString(),
      game: { slug: r.slug, name: t?.name ?? r.slug },
      round: r.kind === 'crash' ? `Round #${r.round_number}` : null,
      player: { handle: r.handle, publicId: r.public_id },
      stake: credits(r.stake),
      payout: settled ? credits(r.payout) : null,
      net: settled ? credits(netOf(r.stake, r.payout)) : null,
      status: r.status === 'active' ? 'open' : 'settled',
      result: label,
      proof: {
        hash: r.hash,
        shortHash: r.hash ? `${r.hash.slice(0, 4)}…${r.hash.slice(-4)}` : null,
        revealed: r.revealed,
        label: r.revealed
          ? 'Seed revealed'
          : r.kind === 'crash'
            ? 'Reveals at crash'
            : 'Seed sealed',
      },
    };
  }

  /** One bet with its proof and the server's re-derivation (the page's right-hand panel). */
  async detail(id: string) {
    const bet = await this.prisma.gameResult.findUnique({
      where: { id },
      include: {
        session: {
          include: {
            game: { select: { slug: true, name: true } },
            user: { select: { handle: true, publicId: true } },
          },
        },
      },
    });
    if (bet && bet.userId) {
      const slug = bet.session.game.slug;
      const verification = await this.bets.verification(bet.userId, id);
      const entries = await this.prisma.demoCreditEntry.findMany({
        where: { betId: id },
        orderBy: { createdAt: 'asc' },
        select: { id: true, kind: true, amount: true, createdAt: true },
        take: 10,
      });
      const configAt = await this.configAt(slug, bet.createdAt);
      const pairBets = await this.prisma.gameResult.count({ where: { sessionId: bet.sessionId } });
      return {
        kind: 'bet' as const,
        id: bet.id,
        ref: refOf(slug, bet.refNumber),
        game: bet.session.game,
        player: bet.session.user,
        status: bet.status === 'active' ? 'open' : 'settled',
        stake: credits(bet.stake),
        payout: bet.status === 'active' ? null : credits(bet.payout),
        net:
          bet.status === 'active'
            ? null
            : credits(netOf(bet.stake.toFixed(), bet.payout.toFixed())),
        multiplier: bet.multiplier ? money(bet.multiplier.toFixed()).toFixed(4) : null,
        result: resultLabel({
          slug,
          status: bet.status,
          stake: bet.stake.toFixed(),
          payout: bet.payout.toFixed(),
          params: bet.params as Record<string, unknown> | null,
          outcome: bet.outcome as Record<string, unknown> | null,
          state: bet.state as Record<string, unknown> | null,
        }),
        createdAt: bet.createdAt.toISOString(),
        settledAt: bet.settledAt?.toISOString() ?? null,
        rulesVersion: bet.rulesVersion,
        configVersion: configAt,
        fairness: {
          serverSeedHash: verification.verify.serverSeedHash,
          serverSeed: verification.verify.serverSeed,
          clientSeed: verification.verify.clientSeed,
          nonce: verification.verify.nonce,
          revealed: verification.revealed,
          commitmentValid: verification.commitmentValid,
          recomputed: verification.recomputed,
          matches: verification.matches,
          replayable: verification.replayable,
          message: verification.message,
          betsOnPair: pairBets,
        },
        ledger: entries.map((e) => ({
          id: e.id,
          ref: `DC-${e.id.slice(0, 8).toUpperCase()}`,
          kind: e.kind,
          amount: credits(e.amount),
          at: e.createdAt.toISOString(),
        })),
        currency: 'DEMO',
        isDemo: true,
      };
    }
    const cb = await this.prisma.crashBet.findUnique({
      where: { id },
      include: { round: true, user: { select: { handle: true, publicId: true } } },
    });
    if (!cb) throw notFound('Bet');
    const verify = cb.round.status === 'crashed' ? await this.crash.verify(cb.round.number) : null;
    const facts: BetFacts = {
      slug: 'orbit-rush',
      status: cb.status,
      stake: cb.stake.toFixed(),
      payout: cb.payout.toFixed(),
      crash: {
        cashOutMultiplier: cb.cashOutMultiplier
          ? money(cb.cashOutMultiplier.toFixed()).toFixed(2)
          : null,
        cashOutKind: cb.cashOutKind,
        autoCashOut: cb.autoCashOut ? money(cb.autoCashOut.toFixed()).toFixed(2) : null,
        crashPoint: cb.round.crashPoint ? money(cb.round.crashPoint.toFixed()).toFixed(2) : null,
        roundStatus: cb.round.status,
      },
    };
    return {
      kind: 'crash' as const,
      id: cb.id,
      ref: `CRB-${cb.refNumber}`,
      game: { slug: 'orbit-rush', name: FAIR_GAMES['orbit-rush'].name },
      player: cb.user,
      status: cb.status === 'active' ? 'open' : 'settled',
      stake: credits(cb.stake),
      payout: cb.status === 'active' ? null : credits(cb.payout),
      net: cb.status === 'active' ? null : credits(netOf(cb.stake.toFixed(), cb.payout.toFixed())),
      multiplier: cb.cashOutMultiplier ? money(cb.cashOutMultiplier.toFixed()).toFixed(2) : null,
      result: resultLabel(facts),
      createdAt: cb.createdAt.toISOString(),
      settledAt: cb.cashedOutAt?.toISOString() ?? null,
      rulesVersion: FAIR_GAMES['orbit-rush'].rulesVersion,
      configVersion: await this.configAt('orbit-rush', cb.createdAt),
      round: {
        number: cb.round.number,
        status: cb.round.status,
        crashPoint: facts.crash!.crashPoint,
      },
      fairness: {
        serverSeedHash: cb.round.commitment,
        serverSeed: cb.round.status === 'crashed' ? cb.round.seed : null,
        clientSeed: null,
        nonce: null,
        revealed: cb.round.status === 'crashed',
        commitmentValid: verify && 'commitmentValid' in verify ? verify.commitmentValid : null,
        recomputed:
          verify && 'recomputed' in verify
            ? (verify.recomputed as unknown as Record<string, unknown>)
            : null,
        matches: verify && 'matches' in verify ? verify.matches : null,
        replayable: verify ? true : null,
        message:
          cb.round.status === 'crashed'
            ? 'Re-derived from the round seed (revealed at the crash) and the public chain commitment.'
            : 'The round seed is revealed when the round crashes.',
        betsOnPair: null,
      },
      ledger: [],
      currency: 'DEMO',
      isDemo: true,
    };
  }

  /** The configuration version that was in force when a bet was placed (derived from the append-only activations). */
  private async configAt(slug: string, at: Date): Promise<number> {
    if (!fairGame(slug)) return 0;
    return (await this.config.effective(slug, at)).version;
  }
}

function slugsWithPrefix(prefix: string): string[] {
  return Object.values(FAIR_GAMES)
    .filter((g) => g.refPrefix === prefix)
    .map((g) => g.slug);
}
