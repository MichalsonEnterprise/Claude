import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  POOL_GAME_SLUG,
  fixedDown,
  minPrizeValue,
  multiplierText,
  shortHash,
  winsFrom,
  type WinProof,
  type WinRowView,
  type WinnersQuery,
  type WinnersSummaryView,
  type WinnersView,
  type WinSort,
} from '@gp/shared/community';
import { formatRoundNumber } from '@gp/shared/format';
import { FAIR_GAMES } from '@gp/shared/fair';
import { sum } from '@gp/shared/money';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { refOf } from '../games/engine/games-common';
import { COMMUNITY_CACHE_TTL_MS, TtlCache } from './community-common';
import { PreferencesService } from './preferences.service';

interface RawWin {
  kind: 'pool' | 'game';
  row_id: string;
  slug: string;
  at: Date;
  amount: string;
  stake: string | null;
  multiplier: string | null;
  ref_number: number | null;
  round_number: number | null;
  place: number | null;
  share_bps: number | null;
  pool_amount: string | null;
  user_id: string | null;
  snapshot_handle: string | null;
  is_demo: boolean;
  seed_hash: string | null;
  /** The player is a seeded DEMO persona (users.is_demo) or a DEMO snapshot without an account. */
  persona_demo: boolean;
}

interface RoundProof {
  verifiable: boolean;
  provider: string | null;
}

const gameName = (slug: string): string =>
  slug === POOL_GAME_SLUG
    ? 'Global Pool'
    : (FAIR_GAMES[slug as keyof typeof FAIR_GAMES]?.name ?? slug);

/**
 * Winners Hall (PUB-05). Only REAL settled results are listed: Global Pool prizes of settled rounds (the `winners`
 * table, written only by settlement) and settled DEMO-credit game bets that paid more than the stake. Nothing is
 * generated, padded or edited here. Names come from `PreferencesService.playersOf` — a win whose player did not opt in
 * is listed as "Hidden player" (amount, date and proof stay public, like the Global Pool verify page).
 */
@Injectable()
export class WinnersService {
  private readonly cache = new TtlCache<unknown>(COMMUNITY_CACHE_TTL_MS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly prefs: PreferencesService,
  ) {}

  /** Test hook: forget cached views. */
  invalidate(): void {
    this.cache.clear();
  }

  // ── list ──────────────────────────────────────────────────────────────────────────────────────

  private unionSql(q: WinnersQuery): Prisma.Sql | null {
    const wantsPool = q.scope !== 'games' && (!q.game || q.game === POOL_GAME_SLUG);
    const wantsGames = q.scope !== 'pool' && q.game !== POOL_GAME_SLUG;
    const parts: Prisma.Sql[] = [];
    if (wantsPool) {
      parts.push(Prisma.sql`
        SELECT 'pool'::text AS kind, w.id::text AS row_id, 'global-pool'::text AS slug, r.settled_at AS at,
               w.amount::text AS amount, NULL::text AS stake, NULL::text AS multiplier, NULL::int AS ref_number,
               r.number AS round_number, w.rank AS place, r.prize_split_bps[w.rank] AS share_bps,
               r.pool_amount::text AS pool_amount, w.user_id::text AS user_id, w.handle_snapshot AS snapshot_handle,
               w.is_demo AS is_demo, NULL::text AS seed_hash, w.amount AS amount_n, NULL::numeric AS mult_n,
               COALESCE(uu.is_demo, w.is_demo, false) AS persona_demo
        FROM winners w JOIN rounds r ON r.id = w.round_id
        LEFT JOIN users uu ON uu.id = w.user_id
        WHERE r.status = 'settled' AND r.settled_at IS NOT NULL AND w.amount > 0`);
    }
    if (wantsGames) {
      parts.push(Prisma.sql`
        SELECT 'game'::text AS kind, r.id::text AS row_id, g.slug AS slug,
               COALESCE(r.settled_at, r.created_at) AS at, r.payout::text AS amount, r.stake::text AS stake,
               COALESCE(r.multiplier, CASE WHEN r.stake > 0 THEN r.payout / r.stake END)::text AS multiplier,
               r.ref_number AS ref_number, NULL::int AS round_number, NULL::int AS place, NULL::int AS share_bps,
               NULL::text AS pool_amount, r.user_id::text AS user_id, NULL::text AS snapshot_handle,
               true AS is_demo, gs.server_seed_hash AS seed_hash, r.payout AS amount_n,
               COALESCE(r.multiplier, CASE WHEN r.stake > 0 THEN r.payout / r.stake END) AS mult_n,
               COALESCE(uu.is_demo, false) AS persona_demo
        FROM game_results r
        JOIN game_sessions gs ON gs.id = r.session_id
        JOIN games g ON g.id = gs.game_id
        LEFT JOIN users uu ON uu.id = r.user_id
        WHERE r.status = 'settled' AND r.currency = 'DEMO' AND r.payout > r.stake`);
      parts.push(Prisma.sql`
        SELECT 'game'::text, b.id::text, 'orbit-rush'::text, COALESCE(b.cashed_out_at, cr.crashed_at),
               b.payout::text, b.stake::text, b.cash_out_multiplier::text, b.ref_number, cr.number, NULL::int,
               NULL::int, NULL::text, b.user_id::text, NULL::text, true, NULL::text, b.payout,
               b.cash_out_multiplier, COALESCE(uu.is_demo, false)
        FROM crash_bets b JOIN crash_rounds cr ON cr.id = b.round_id
        LEFT JOIN users uu ON uu.id = b.user_id
        WHERE b.status = 'cashed_out' AND b.currency = 'DEMO' AND b.payout > b.stake`);
    }
    if (parts.length === 0) return null;
    return parts.reduce((a, b) => Prisma.sql`${a} UNION ALL ${b}`);
  }

