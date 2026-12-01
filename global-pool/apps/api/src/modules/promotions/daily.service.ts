import { Injectable } from '@nestjs/common';
import {
  DAILY_REWARD,
  MISSIONS,
  dailyState,
  missionByKey,
  missionProgress,
  nextUtcMidnight,
  utcDay,
  weekEndUtc,
  weekStartUtc,
  type DailyView,
  type MissionView,
  type PromoClaimResult,
} from '@gp/shared/promotions';
import { money } from '@gp/shared/money';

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
import { baseView, claimView, toJson, type ClaimRow } from './promotions-common';

type Db = PrismaService | Tx;

/** Daily reward (one claim per UTC day, 7-day streak) and the weekly missions — all paid in DEMO credits. */
@Injectable()
export class DailyService {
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

  /** The last daily claim of a player: its UTC day and the streak day it paid. */
  async lastDaily(db: Db, userId: string) {
    const row = await db.promoClaim.findFirst({
      where: { userId, kind: 'daily_reward' },
      orderBy: { periodKey: 'desc' },
      select: { periodKey: true, details: true },
    });
    if (!row?.periodKey) return null;
    const d = (row.details ?? {}) as { streakDay?: number };
    return { day: row.periodKey, streakDay: typeof d.streakDay === 'number' ? d.streakDay : 1 };
  }

  /** Mission progress of the current week, derived from the real settled bets (never stored). */
  async missionItems(db: Db, userId: string, now: Date): Promise<MissionView[]> {
    const start = weekStartUtc(now);
    const end = weekEndUtc(start);
    const weekKey = utcDay(start);
    const settled = await this.bets.settledBySlug(db, userId, { from: start, to: end });
    const claimed = await db.promoClaim.findMany({
      where: { userId, kind: 'mission', periodKey: weekKey },
      select: { claimKey: true },
    });
    const claimedKeys = new Set(claimed.map((c) => c.claimKey));
    return MISSIONS.map((m) => {
      const row = settled.find((s) => s.slug === m.gameSlug);
      const progress = missionProgress(m, row?.rounds ?? 0, row?.staked ?? '0');
      const done = claimedKeys.has(missionClaimKey(userId, m.key, weekKey));
      return {
        key: m.key,
        title: m.title,
        gameSlug: m.gameSlug,
        gameName: m.gameName,
        metric: m.metric,
        unit: m.unit,
        reward: m.reward,
        href: m.href,
        progress: {
          value: progress.value,
          target: progress.target,
          percent: progress.percent,
          complete: progress.complete,
        },
        status: done ? 'claimed' : progress.complete ? 'ready' : 'in_progress',
        endsAt: end.toISOString(),
      } satisfies MissionView;
    });
  }

  async view(user: AuthUser, req?: GpRequest): Promise<DailyView> {
    const now = this.clock.now();
    const [last, balance, eligibility, items, recent] = await Promise.all([
      this.lastDaily(this.prisma, user.id),
      this.credits.balance(user.id),
      this.eligibility.forUser(user, req),
      this.missionItems(this.prisma, user.id, now),
      this.prisma.promoClaim.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);
    const state = dailyState(last, now);
    const calendar = DAILY_REWARD.streak.map((amount, i) => {
      const day = i + 1;
      const status: 'claimed' | 'today' | 'locked' =
        day < state.day || (day === state.day && state.claimedToday)
          ? 'claimed'
          : day === state.day
            ? 'today'
            : 'locked';
      return { day, amount, status };
    });
    const start = weekStartUtc(now);
    return {
      ...baseView(now, balance, eligibility),
      daily: {
        day: state.day,
        amount: state.amount,
        claimedToday: state.claimedToday,
        claimable: !state.claimedToday && eligibility.canClaim,
        streakLength: state.streakLength,
        calendar,
        cycleTotal: DAILY_REWARD.cycleTotal,
        resetsAt: nextUtcMidnight(now).toISOString(),
        resetTimeUtc: DAILY_REWARD.resetTimeUtc,
      },
      missions: {
        weekStart: utcDay(start),
        resetsAt: weekEndUtc(start).toISOString(),
        readyCount: items.filter((m) => m.status === 'ready').length,
        items,
      },
      recent: recent.map((r) => claimView(r as unknown as ClaimRow)),
    };
  }

  /** POST /promotions/daily/claim — once per UTC day; idempotent; refused during a break / self-exclusion. */
  async claimDaily(
    user: AuthUser,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PromoClaimResult> {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'promotions.daily', ownerId: user.id, key: idempotencyKey, request: {} },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const state = dailyState(await this.lastDaily(tx, user.id), now);
        if (state.claimedToday) {
          throw new AppError('CONFLICT', 'Today’s reward is already claimed', {
            reason: 'ALREADY_CLAIMED',
            nextClaimAt: nextUtcMidnight(now).toISOString(),
          });
        }
        const paid = await this.payout.pay(tx, {
          userId: user.id,
          kind: 'daily_reward',
          claimKey: `daily:${user.id}:${state.today}`,
          amount: state.amount,
          periodKey: state.today,
          details: { streakDay: state.day, streakLength: state.streakLength + 1 },
          idempotencyKey: `daily:${idempotencyKey}`,
          now,
          request: meta,
        });
        return toJson({ claim: claimView(paid.claim), playBalance: paid.balance });
      },
    );
    return { ...(value as unknown as PromoClaimResult), replayed };
  }

  /** POST /promotions/missions/claim — a completed mission of the current week, once. */
  async claimMission(
    user: AuthUser,
    missionKey: string,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PromoClaimResult> {
    const def = missionByKey(missionKey);
    if (!def) throw new AppError('NOT_FOUND', 'Unknown mission', { missionKey });
    const { value, replayed } = await this.idempotency.run(
      {
        scope: 'promotions.mission',
        ownerId: user.id,
        key: idempotencyKey,
        request: { missionKey },
      },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const weekKey = utcDay(weekStartUtc(now));
        const items = await this.missionItems(tx, user.id, now);
        const item = items.find((m) => m.key === def.key)!;
        if (item.status === 'claimed') {
          throw new AppError('CONFLICT', 'This mission reward is already claimed', {
            reason: 'ALREADY_CLAIMED',
          });
        }
        if (item.status !== 'ready') {
          throw new AppError(
            'CONFLICT',
            'Finish the mission first — progress counts settled rounds',
            {
              reason: 'NOT_COMPLETE',
              progress: item.progress,
            },
          );
        }
        const paid = await this.payout.pay(tx, {
          userId: user.id,
          kind: 'mission',
          claimKey: missionClaimKey(user.id, def.key, weekKey),
          amount: money(def.reward).toFixed(),
          periodKey: weekKey,
          details: { missionKey: def.key, title: def.title, progress: item.progress },
          idempotencyKey: `mission:${idempotencyKey}`,
          now,
          request: meta,
        });
        return toJson({ claim: claimView(paid.claim), playBalance: paid.balance });
      },
    );
    return { ...(value as unknown as PromoClaimResult), replayed };
  }
}

export const missionClaimKey = (userId: string, missionKey: string, weekKey: string) =>
  `mission:${userId}:${missionKey}:${weekKey}`;
