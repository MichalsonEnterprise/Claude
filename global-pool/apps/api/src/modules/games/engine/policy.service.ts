import { Injectable } from '@nestjs/common';
import { money, toUSDTString, type MoneyInput } from '@gp/shared/money';

import { AppError } from '../../../common/errors';
import { periodStart } from '../../../common/time';
import type { Tx } from '../../../infra/prisma/prisma.service';
import { ResponsibleGamingService } from '../../compliance/responsible-gaming.service';
import { isSessionLive, nextPeriodStart, nextRealityCheckAt } from '../../compliance/rg-session';
import { DEMO } from './games-common';

/**
 * Server-side play policy for NEW bets (on top of the route guard GAMING_POLICY: onboarding, permitted region,
 * not self-excluded, no `gaming_blocked` / `account_suspended` restriction):
 * - self-exclusion / cooling-off (403 SELF_EXCLUDED) — re-checked inside the bet transaction;
 * - time rules: daily play time, session length, quiet hours (422 RG_LIMIT_EXCEEDED);
 * - a reality check that is due with "pause game" on blocks the next bet until it is answered (409) — reminders
 *   therefore only ever appear BETWEEN bets;
 * - the player's loss limit also applies to DEMO play, counted separately in DEMO credits (never mixed with USDT).
 *
 * LOCK ORDER of a DEMO-credit bet (money#0, the invariant of the games engine; proven by test/games-loss-limit.e2e-spec.ts and
 * test/grant-lock-order.e2e-spec.ts): the player's RG advisory lock (`rg.lockUser`, RG_USER_LOCK_CLASS — the same lock
 * deposits and pool entries take) is the FIRST lock of every game transaction (`lockPlayer`), then the shared Orbit Rush round
 * row / the seed pair / the Twenty-One bet row, then the `demo_credit_accounts` row (`CreditsService.lock`), then the audit-chain
 * lock. Promotions payouts take `promotions:<user>` advisory lock → promo / vip rows → account row → audit and never an RG lock
 * or a seed pair, so the two orders cannot form a cycle. The loss-limit read below (committed DEMO stake − payout entries)
 * would otherwise be unserialised across DIFFERENT games: only same-game bets share the seed-pair row lock, so five parallel
 * bets on five games each passed the check before any of them committed and exceeded the limit.
 */
@Injectable()
export class GamesPolicyService {
  constructor(private readonly rg: ResponsibleGamingService) {}

  /**
   * Serialises every DEMO bet / added stake of this player behind the RG advisory lock (transaction-scoped, re-entrant for
   * the same transaction). Callers take it FIRST — before the seed-pair / round / bet row locks — so the lock order is the
   * same on every path; `assertCanPlay` and `assertCanAddStake` call it again themselves, so a caller that forgot it still
   * reads the loss usage under the lock.
   */
  async lockPlayer(tx: Tx, userId: string): Promise<void> {
    await this.rg.lockUser(userId, tx);
  }

  async assertCanPlay(tx: Tx, userId: string, stake: MoneyInput, now: Date): Promise<void> {
    await this.lockPlayer(tx, userId);
    await this.rg.assertNotSelfExcluded(userId, tx);
    const limits = await tx.rgLimit.findMany({ where: { userId } });
    await this.rg.assertTimeRules(userId, limits, tx, now);
    await this.assertRealityCheckAnswered(tx, userId, now);
    await this.assertWelcomeBonusMaxBet(tx, userId, stake, now);
    await this.assertLossLimits(tx, userId, stake, now, limits);
  }

  /**
   * The loss limit alone, for a stake added to a round that is already open (a Twenty-One double or split): the
   * player's own loss limit must hold for every credit that leaves the balance, not only for the opening bet. The
   * welcome-bonus maximum is NOT applied here (it caps the opening bet, as the published terms say); time rules are not
   * applied either, so a hand that was legitimately opened can always be finished with hit / stand.
   */
  async assertCanAddStake(tx: Tx, userId: string, stake: MoneyInput, now: Date): Promise<void> {
    await this.lockPlayer(tx, userId);
    const limits = await tx.rgLimit.findMany({ where: { userId } });
    await this.assertLossLimits(tx, userId, stake, now, limits);
  }

