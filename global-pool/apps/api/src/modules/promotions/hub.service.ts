import { Injectable } from '@nestjs/common';
import { money } from '@gp/shared/money';
import type {
  HubReadyItem,
  HubView,
  PromoClaimView,
  PromoPreferencesView,
} from '@gp/shared/promotions';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { GameClock } from '../games/engine/games-common';
import { DailyService } from './daily.service';
import { baseView, claimView, type ClaimRow } from './promotions-common';
import { RakebackService } from './rakeback.service';
import { TournamentService } from './tournament.service';
import { WelcomeService } from './welcome.service';

/** PROMO-01: what the player can claim right now and where every offer stands — composed from the other services. */
@Injectable()
export class HubService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly daily: DailyService,
    private readonly rakeback: RakebackService,
    private readonly tournament: TournamentService,
    private readonly welcome: WelcomeService,
  ) {}

  async summary(user: AuthUser, req?: GpRequest): Promise<HubView> {
    const now = this.clock.now();
    const [d, r, t, w, pref] = await Promise.all([
      this.daily.view(user, req),
      this.rakeback.view(user, req),
      this.tournament.me(user, undefined, req),
      this.welcome.view(user, req),
      this.tournament.preferences(user.id),
    ]);
    const tv = await this.tournament.view();
    const items: HubReadyItem[] = [];
    if (!d.daily.claimedToday) {
      items.push({
        kind: 'daily_reward',
        label: `Daily reward — day ${d.daily.day} of 7`,
        note: `Next reset 00:00 UTC · streak ${d.daily.streakLength} ${d.daily.streakLength === 1 ? 'day' : 'days'}`,
        amount: d.daily.amount,
      });
    }
    for (const m of d.missions.items.filter((x) => x.status === 'ready')) {
      items.push({
        kind: 'mission',
        label: `Mission — ${m.title}`,
        note: `Weekly · resets ${d.missions.resetsAt.slice(0, 10)} 00:00 UTC`,
        amount: m.reward,
      });
    }
    if (money(r.rakeback.claimable).gt(0)) {
      items.push({
        kind: 'rakeback',
        label: 'Rakeback',
        note: `${r.rakeback.sharePercent}% of the house edge · claim any time`,
        amount: r.rakeback.claimable,
      });
    }
    if (money(r.cashback.claimableTotal).gt(0)) {
      // EVERY claimable week counts (the terms say cashback never expires), the 4-week table and the older weeks alike
      const weeks = r.cashback.claimableCount;
      items.push({
        kind: 'cashback',
        label: 'Weekly cashback',
        note:
          weeks === 1
            ? `${r.cashback.percent}% of one week’s net loss · never expires`
            : `${r.cashback.percent}% of the net loss of ${weeks} weeks · never expires`,
        amount: r.cashback.claimableTotal,
        count: weeks,
      });
    }
    if (t.heldPrizes.count > 0) {
      items.push({
        kind: 'tournament_prize',
        label: 'Tournament prize',
        note: 'held while a break, self-exclusion, restriction or region rule applied',
        amount: t.heldPrizes.amount,
      });
    }
    const total = items.reduce((a, i) => a.plus(money(i.amount)), money(0));
    return {
      ...baseView(now, d.playBalance, d.eligibility),
      ready: { total: total.toFixed(2), items },
      daily: {
        day: d.daily.day,
        amount: d.daily.amount,
        claimedToday: d.daily.claimedToday,
        streakLength: d.daily.streakLength,
        resetsAt: d.daily.resetsAt,
      },
      missions: {
        readyCount: d.missions.readyCount,
        items: d.missions.items.map((m) => ({
          key: m.key,
          title: m.title,
          status: m.status,
          value: m.progress.value,
          target: m.progress.target,
          percent: m.progress.percent,
          unit: m.unit,
          reward: m.reward,
        })),
      },
      rakeback: { claimable: r.rakeback.claimable },
      cashback: {
        claimable: r.cashback.claimableTotal,
        weeks: r.cashback.claimableCount,
        nextClaimableAt: r.cashback.thisWeek.claimableAt,
      },
      tournament: {
        title: tv.tournament.title,
        endsAt: tv.tournament.endsAt,
        prizePool: tv.tournament.prizePool,
        rank: t.rank,
        points: t.points,
        prizeNow: t.prizeNow,
      },
      welcome: {
        status: w.status,
        bonusBalance: w.bonusBalance,
        wageredPercent: w.wagering?.percent ?? null,
        wagered: w.wagering?.wagered ?? null,
        required: w.wagering?.required ?? null,
        expiresAt: w.grant?.expiresAt ?? null,
      },
      preferences: pref satisfies PromoPreferencesView,
    };
  }

  /** GET /promotions/claims — the player's own promotion payouts, newest first. */
  async claims(userId: string, limit: number): Promise<{ items: PromoClaimView[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.promoClaim.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      this.prisma.promoClaim.count({ where: { userId } }),
    ]);
    return { items: rows.map((r) => claimView(r as unknown as ClaimRow)), total };
  }
}