  /** Deterministic order (stable pagination): the sort key, then the time, then round / place / reference, then id. */
  private orderBy(sort: WinSort): Prisma.Sql {
    const tail = Prisma.sql`x.round_number DESC NULLS LAST, x.place ASC NULLS LAST, x.ref_number DESC NULLS LAST, x.row_id ASC`;
    if (sort === 'win') return Prisma.sql`x.amount_n DESC, x.at DESC, ${tail}`;
    if (sort === 'multiplier') {
      return Prisma.sql`x.mult_n DESC NULLS LAST, x.amount_n DESC, x.at DESC, ${tail}`;
    }
    return Prisma.sql`x.at DESC, ${tail}`;
  }

  /** Verifiable + provider of each settled round (a fulfilled draw with its random word and the full entry list). */
  private async roundProofs(numbers: number[]): Promise<Map<number, RoundProof>> {
    if (numbers.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<
      {
        number: number;
        provider: string | null;
        has_word: boolean | null;
        entries_count: number;
        entry_rows: number;
      }[]
    >(Prisma.sql`
      SELECT r.number, rr.provider::text AS provider, (rr.random_word IS NOT NULL) AS has_word,
             r.entries_count, (SELECT count(*) FROM entries e WHERE e.round_id = r.id)::int AS entry_rows
      FROM rounds r
      LEFT JOIN LATERAL (
        SELECT q.provider, q.random_word FROM randomness_requests q
        WHERE q.round_id = r.id AND q.status = 'fulfilled' ORDER BY q.created_at DESC LIMIT 1
      ) rr ON true
      WHERE r.number IN (${Prisma.join(numbers)})`);
    return new Map(
      rows.map((r) => [
        r.number,
        {
          verifiable: !!r.has_word && r.entries_count > 0 && r.entry_rows === r.entries_count,
          provider: r.provider,
        },
      ]),
    );
  }

  /**
   * `listed` = the player may be named on the boards. A seed-pair game row publishes the player's session seed commitment,
   * which is the same for every win of that session: for a hidden player it would group their wins into one profile
   * (verify2 privacy#7), and it is labelled "not verifiable" anyway, so it is only shown for listed players.
   */
  private proofOf(row: RawWin, rounds: Map<number, RoundProof>, listed: boolean): WinProof {
    if (row.kind === 'pool') {
      const p = rounds.get(row.round_number ?? -1);
      return {
        kind: 'round',
        label: p?.verifiable ? 'Verify draw' : 'Draw details',
        href: `/pool/rounds/${row.round_number}/verify`,
        verifiable: !!p?.verifiable,
        commitment: null,
        provider: p?.provider ?? null,
      };
    }
    if (row.slug === 'orbit-rush') {
      return {
        kind: 'orbit_round',
        label: `Check round ${refOf('orbit-rush', row.round_number ?? 0)}`,
        href: '/games/orbit-rush/rounds',
        verifiable: true,
        commitment: null,
        provider: null,
      };
    }
    return {
      kind: 'commitment',
      label: 'Fairness',
      href: '/provably-fair',
      verifiable: false,
      commitment: listed && row.seed_hash ? shortHash(row.seed_hash) : null,
      provider: null,
    };
  }

  async list(raw: WinnersQuery): Promise<WinnersView> {
    const sort: WinSort = raw.sort ?? (raw.scope === 'all' ? 'newest' : 'win');
    const q = { ...raw, sort };
    const now = new Date();
    const key = `winners|${await this.prefs.fingerprint()}|${JSON.stringify(q)}`;
    const hit = this.cache.get(key) as WinnersView | undefined;
    if (hit) return hit;

    const from = winsFrom(q.period, now);
    const view = (rows: WinRowView[], total: number): WinnersView => ({
      serverTime: now.toISOString(),
      query: {
        scope: q.scope,
        game: q.game ?? null,
        period: q.period,
        minPrize: q.minPrize,
        sort,
      },
      from: from?.toISOString() ?? null,
      total,
      page: q.page,
      pageSize: q.pageSize,
      rows,
    });

    const union = this.unionSql(q);
    if (!union) return this.cache.set(key, view([], 0)) as WinnersView;

    const where = Prisma.sql`WHERE x.amount_n >= ${minPrizeValue(q.minPrize)}::numeric
      ${from ? Prisma.sql`AND x.at >= ${utcTs(from)}` : Prisma.empty}
      ${q.game && q.game !== POOL_GAME_SLUG ? Prisma.sql`AND x.slug = ${q.game}` : Prisma.empty}`;
    const [counted] = await this.prisma.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT count(*)::int AS n FROM (${union}) x ${where}`,
    );
    const total = counted?.n ?? 0;
    const rows = await this.prisma.$queryRaw<RawWin[]>(Prisma.sql`
      SELECT x.kind, x.row_id, x.slug, x.at, x.amount, x.stake, x.multiplier, x.ref_number, x.round_number,
             x.place, x.share_bps, x.pool_amount, x.user_id, x.snapshot_handle, x.is_demo, x.seed_hash,
             x.persona_demo
      FROM (${union}) x ${where}
      ORDER BY ${this.orderBy(sort)}
      LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`);

    const [players, rounds] = await Promise.all([
      this.prefs.playersOf(
        rows.map((r) => ({
          userId: r.user_id,
          snapshotHandle: r.snapshot_handle,
          isDemo: r.is_demo,
        })),
      ),
      this.roundProofs([
        ...new Set(rows.filter((r) => r.kind === 'pool').map((r) => r.round_number!)),
      ]),
    ]);

    const out: WinRowView[] = rows.map((r, i) => {
      const pool = r.kind === 'pool';
      return {
        id: pool ? `pool-${r.round_number}-${r.place}` : `${r.slug}-${r.ref_number}`,
        kind: r.kind,
        game: { slug: r.slug, name: gameName(r.slug) },
        player: players[i]!,
        amount: fixedDown(r.amount),
        unit: pool ? 'USDT' : 'DEMO',
        at: r.at.toISOString(),
        multiplier: !pool && r.multiplier !== null ? multiplierText(r.multiplier) : null,
        stake: !pool && r.stake !== null ? fixedDown(r.stake) : null,
        reference: pool
          ? `Round ${formatRoundNumber(r.round_number ?? 0)}`
          : refOf(r.slug, r.ref_number ?? 0),
        pool: pool
          ? {
              roundNumber: r.round_number!,
              place: r.place!,
              shareBps: r.share_bps,
              poolAmount: fixedDown(r.pool_amount ?? '0'),
            }
          : null,
        proof: this.proofOf(r, rounds, !players[i]!.hidden),
        isDemo: r.persona_demo,
      };
    });
    return this.cache.set(key, view(out, total)) as WinnersView;
  }

  // ── summary (banner + stats strip) ───────────────────────────────────────────────────────────

  async summary(): Promise<WinnersSummaryView> {
    const now = new Date();
    const key = `winners-summary|${await this.prefs.fingerprint()}`;
    const hit = this.cache.get(key) as WinnersSummaryView | undefined;
    if (hit) return hit;

    const settled = await this.prisma.round.findMany({
      where: { status: 'settled', settledAt: { not: null } },
      orderBy: { number: 'desc' },
      take: 3,
      include: { winners: { orderBy: { rank: 'asc' } } },
    });
    const latest = settled[0] ?? null;
    const latestProof = latest
      ? (await this.roundProofs([latest.number])).get(latest.number)
      : null;
    const podiumRows = latest ? latest.winners.filter((w) => w.rank <= 3) : [];
    const podiumPlayers = await this.prefs.playersOf(
      podiumRows.map((w) => ({
        userId: w.userId,
        snapshotHandle: w.handleSnapshot,
        isDemo: w.isDemo,
      })),
    );

    const next = await this.prisma.round.findFirst({
      where: { status: { in: ['open', 'scheduled'] } },
      orderBy: [{ status: 'asc' }, { closesAt: 'asc' }],
      select: { number: true, closesAt: true, status: true },
    });

    let lastRounds: WinnersSummaryView['lastRounds'] = null;
    if (settled.length > 0) {
      const numbers = settled.map((r) => r.number).sort((a, b) => a - b);
      const cancelled = await this.prisma.round.findMany({
        where: {
          status: 'cancelled',
          number: { gt: numbers[0]!, lt: numbers[numbers.length - 1]! },
        },
        orderBy: { number: 'asc' },
        select: { number: true },
      });
      lastRounds = {
        count: settled.length,
        totalPaid: fixedDown(sum(settled.flatMap((r) => r.winners.map((w) => w.amount.toFixed())))),
        numbers,
        cancelledNumbers: cancelled.map((c) => c.number),
      };
    }

    const since = new Date(now.getTime() - 7 * 86_400_000);
    const biggest = await this.prisma.winner.findFirst({
      where: { round: { status: 'settled', settledAt: { gte: since } }, amount: { gt: 0 } },
      orderBy: [{ amount: 'desc' }, { createdAt: 'desc' }],
      include: { round: { select: { number: true, settledAt: true } } },
    });
    const [biggestPlayer] = biggest
      ? await this.prefs.playersOf([
          {
            userId: biggest.userId,
            snapshotHandle: biggest.handleSnapshot,
            isDemo: biggest.isDemo,
          },
        ])
      : [];

    const [counts] = await this.prisma.$queryRaw<
      { settled: number; verifiable: number }[]
    >(Prisma.sql`
      SELECT count(*)::int AS settled,
             count(*) FILTER (WHERE r.entries_count > 0
               AND EXISTS (SELECT 1 FROM randomness_requests q
                           WHERE q.round_id = r.id AND q.status = 'fulfilled' AND q.random_word IS NOT NULL)
               AND (SELECT count(*) FROM entries e WHERE e.round_id = r.id) = r.entries_count)::int AS verifiable
      FROM rounds r WHERE r.status = 'settled'`);

    const view: WinnersSummaryView = {
      serverTime: now.toISOString(),
      latestRound: latest
        ? {
            number: latest.number,
            settledAt: latest.settledAt!.toISOString(),
            poolAmount: fixedDown(latest.poolAmount.toFixed()),
            winnersCount: latest.winners.length,
            paidTotal: fixedDown(sum(latest.winners.map((w) => w.amount.toFixed()))),
            podium: podiumRows.map((w, i) => ({
              place: w.rank,
              player: podiumPlayers[i]!,
              amount: fixedDown(w.amount.toFixed()),
            })),
            verifiable: !!latestProof?.verifiable,
            provider: latestProof?.provider ?? null,
            isDemo: latest.isDemo,
          }
        : null,
      nextRound: next
        ? { number: next.number, closesAt: next.closesAt.toISOString(), status: next.status }
        : null,
      lastRounds,
      biggestPrize7d:
        biggest && biggestPlayer
          ? {
              amount: fixedDown(biggest.amount.toFixed()),
              player: biggestPlayer,
              place: biggest.rank,
              roundNumber: biggest.round.number,
              at: biggest.round.settledAt!.toISOString(),
            }
          : null,
      split: latest ? splitOf(latest.prizeSplitBps) : null,
      verifiableRounds: { verifiable: counts?.verifiable ?? 0, settled: counts?.settled ?? 0 },
    };
    return this.cache.set(key, view) as WinnersSummaryView;
  }
}

/** 1st · 2nd · 3rd and the runner-ups grouped by equal share ([5000, 2000, 1000, 200 × 10]). */
export function splitOf(bps: readonly number[]): WinnersSummaryView['split'] {
  if (bps.length === 0) return null;
  const tiers: { label: string; bps: number; winners: number }[] = [];
  const names = ['1st', '2nd', '3rd'];
  bps.slice(0, 3).forEach((b, i) => tiers.push({ label: names[i]!, bps: b, winners: 1 }));
  for (const b of bps.slice(3)) {
    const last = tiers[tiers.length - 1];
    if (last && tiers.length > 3 && last.bps === b) last.winners += 1;
    else tiers.push({ label: 'Runner-up', bps: b, winners: 1 });
  }
  return { winners: bps.length, tiers };
}
