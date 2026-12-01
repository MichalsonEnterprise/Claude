import { Injectable } from '@nestjs/common';
import { FAIR_GAMES } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import {
  CASHBACK,
  RAKEBACK,
  cashbackClaimableAt,
  cashbackOf,
  rakebackOf,
  utcDay,
  weekEndUtc,
  weekStartUtc,
  type CashbackWeekView,
  type PromoClaimResult,
  type RakebackView,
} from '@gp/shared/promotions';

import { AppError } from '../../common/errors';
import type { AuthUser, GpRequest, RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { CreditsService } from '../games/engine/credits.service';
import { GameClock } from '../games/engine/games-common';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { BetsQueryService } from './bets-query.service';
import { PromoEligibilityService } from './eligibility.service';
import { PromoPayoutService } from './payout.service';
import { amountOf, baseView, claimView, toJson } from './promotions-common';

type Db = PrismaService | Tx;

const WEEKS_SHOWN = 4;
const gameName = (slug: string) =>
  (FAIR_GAMES as Record<string, { name: string } | undefined>)[slug]?.name ?? slug;

/**
 * Rakeback and weekly cashback — DEMO credits, one published rate for everyone.
 *
 * - Rakeback: 5 % of the PUBLISHED house edge of each game on the player's own settled DEMO wagers since the last
 *   claim. Claim any time, no expiry. Claimable amount = Σ wagered × edge % × 5 %, rounded down.
 * - Cashback: 10 % of the net DEMO losses of a UTC week (Mon–Sun), claimable from Monday 10:00 UTC after the week.
 * No hidden or per-user rates; nothing here can be edited by an admin; self-excluded / cooling-off players cannot claim.
 */
@Injectable()
export class RakebackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly credits: CreditsService,
    private readonly bets: BetsQueryService,
    private readonly eligibility: PromoEligibilityService,
    private readonly payout: PromoPayoutService,
    private readonly idempotency: IdempotencyService,
    private readonly rg: ResponsibleGamingService,
  ) {}

  /** Start of the unclaimed rakeback window = the `through` of the last claim (null = since the first bet). */
  private async lastRakeback(db: Db, userId: string) {
    const row = await db.promoClaim.findFirst({
      where: { userId, kind: 'rakeback' },
      orderBy: { periodKey: 'desc' },
      select: { periodKey: true, amount: true, createdAt: true },
    });
    return row?.periodKey
      ? { through: new Date(row.periodKey), amount: amountOf(row.amount), at: row.createdAt }
      : null;
  }

  async computeRakeback(db: Db, userId: string, now: Date) {
    const last = await this.lastRakeback(db, userId);
    const from = last?.through ?? new Date(0);
    const settled = await this.bets.settledBySlug(db, userId, { from, to: now });
    const result = rakebackOf(settled.map((s) => ({ slug: s.slug, wagered: s.staked })));
    return { last, from, result };
  }

  private async weekRow(
    db: Db,
    userId: string,
    start: Date,
    now: Date,
    claims: Map<string, Date>,
  ): Promise<CashbackWeekView> {
    const end = weekEndUtc(start);
    const week = utcDay(start);
    const claimableAt = cashbackClaimableAt(start);
    const settled = await this.bets.settledBySlug(db, userId, { from: start, to: end });
    const staked = settled.reduce((a, s) => a.plus(money(s.staked)), money(0));
    const returned = settled.reduce((a, s) => a.plus(money(s.returned)), money(0));
    const { net, amount } = cashbackOf(staked.toFixed(), returned.toFixed());
    const claimedAt = claims.get(week) ?? null;
    const status: CashbackWeekView['status'] = claimedAt
      ? 'claimed'
      : now < end
        ? 'accruing'
        : money(amount).lte(0)
          ? 'no_loss'
          : now < claimableAt
            ? 'pending'
            : 'claimable';
    return {
      week,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      net,
      amount,
      claimableAt: claimableAt.toISOString(),
      status,
      claimedAt: claimedAt?.toISOString() ?? null,
    };
  }

  async view(user: AuthUser, req?: GpRequest): Promise<RakebackView> {
    const now = this.clock.now();
    const thisStart = weekStartUtc(now);
    const [balance, eligibility, raw, cashClaims, lastCash] = await Promise.all([
      this.credits.balance(user.id),
      this.eligibility.forUser(user, req),
      this.computeRakeback(this.prisma, user.id, now),
      this.prisma.promoClaim.findMany({
        where: { userId: user.id, kind: 'cashback' },
        select: { periodKey: true, createdAt: true },
      }),
      this.prisma.promoClaim.findFirst({
        where: { userId: user.id, kind: 'cashback' },
        orderBy: { periodKey: 'desc' },
        select: { amount: true, createdAt: true },
      }),
    ]);
    const claims = new Map(
      cashClaims.filter((c) => c.periodKey).map((c) => [c.periodKey!, c.createdAt]),
    );
    const weeks: CashbackWeekView[] = [];
    for (let i = 0; i < WEEKS_SHOWN; i++) {
      const start = new Date(thisStart.getTime() - i * 7 * 86_400_000);
      weeks.push(await this.weekRow(this.prisma, user.id, start, now, claims));
    }
    const claimableTotal = weeks
      .filter((w) => w.status === 'claimable')
      .reduce((a, w) => a.plus(money(w.amount)), money(0));
    const claimable = raw.result.amount;
    return {
      ...baseView(now, balance, eligibility),
      rakeback: {
        sharePercent: RAKEBACK.sharePercent,
        claimable,
        since: raw.last?.through.toISOString() ?? null,
        lines: raw.result.lines
          .filter((l) => money(l.wagered).gt(0))
          .map((l) => ({
            slug: l.slug,
            name: gameName(l.slug),
            wagered: l.wagered,
            edgePercent: l.edgePercent,
            edgeAmount: l.edgeAmount,
          })),
        totalWagered: raw.result.totalWagered,
        totalEdge: raw.result.totalEdge,
        lastClaim: raw.last ? { amount: raw.last.amount, at: raw.last.at.toISOString() } : null,
        canClaim: eligibility.canClaim && money(claimable).gt(0),
      },
      cashback: {
        percent: CASHBACK.percent,
        thisWeek: weeks[0]!,
        weeks,
        claimableTotal: claimableTotal.toFixed(2),
        lastPaid: lastCash
          ? { amount: amountOf(lastCash.amount), at: lastCash.createdAt.toISOString() }
          : null,
      },
    };
  }

  /** POST /promotions/rakeback/claim — everything accrued since the last claim, once per window. */
  async claimRakeback(
    user: AuthUser,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PromoClaimResult> {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'promotions.rakeback', ownerId: user.id, key: idempotencyKey, request: {} },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const { from, result } = await this.computeRakeback(tx, user.id, now);
        if (money(result.amount).lte(0)) {
          throw new AppError('CONFLICT', 'There is no rakeback to claim yet', {
            reason: 'NOTHING_TO_CLAIM',
          });
        }
        const paid = await this.payout.pay(tx, {
          userId: user.id,
          kind: 'rakeback',
          claimKey: `rakeback:${user.id}:${now.toISOString()}`,
          amount: result.amount,
          periodKey: now.toISOString(),
          details: {
            from: from.toISOString(),
            through: now.toISOString(),
            sharePercent: result.sharePercent,
            totalWagered: result.totalWagered,
            totalEdge: result.totalEdge,
            lines: result.lines,
          },
          idempotencyKey: `rakeback:${idempotencyKey}`,
          now,
          request: meta,
        });
        return toJson({ claim: claimView(paid.claim), playBalance: paid.balance });
      },
    );
    return { ...(value as unknown as PromoClaimResult), replayed };
  }

  /** POST /promotions/cashback/claim — a finished week (Monday `week`), from Monday 10:00 UTC after it. */
  async claimCashback(
    user: AuthUser,
    week: string,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PromoClaimResult> {
    const start = new Date(`${week}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || utcDay(weekStartUtc(start)) !== week) {
      throw new AppError('BAD_REQUEST', 'The week must be a Monday (UTC), YYYY-MM-DD');
    }
    const { value, replayed } = await this.idempotency.run(
      { scope: 'promotions.cashback', ownerId: user.id, key: idempotencyKey, request: { week } },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const row = await this.weekRow(tx, user.id, start, now, new Map());
        const existing = await tx.promoClaim.findFirst({
          where: { userId: user.id, kind: 'cashback', periodKey: week },
          select: { id: true },
        });
        if (existing) {
          throw new AppError('CONFLICT', 'This week’s cashback is already claimed', {
            reason: 'ALREADY_CLAIMED',
          });
        }
        if (now < new Date(row.claimableAt)) {
          throw new AppError('CONFLICT', 'This week’s cashback is not claimable yet', {
            reason: 'NOT_CLAIMABLE_YET',
            claimableAt: row.claimableAt,
          });
        }
        if (money(row.amount).lte(0)) {
          throw new AppError('CONFLICT', 'No net loss that week — nothing to return', {
            reason: 'NOTHING_TO_CLAIM',
          });
        }
        const paid = await this.payout.pay(tx, {
          userId: user.id,
          kind: 'cashback',
          claimKey: `cashback:${user.id}:${week}`,
          amount: row.amount,
          periodKey: week,
          details: { net: row.net, percent: CASHBACK.percent, week },
          idempotencyKey: `cashback:${idempotencyKey}`,
          now,
          request: meta,
        });
        return toJson({ claim: claimView(paid.claim), playBalance: paid.balance });
      },
    );
    return { ...(value as unknown as PromoClaimResult), replayed };
  }
}
