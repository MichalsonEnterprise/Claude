import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import {
  VIP_CREDITS_LABEL,
  VIP_LEVELS,
  VIP_PLACEHOLDER_NOTE,
  VIP_POINTS,
  VIP_REWARDS,
  VIP_SAME_FOR_EVERYONE,
  VIP_TABLE_GAME_SLUGS,
  VIP_TERMS_VERSION,
  VIP_TIERS,
  levelByNumber,
  levelForPoints,
  monthPeriod,
  rollOff,
  tierDef,
  tierRewardRange,
  vipGroupOfGame,
  vipMonthStart,
  vipProgress,
  vipWeekStart,
  weekPeriod,
  weeklyRewardAmount,
  type VipHistoryFilter,
  type VipHistoryItem,
  type VipLevelStatus,
  type VipPointsQuery,
  type VipPointsView,
  type VipProgrammeView,
  type VipRewardView,
  type VipRewardsView,
  type VipSummaryView,
  type VipUpcomingView,
} from '@gp/shared/vip';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { CreditsService } from '../games/engine/credits.service';
import { GameClock } from '../games/engine/games-common';
import { amountOf, baseView, gameName, rewardView } from './vip-common';
import { VipEligibilityService } from './vip-eligibility.service';
import { VipPointsService } from './vip-points.service';

interface HistoryRow {
  id: string;
  kind: 'bet' | 'level_up';
  at: Date;
  slug: string | null;
  wagered: string | null;
  points: number;
  note: string | null;
  source_kind: string;
  balance: number;
  level: number | null;
  reward: string | null;
  reward_source: string | null;
}

const WEEKS_SHOWN = 8;
const WEEK_MS = 7 * 86_400_000;