  private async assertLossLimits(
    tx: Tx,
    userId: string,
    stake: MoneyInput,
    now: Date,
    limits: { type: string; period: Parameters<typeof periodStart>[0]; amount: { toFixed(): string } | null }[],
  ): Promise<void> {
    for (const l of limits) {
      if (l.type !== 'loss' || l.amount === null) continue;
      const since = periodStart(l.period, now);
      const used = await this.demoLossSince(tx, userId, since);
      if (money(used).plus(money(stake)).gt(money(l.amount.toFixed()))) {
        throw new AppError(
          'RG_LIMIT_EXCEEDED',
          `This bet could take you past your ${l.period === 'day' ? 'daily' : `${l.period}ly`} loss limit`,
          {
            type: 'loss',
            period: l.period,
            limit: toUSDTString(l.amount.toFixed()),
            used,
            currency: DEMO.currency,
            resetsAt: nextPeriodStart(l.period, now).toISOString(),
          },
        );
      }
    }
  }

  /**
   * Promotions: while a welcome-offer bonus is active its published maximum bet applies. A larger bet is refused
   * BEFORE it is placed (never voided afterwards) and the message says how to lift the cap (forfeit the bonus).
   */
  private async assertWelcomeBonusMaxBet(tx: Tx, userId: string, stake: MoneyInput, now: Date) {
    const bonus = await tx.promoBonusGrant.findFirst({
      where: { userId, status: 'active', expiresAt: { gt: now } },
      select: { maxBet: true },
    });
    if (!bonus) return;
    const max = bonus.maxBet.toFixed();
    if (money(stake).gt(money(max))) {
      throw new AppError(
        'BAD_REQUEST',
        `While your welcome bonus is active the maximum bet is ${toUSDTString(max)} DEMO credits. Lower the bet, or forfeit the bonus in Promotions to bet more.`,
        {
          reason: 'BONUS_MAX_BET',
          maxBet: toUSDTString(max),
          stake: toUSDTString(stake),
          currency: DEMO.currency,
        },
      );
    }
  }

  private async assertRealityCheckAnswered(tx: Tx, userId: string, now: Date) {
    const s = await tx.rgSettings.findUnique({ where: { userId } });
    if (!s || !s.realityCheckPause) return;
    const counters = {
      sessionStartedAt: s.sessionStartedAt,
      lastActivityAt: s.lastActivityAt,
      lastRealityCheckAt: s.lastRealityCheckAt,
      playedDay: s.playedDay,
      playedTodaySeconds: s.playedTodaySeconds,
      sessionsToday: s.sessionsToday,
    };
    if (!isSessionLive(counters, now)) return;
    const due = nextRealityCheckAt(counters, s.realityCheckMinutes, now);
    if (due && now >= due) {
      throw new AppError('CONFLICT', 'Reality check — answer the reminder to keep playing', {
        reason: 'REALITY_CHECK_DUE',
        dueAt: due.toISOString(),
      });
    }
  }

  /** DEMO credits lost since `since` (stakes − returns, never below 0). */
  async demoLossSince(tx: Tx, userId: string, since: Date): Promise<string> {
    const [st, po] = await Promise.all([
      tx.demoCreditEntry.aggregate({
        where: { userId, kind: 'stake', createdAt: { gte: since } },
        _sum: { amount: true },
      }),
      tx.demoCreditEntry.aggregate({
        where: { userId, kind: 'payout', createdAt: { gte: since } },
        _sum: { amount: true },
      }),
    ]);
    const lost = money(st._sum.amount?.toFixed() ?? '0')
      .negated()
      .minus(money(po._sum.amount?.toFixed() ?? '0'));
    return toUSDTString(lost.lt(0) ? '0' : lost.toFixed(6));
  }
}
