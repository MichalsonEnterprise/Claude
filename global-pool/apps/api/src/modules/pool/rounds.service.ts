import { Injectable } from '@nestjs/common';
import type { Prisma, RandomnessRequest, Round, RoundStatus, Winner } from '@prisma/client';
import { ENTRY_PRICE, PLATFORM_FEE_PER_ENTRY } from '@gp/shared/fees';
import { ROUND_STATUS_LABEL } from '@gp/shared/enums';
import { formatRoundNumber, truncateAddress } from '@gp/shared/format';
import { money } from '@gp/shared/money';
import { ROUND_THRESHOLDS, oddsDisclosure, prizeBreakdown } from '@gp/shared/pool';
import { paginate, type PaginationQuery } from '@gp/shared/schemas';

import { notFound } from '../../common/errors';
import { usdt } from '../../common/money';
import { PrismaService, type Db } from '../../infra/prisma/prisma.service';
import { PreferencesService } from '../community/preferences.service';
import { HIDDEN_POOL, poolIdentity, type PoolIdentity } from '../community/public-identity';
import { LedgerService } from '../ledger/ledger.service';
import { DEFAULT_PRIZE_SPLIT_BPS, WINNERS_DOMAIN, selectWinners } from '../randomness/selection';
import { PoolEventsService } from './pool-events.service';

type WinnerRow = Winner & { user: { handle: string | null } | null; entry: { code: string } | null };
type RoundWith = Round & {
  winners?: WinnerRow[];
  randomnessRequests?: RandomnessRequest[];
};

/**
 * Who asks: the signed-in player (their own rows carry `mine`) or `null` for nobody. There is deliberately NO `undefined`:
 * an omitted viewer is a compile error on every public method, never a silent fall-back to another view (verify3 privacy#4).
 */
export type RoundViewer = { id: string } | null;

/** How one winner row is named on a public surface (see community/public-identity.ts). */
type WinnerNames = Map<string, PoolIdentity & { mine: boolean }>;

export const entryCode = (roundNumber: number, seq: number) =>
  `E-${roundNumber}-${String(seq).padStart(5, '0')}`;