/** The read side of the VIP Club: the public programme and the member's level, points and rewards. */
@Injectable()
export class VipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly credits: CreditsService,
    private readonly eligibility: VipEligibilityService,
    private readonly points: VipPointsService,
  ) {}

  // ── public programme ────────────────────────────────────────────────────────────────────────────────────────

  /** GET /vip/programme — the published tier table: public, identical for everyone, no hidden or invite-only tier. */
  programme(): VipProgrammeView {
    return {
      currency: 'DEMO',
      label: VIP_CREDITS_LABEL,
      cashValue: false,
      isDemo: true,
      termsVersion: VIP_TERMS_VERSION,
      note: VIP_PLACEHOLDER_NOTE,
      points: {
        perCredit: VIP_POINTS.perCredit,
        windowDays: VIP_POINTS.windowDays,
        creditedWithinSeconds: VIP_POINTS.creditedWithinSeconds,
      },
      rewards: {
        weeklyCalcHourUtc: VIP_REWARDS.weeklyCalcHourUtc,
        monthlyCalcHourUtc: VIP_REWARDS.monthlyCalcHourUtc,
        decimals: VIP_REWARDS.decimals,
        claimWindowDays: VIP_REWARDS.claimWindowDays,
        wagering: VIP_REWARDS.wagering,
      },
      tiers: VIP_TIERS.map((t) => ({
        tier: t.tier,
        name: t.name,
        levels: [t.levels[0], t.levels[1]],
        minPoints: t.minPoints,
        weeklyPer1000: t.weeklyPer1000,
        monthlyPer1000: t.monthlyPer1000,
        rewardRange: tierRewardRange(t.tier),
      })),
      levels: [...VIP_LEVELS],
      sameForEveryone: [...VIP_SAME_FOR_EVERYONE],
    };
  }

  // ── level and progress (USR-V1) ─────────────────────────────────────────────────────────────────────────────

  private async rewardRows(userId: string) {
    return this.prisma.vipReward.findMany({
      where: { userId },
      include: { claim: true },
      // newest first; rewards created by one event (a bet that crosses several levels) list the higher level first
      orderBy: [{ availableAt: 'desc' }, { level: { sort: 'desc', nulls: 'last' } }, { periodKey: 'desc' }],
    });
  }

  async summary(user: AuthUser, req?: GpRequest): Promise<VipSummaryView> {
    const sync = await this.points.sync(user.id);
    const now = this.clock.now();
    const [eligibility, balance, status, weekPoints, monthPoints, levelUps, rewards, entries] =
      await Promise.all([
        this.eligibility.forUser(user, req),
        this.credits.balance(user.id),
        this.points.statusPoints(this.prisma, user.id, now),
        this.points.pointsSince(this.prisma, user.id, vipWeekStart(now), now),
        this.points.pointsSince(this.prisma, user.id, vipMonthStart(now), now),
        this.prisma.vipLevelUp.findMany({ where: { userId: user.id }, orderBy: { level: 'asc' } }),
        this.rewardRows(user.id),
        this.points.windowEntries(this.prisma, user.id, now),
      ]);
    const progress = vipProgress(status);
    const views = rewards.map((r) => rewardView(r, now));
    const claimable = views.filter((r) => r.state === 'available');
    const levelRewards = new Map(views.filter((r) => r.kind === 'level_up').map((r) => [r.level, r]));
    const levels: VipLevelStatus[] = levelUps.map((l) => {
      const r = levelRewards.get(l.level);
      return {
        level: l.level,
        reachedAt: l.reachedAt.toISOString(),
        pointsAtReach: l.pointsAtReach,
        reward: r ? { id: r.id, amount: r.amount, state: r.state, claimedAt: r.claimedAt } : null,
      };
    });
    const week = weekPeriod(now);
    const def = tierDef(progress.tier);
    return {
      ...baseView(now, balance, eligibility),
      progress,
      weekPoints,
      monthPoints,
      levels,
      weeklyReward: claimable.find((r) => r.kind === 'weekly') ?? null,
      weeklyEstimate: {
        weekStart: week.key,
        endsAt: week.end.toISOString(),
        calculatedAt: week.calculatedAt.toISOString(),
        points: weekPoints,
        tier: progress.tier,
        per1000: def.weeklyPer1000,
        amount: weeklyRewardAmount(weekPoints, progress.tier),
      },
      rewards: {
        claimableCount: claimable.length,
        claimableTotal: amountOf(
          claimable.reduce((s, r) => s.plus(money(r.amount)), money('0')).toFixed(),
        ),
      },
      rollOff: rollOff(entries, now, def.minPoints),
      accruing: sync.accruing,
    };
  }

  // ── points and history (USR-V2) ─────────────────────────────────────────────────────────────────────────────

  private historyFilter(filter: VipHistoryFilter): Prisma.Sql {
    const tables = Prisma.join([...VIP_TABLE_GAME_SLUGS]);
    switch (filter) {
      case 'originals':
        return Prisma.sql`kind = 'bet' AND slug NOT IN (${tables})`;
      case 'table':
        return Prisma.sql`kind = 'bet' AND slug IN (${tables})`;
      case 'vip':
        return Prisma.sql`kind = 'level_up'`;
      case 'all':
        return Prisma.sql`TRUE`;
    }
  }

  private historyCte(userId: string): Prisma.Sql {
    return Prisma.sql`
      WITH bets AS (
        SELECT e.id::text AS id, e.earned_at AS at, e.game_slug AS slug, e.wagered::text AS wagered, e.points AS points,
               e.note AS note, e.source_kind AS source_kind,
               (SUM(e.points) OVER (ORDER BY e.earned_at RANGE BETWEEN INTERVAL '365 days' PRECEDING AND CURRENT ROW))::int AS balance
        FROM vip_point_entries e WHERE e.user_id = ${userId}::uuid
      ), merged AS (
        SELECT id, 'bet'::text AS kind, at, slug, wagered, points, note, source_kind, balance,
               NULL::int AS level, NULL::text AS reward, NULL::text AS reward_source
        FROM bets
        UNION ALL
        SELECT l.id::text, 'level_up'::text, l.reached_at, NULL::text, NULL::text, 0, NULL::text, 'play'::text,
               l.points_at_reach, l.level, r.amount::text, r.source
        FROM vip_level_ups l
        LEFT JOIN vip_rewards r ON r.user_id = l.user_id AND r.kind = 'level_up' AND r.period_key = 'level:' || l.level
        WHERE l.user_id = ${userId}::uuid
      )`;
  }

  private historyItem(r: HistoryRow): VipHistoryItem {
    if (r.kind === 'level_up') {
      const def = r.level === null ? null : levelByNumber(r.level);
      return {
        id: r.id,
        kind: 'level_up',
        at: r.at.toISOString(),
        title: def ? `Level up — ${def.label} (Level ${def.level})` : 'Level up',
        detail: r.reward ? `reward ${amountOf(r.reward)} DEMO credits` : 'no reward at this level',
        group: 'vip',
        gameSlug: null,
        points: 0,
        balance: r.balance,
        excluded: false,
        source: r.reward_source === 'demo_seed' ? 'demo_seed' : 'play',
      };
    }
    const slug = r.slug ?? '';
    const excluded = r.note === 'excluded';
    return {
      id: r.id,
      kind: 'bet',
      at: r.at.toISOString(),
      title: gameName(slug),
      detail: excluded
        ? `${amountOf(r.wagered ?? '0')} DEMO credits staked — settled during a break, earns no points`
        : `${amountOf(r.wagered ?? '0')} DEMO credits staked`,
      group: vipGroupOfGame(slug),
      gameSlug: slug,
      points: r.points,
      balance: r.balance,
      excluded,
      source: r.source_kind === 'demo_seed' ? 'demo_seed' : 'play',
    };
  }

  async pointsView(user: AuthUser, q: VipPointsQuery, req?: GpRequest): Promise<VipPointsView> {
    const sync = await this.points.sync(user.id);
    const now = this.clock.now();
    const weekStart = vipWeekStart(now);
    const monthStart = vipMonthStart(now);
    const firstWeek = new Date(weekStart.getTime() - (WEEKS_SHOWN - 1) * WEEK_MS);
    const where = this.historyFilter(q.filter);
    const cte = this.historyCte(user.id);
    const [eligibility, balance, status, weekPoints, monthPoints, entries, weeks, rows, count] =
      await Promise.all([
        this.eligibility.forUser(user, req),
        this.credits.balance(user.id),
        this.points.statusPoints(this.prisma, user.id, now),
        this.points.pointsSince(this.prisma, user.id, weekStart, now),
        this.points.pointsSince(this.prisma, user.id, monthStart, now),
        this.points.windowEntries(this.prisma, user.id, now),
        this.prisma.$queryRaw<{ wk: string; pts: number }[]>(Prisma.sql`
          SELECT to_char(date_trunc('week', e.earned_at), 'YYYY-MM-DD') AS wk, COALESCE(sum(e.points), 0)::int AS pts
          FROM vip_point_entries e
          WHERE e.user_id = ${user.id}::uuid AND e.earned_at >= ${utcTs(firstWeek)}
          GROUP BY 1`),
        this.prisma.$queryRaw<HistoryRow[]>(Prisma.sql`
          ${cte}
          SELECT * FROM merged WHERE ${where}
          ORDER BY at DESC, id DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
        this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
          ${cte}
          SELECT count(*)::int AS n FROM merged WHERE ${where}`),
      ]);
    const progress = vipProgress(status);
    const byWeek = new Map(weeks.map((w) => [w.wk, w.pts]));
    const weekly = Array.from({ length: WEEKS_SHOWN }, (_, i) => {
      const start = new Date(firstWeek.getTime() + i * WEEK_MS);
      const key = start.toISOString().slice(0, 10);
      return { weekStart: key, points: byWeek.get(key) ?? 0, current: i === WEEKS_SHOWN - 1 };
    });
    return {
      ...baseView(now, balance, eligibility),
      statusPoints: status,
      tier: progress.tier,
      levelLabel: progress.levelLabel,
      level: progress.level,
      weekStart: weekStart.toISOString().slice(0, 10),
      weekPoints,
      monthStart: monthStart.toISOString().slice(0, 10),
      monthPoints,
      nextTier: progress.nextTier,
      tierPercent: progress.tierPercent,
      weekly,
      rollOff: rollOff(entries, now, tierDef(progress.tier).minPoints),
      history: {
        items: rows.map((r) => this.historyItem(r)),
        page: q.page,
        pageSize: q.pageSize,
        total: count[0]?.n ?? 0,
      },
      filter: q.filter,
      accruing: sync.accruing,
    };
  }

  // ── rewards (USR-V3) ────────────────────────────────────────────────────────────────────────────────────────

  async rewardsView(
    user: AuthUser,
    limit: number,
    req?: GpRequest,
  ): Promise<VipRewardsView> {
    await this.points.sync(user.id);
    const now = this.clock.now();
    const [eligibility, balance, status, rows] = await Promise.all([
      this.eligibility.forUser(user, req),
      this.credits.balance(user.id),
      this.points.statusPoints(this.prisma, user.id, now),
      this.rewardRows(user.id),
    ]);
    const progress = vipProgress(status);
    const views: VipRewardView[] = rows.map((r) => rewardView(r, now));
    const claimable = views.filter((r) => r.state === 'available');
    const settled = views
      .filter((r) => r.state === 'claimed' || r.state === 'expired')
      .sort((a, b) => (b.claimedAt ?? b.expiresAt ?? '').localeCompare(a.claimedAt ?? a.expiresAt ?? ''));
    const upcoming: VipUpcomingView[] = [];
    if (progress.nextLevel) {
      const n = progress.nextLevel;
      upcoming.push({
        key: `level:${n.level}`,
        kind: 'level_up',
        title: `Level-up · ${n.label}`,
        detail: `${n.reward ? `${amountOf(n.reward)} DEMO credits · ` : ''}${n.pointsToGo.toLocaleString('en-US')} pts to go`,
        amount: n.reward ? amountOf(n.reward) : null,
        state: 'locked',
        at: null,
        progress: { percent: progress.levelPercent, pointsToGo: n.pointsToGo },
      });
    }
    if (progress.nextTier) {
      const first = levelForPoints(progress.nextTier.minPoints);
      if (first.level !== progress.nextLevel?.level) {
        upcoming.push({
          key: `level:${first.level}`,
          kind: 'level_up',
          title: `Level-up · ${first.label}`,
          detail: `${first.reward ? `${amountOf(first.reward)} DEMO credits · ` : ''}${progress.nextTier.pointsToGo.toLocaleString('en-US')} pts to go`,
          amount: first.reward ? amountOf(first.reward) : null,
          state: 'locked',
          at: null,
          progress: { percent: progress.tierPercent, pointsToGo: progress.nextTier.pointsToGo },
        });
      }
    }
    const def = tierDef(progress.tier);
    const week = weekPeriod(now);
    if (def.weeklyPer1000) {
      upcoming.push({
        key: `weekly:${week.key}`,
        kind: 'weekly',
        title: `Next ${def.name} weekly reward`,
        detail: 'Calculated from this week’s play at your tier’s published rate',
        amount: null,
        state: 'locked',
        at: week.calculatedAt.toISOString(),
        progress: null,
      });
    } else {
      const silver = tierDef('silver');
      upcoming.push({
        key: 'weekly:unlock',
        kind: 'weekly',
        title: 'Weekly reward from Silver',
        detail: `Unlocks at ${silver.minPoints.toLocaleString('en-US')} status points`,
        amount: null,
        state: 'locked',
        at: null,
        progress: {
          percent: Math.floor((progress.statusPoints * 100) / silver.minPoints),
          pointsToGo: Math.max(0, silver.minPoints - progress.statusPoints),
        },
      });
    }
    if (def.monthlyPer1000) {
      const month = monthPeriod(now);
      upcoming.push({
        key: `monthly:${month.key}`,
        kind: 'monthly',
        title: `Next ${def.name} monthly reward`,
        detail: 'Calculated from this month’s play at your tier’s published rate',
        amount: null,
        state: 'locked',
        at: month.calculatedAt.toISOString(),
        progress: null,
      });
    }
    return {
      ...baseView(now, balance, eligibility),
      claimable,
      claimableTotal: amountOf(
        claimable.reduce((s, r) => s.plus(money(r.amount)), money('0')).toFixed(),
      ),
      upcoming,
      history: { items: settled.slice(0, limit), total: settled.length },
      tier: progress.tier,
      levelLabel: progress.levelLabel,
    };
  }

}