@Injectable()
export class RoundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly events: PoolEventsService,
    private readonly prefs: PreferencesService,
  ) {}

  /** Open a round with immutable rules (+ its POOL ledger account). Admins cannot change rules or outcomes later. */
  async open(input: {
    opensAt: Date;
    closesAt: Date;
    number?: number;
    minParticipants?: number;
    minPool?: string;
    isDemo?: boolean;
  }) {
    const round = await this.prisma.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7262201)`;
      const last = await tx.round.findFirst({
        orderBy: { number: 'desc' },
        select: { number: true },
      });
      const number = input.number ?? (last?.number ?? 0) + 1;
      const now = new Date();
      const created = await tx.round.create({
        data: {
          number,
          status: input.opensAt <= now ? 'open' : 'scheduled',
          opensAt: input.opensAt,
          closesAt: input.closesAt,
          openedAt: input.opensAt <= now ? now : null,
          entryPrice: ENTRY_PRICE,
          platformFeePerEntry: PLATFORM_FEE_PER_ENTRY,
          minParticipants: input.minParticipants ?? ROUND_THRESHOLDS.minParticipants,
          minPool: input.minPool ?? ROUND_THRESHOLDS.minPool,
          prizeSplitBps: [...DEFAULT_PRIZE_SPLIT_BPS],
          onchainRoundId: BigInt(number),
          isDemo: input.isDemo ?? false,
        },
      });
      await this.ledger.ensureAccounts(tx, [{ type: 'pool', roundId: created.id }]);
      return created;
    });
    this.events.emit({
      type: 'round.status',
      roundId: round.id,
      roundNumber: round.number,
      status: round.status,
      at: new Date().toISOString(),
    });
    return round;
  }

  /** The round players should see: open → next scheduled → most recent. */
  async current(db: Db = this.prisma): Promise<RoundWith | null> {
    const include = this.include();
    return (
      (await db.round.findFirst({
        where: { status: 'open' },
        orderBy: { closesAt: 'asc' },
        include,
      })) ??
      (await db.round.findFirst({
        where: { status: 'scheduled' },
        orderBy: { opensAt: 'asc' },
        include,
      })) ??
      (await db.round.findFirst({ orderBy: { number: 'desc' }, include }))
    );
  }

  async byNumber(number: number): Promise<RoundWith> {
    const round = await this.prisma.round.findUnique({
      where: { number },
      include: this.include(),
    });
    if (!round) throw notFound(`Round ${formatRoundNumber(number)}`);
    return round;
  }

  async byId(id: string): Promise<RoundWith> {
    const round = await this.prisma.round.findUnique({ where: { id }, include: this.include() });
    if (!round) throw notFound('Round');
    return round;
  }

  private historyPage(
    query: PaginationQuery,
    filters: { statuses?: RoundStatus[]; number?: number },
  ) {
    const past: RoundStatus[] = ['settled', 'cancelled', 'closed', 'drawing'];
    const statuses = filters.statuses?.length
      ? past.filter((s) => filters.statuses!.includes(s))
      : past;
    const where: Prisma.RoundWhereInput = {
      status: { in: statuses },
      ...(filters.number !== undefined ? { number: filters.number } : {}),
    };
    return Promise.all([
      this.prisma.round.findMany({
        where,
        orderBy: { number: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: this.include(),
      }),
      this.prisma.round.count({ where }),
    ]);
  }

  /**
   * PUBLIC past rounds (closed, drawing, settled, cancelled). Optional filters (additive): `statuses`, exact round `number`.
   * The viewer is REQUIRED (`null` = anonymous): winners are named only when they opted in, the viewer's own rows carry `mine`.
   */
  async publicHistory(
    query: PaginationQuery,
    filters: { statuses?: RoundStatus[]; number?: number },
    viewer: RoundViewer,
  ) {
    const [rows, total] = await this.historyPage(query, filters);
    const names = await this.winnerNames(
      rows.flatMap((r) => r.winners ?? []),
      viewer,
    );
    return paginate(
      rows.map((r) => this.renderRound(r, this.publicWinners(r, names))),
      total,
      query,
    );
  }

  /** STAFF past rounds (admin consoles only): winners carry the account handle. Never reachable from a public route. */
  async staffHistory(
    query: PaginationQuery,
    filters: { statuses?: RoundStatus[]; number?: number } = {},
  ) {
    const [rows, total] = await this.historyPage(query, filters);
    return paginate(
      rows.map((r) => this.renderRound(r, this.staffWinners(r))),
      total,
      query,
    );
  }

  /** @deprecated The admin consoles (another owner) still call this name: use `staffHistory`, then delete this alias. */
  history(query: PaginationQuery, filters: { statuses?: RoundStatus[]; number?: number } = {}) {
    return this.staffHistory(query, filters);
  }

  /** The PUBLIC round view: winners are named only when they opted in; the viewer's own rows carry `mine`. */
  async publicView(round: RoundWith, viewer: RoundViewer) {
    const names = await this.winnerNames(round.winners ?? [], viewer);
    return this.renderRound(round, this.publicWinners(round, names));
  }

  async myEntries(userId: string, roundId: string) {
    const round = await this.byId(roundId);
    const entries = await this.prisma.entry.findMany({
      where: { roundId, userId },
      orderBy: { seq: 'asc' },
      select: { code: true, seq: true, status: true, createdAt: true },
    });
    const purchases = await this.prisma.transaction.findMany({
      where: { userId, roundId, type: 'entry_purchase' },
      orderBy: { createdAt: 'asc' },
    });
    return {
      roundId,
      roundNumber: round.number,
      entries: entries.length,
      entryIds: entries.map((e) => e.code),
      firstEntryId: entries[0]?.code ?? null,
      lastEntryId: entries.at(-1)?.code ?? null,
      entryAmount: usdt(money(round.entryPrice.toFixed()).times(entries.length)),
      platformFee: usdt(
        purchases.reduce((a, p) => a.plus(money(p.platformFee.toFixed())), money(0)),
      ),
      purchases: purchases.map((p) => ({
        reference: p.reference,
        total: usdt(p.netAmount),
        at: p.createdAt.toISOString(),
      })),
      odds:
        round.entriesCount > 0
          ? // 6 dp, rounded down: clients round down again for display, never from an already rounded value
            oddsDisclosure(entries.length, round.entriesCount, Math.min(13, round.entriesCount), 6)
          : null,
    };
  }

  /** STAFF view of the latest entry purchases (admin consoles): the account handle. Public routes use `publicFeed`. */
  async feed(roundId: string, limit = 10) {
    const rows = await this.prisma.transaction.findMany({
      where: { roundId, type: 'entry_purchase' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: { select: { handle: true } } },
    });
    return rows.map((r) => {
      const entries = Number((r.metadata as { entries?: number } | null)?.entries ?? 0);
      return {
        id: r.id,
        handle: r.user.handle,
        entries,
        amount: usdt(r.amount),
        at: r.createdAt.toISOString(),
        isDemo: r.isDemo,
      };
    });
  }

  /**
   * PUBLIC latest entry purchases of a round. The buyer is named only when they opted in to the public boards (otherwise
   * `handle: null, hidden: true`); the amounts, entry counts and times stay visible. `mine` marks the viewer's own rows.
   */
  async publicFeed(roundId: string, limit: number, viewer: RoundViewer) {
    const rows = await this.prisma.transaction.findMany({
      where: { roundId, type: 'entry_purchase' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, userId: true, metadata: true, amount: true, createdAt: true, isDemo: true },
    });
    const players = await this.prefs.playersOf(rows.map((r) => ({ userId: r.userId })));
    return rows.map((r, i) => ({
      id: r.id,
      ...poolIdentity(players[i]),
      mine: !!viewer && r.userId === viewer.id,
      entries: Number((r.metadata as { entries?: number } | null)?.entries ?? 0),
      amount: usdt(r.amount),
      at: r.createdAt.toISOString(),
      isDemo: r.isDemo,
    }));
  }

  /**
   * PUBLIC recent winners (any player's prize of a settled round). Named only when the player opted in; `id` is the
   * public row key `pool-<round>-<place>` (never the internal row id).
   */
  async recentWinners(limit: number, viewer: RoundViewer) {
    const rows = await this.prisma.winner.findMany({
      orderBy: [{ createdAt: 'desc' }, { rank: 'asc' }],
      take: limit,
      include: { round: { select: { number: true, settledAt: true } } },
    });
    const names = await this.winnerNames(rows, viewer);
    return rows.map((w) => ({
      id: `pool-${w.round.number}-${w.rank}`,
      ...this.nameOf(names, w.id),
      roundNumber: w.round.number,
      tier: w.tier,
      rank: w.rank,
      amount: usdt(w.amount),
      settledAt: w.round.settledAt?.toISOString() ?? null,
      isDemo: w.isDemo,
    }));
  }

  /**
   * Public verification bundle: anyone can recompute the winners from the VRF word + entry list. The proof uses entry
   * codes and sequence numbers, never a name: winners are named only when they opted in to the public boards.
   */
  async verification(number: number, viewer: RoundViewer) {
    const round = await this.byNumber(number);
    const names = await this.winnerNames(round.winners ?? [], viewer);
    const request = round.randomnessRequests?.find((r) => r.status === 'fulfilled') ?? null;
    const base = {
      round: {
        id: round.id,
        number: round.number,
        status: round.status,
        totalEntries: round.entriesCount,
        pool: usdt(round.poolAmount),
      },
      algorithm: {
        name: 'GLOBAL_POOL_WINNERS_V1',
        domain: WINNERS_DOMAIN,
        description:
          'candidate_k = keccak256(abi.encode(domain, roundId, randomWord, k)); reject candidate < 2^256 mod N; index = candidate mod N; skip duplicates. Rank i = i-th distinct index. Prizes: floor(pool*bps/10000) for ranks ≥ 2, remainder to 1st.',
        roundIdUsed: (round.onchainRoundId ?? BigInt(round.number)).toString(),
        prizeSplitBps: round.prizeSplitBps,
        entryOrder: 'entries ordered by seq ascending (index = seq − 1)',
      },
      randomness: request
        ? {
            provider: request.provider,
            requestId: request.requestId,
            randomWord: request.randomWord,
            requestedAt: request.requestedAt.toISOString(),
            fulfilledAt: request.fulfilledAt?.toISOString() ?? null,
            fulfillTxHash: request.fulfillTxHash,
          }
        : null,
    };
    if (!request?.randomWord || round.status !== 'settled' || round.entriesCount === 0) {
      return { ...base, winners: this.publicWinners(round, names), recomputed: null };
    }
    const entries = await this.prisma.entry.findMany({
      where: { roundId: round.id },
      orderBy: { seq: 'asc' },
      select: { id: true, seq: true, userId: true },
    });
    let matches: boolean | null = null;
    if (entries.length === round.entriesCount) {
      const recomputed = selectWinners({
        roundId: round.onchainRoundId ?? BigInt(round.number),
        randomWord: request.randomWord as `0x${string}`,
        entries: entries.map((e) => ({ seq: e.seq, entryId: e.id, userId: e.userId })),
        pool: round.poolAmount.toFixed(),
        prizeSplitBps: round.prizeSplitBps,
      });
      const stored = [...(round.winners ?? [])].sort((a, b) => a.rank - b.rank);
      matches =
        stored.length === recomputed.length &&
        recomputed.every(
          (r, i) =>
            stored[i]?.entrySeq === r.entrySeq &&
            money(stored[i].amount.toFixed()).eq(money(r.amount)),
        );
    }
    return {
      ...base,
      winners: this.publicWinners(round, names),
      recomputed: { matchesStoredWinners: matches },
    };
  }

  /**
   * The STAFF view of a round (admin consoles, internal callers): winners carry the account handle. It has its own name on
   * purpose and takes NO resolution argument — a public route must use `publicView` / `publicHistory` / `poolSummary`, so a
   * missing or `undefined` name resolution can never print a handle (verify3 privacy#4).
   */
  staffView(round: RoundWith) {
    return this.renderRound(round, this.staffWinners(round));
  }

  /** @deprecated The admin consoles (another owner) still call this name: use `staffView`, then delete this alias. */
  view(round: RoundWith) {
    return this.staffView(round);
  }

  /**
   * The winner-free numbers of a round (what the live `/pool` socket snapshot carries): no winner, no name — so a realtime
   * channel never touches the staff view.
   */
  poolSummary(round: RoundWith) {
    const v = this.renderRound(round, []);
    return {
      id: v.id,
      number: v.number,
      status: v.status,
      closesAt: v.closesAt,
      entries: v.entries,
      participants: v.participants,
      poolBalance: v.poolBalance,
      platformFees: v.platformFees,
      isDemo: v.isDemo,
    };
  }

  private renderRound<W>(round: RoundWith, winners: W[]) {
    const pool = usdt(round.poolAmount);
    const req = round.randomnessRequests?.at(-1) ?? null;
    const met =
      round.thresholdsMet ??
      (round.participantsCount >= round.minParticipants &&
      money(pool).gte(money(round.minPool.toFixed()))
        ? true
        : round.status === 'open'
          ? false
          : null);
    return {
      id: round.id,
      number: round.number,
      numberLabel: formatRoundNumber(round.number),
      status: round.status,
      statusLabel: ROUND_STATUS_LABEL[round.status],
      opensAt: round.opensAt.toISOString(),
      openedAt: (round.openedAt ?? round.opensAt).toISOString(),
      closesAt: round.closesAt.toISOString(),
      closedAt: round.closedAt?.toISOString() ?? null,
      entryPrice: usdt(round.entryPrice),
      platformFeePerEntry: usdt(round.platformFeePerEntry),
      participants: round.participantsCount,
      entries: round.entriesCount,
      poolBalance: pool,
      platformFees: usdt(round.platformFees),
      thresholds: { minParticipants: round.minParticipants, minPool: usdt(round.minPool), met },
      prizeDistribution: prizeBreakdown(pool).tiers,
      draw: req
        ? {
            provider: req.provider,
            network: req.network,
            requestId: req.requestId,
            requestIdDisplay:
              req.requestId.length > 14 ? truncateAddress(req.requestId) : req.requestId,
            requestedAt: req.requestedAt.toISOString(),
            fulfilledAt: req.fulfilledAt?.toISOString() ?? null,
            confirmations: req.confirmations,
            status: req.status,
            settledAt: round.settledAt?.toISOString() ?? null,
          }
        : null,
      winners,
      cancellation:
        round.status === 'cancelled'
          ? {
              reason: (round.cancelReason ?? 'threshold_not_met') as
                'threshold_not_met' | 'vrf_timeout',
              refundsTo: 'owed' as const,
            }
          : null,
      settledAt: round.settledAt?.toISOString() ?? null,
      isDemo: round.isDemo,
    };
  }

  /** Winners as the PUBLIC surfaces show them: resolved names only (opt-in, style, active account) — never the raw handle. */
  private publicWinners(round: RoundWith, names: WinnerNames) {
    return [...(round.winners ?? [])]
      .sort((a, b) => a.rank - b.rank)
      .map((w) => ({
        place: w.rank,
        tier: w.tier,
        ...this.nameOf(names, w.id),
        entryId: w.entry?.code ?? null,
        entrySeq: w.entrySeq,
        amount: usdt(w.amount),
      }));
  }

  /** Winners with the ACCOUNT handle (staff views). Reachable only through `staffView` / `staffHistory`. */
  private staffWinners(round: RoundWith) {
    return [...(round.winners ?? [])]
      .sort((a, b) => a.rank - b.rank)
      .map((w) => ({
        place: w.rank,
        tier: w.tier,
        handle: w.user?.handle ?? w.handleSnapshot,
        entryId: w.entry?.code ?? null,
        entrySeq: w.entrySeq,
        amount: usdt(w.amount),
      }));
  }

  /**
   * THE name of every winner row on a public surface: `PreferencesService.playersOf` (opt-in, style, active account; a
   * DEMO history snapshot resolves to its DEMO persona only). One query for all rows; the viewer's own rows are `mine`.
   */
  private async winnerNames(
    winners: readonly Pick<Winner, 'id' | 'userId' | 'handleSnapshot' | 'isDemo'>[],
    viewer: RoundViewer,
  ): Promise<WinnerNames> {
    const players = await this.prefs.playersOf(
      winners.map((w) => ({
        userId: w.userId,
        snapshotHandle: w.handleSnapshot,
        isDemo: w.isDemo,
      })),
    );
    return new Map(
      winners.map((w, i) => [
        w.id,
        { ...poolIdentity(players[i]), mine: !!viewer && !!w.userId && w.userId === viewer.id },
      ]),
    );
  }

  /** A winner's resolved name; a row that was not resolved is hidden (never the raw handle). */
  private nameOf(names: WinnerNames, winnerId: string) {
    return names.get(winnerId) ?? { ...HIDDEN_POOL, mine: false };
  }

  private include() {
    return {
      winners: {
        include: { user: { select: { handle: true } }, entry: { select: { code: true } } },
      },
      randomnessRequests: { orderBy: { createdAt: 'asc' as const } },
    };
  }
}
