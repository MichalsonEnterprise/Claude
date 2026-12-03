import { Injectable } from '@nestjs/common';
import { money } from '@gp/shared/money';
import { rewardState, type VipClaimResult, type VipClaimedItem } from '@gp/shared/vip';

import { AppError } from '../../common/errors';
import type { AuthUser, RequestMeta } from '../../common/request';
import type { Tx } from '../../infra/prisma/prisma.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { CreditsService } from '../games/engine/credits.service';
import { GameClock } from '../games/engine/games-common';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { amountOf, rewardView, toJson, vipLockKey, type RewardRow } from './vip-common';

type Reward = RewardRow & { userId: string };

/**
 * Claiming VIP rewards — the ONLY way a VIP reward pays: one insert-only `vip_reward_claims` row (unique per reward, so a
 * double claim is impossible even outside HTTP) and one DEMO credit grant (`CreditsService.grantCredits`, unique grant
 * key `vip:<rewardId>`, audited) in the same DB transaction. DEMO credits have no cash value; nothing here touches the
 * USDT ledger, wallet, pool or fee tables. Every claim is idempotent, serialised per player and refused during a break /
 * self-exclusion (route policy GAMING_POLICY + a re-check inside the transaction).
 */
@Injectable()
export class VipRewardsService {
  constructor(
    private readonly clock: GameClock,
    private readonly credits: CreditsService,
    private readonly idempotency: IdempotencyService,
    private readonly rg: ResponsibleGamingService,
  ) {}

  private async pay(
    tx: Tx,
    userId: string,
    reward: Reward,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<{ item: VipClaimedItem; balance: string }> {
    const view = rewardView(reward, this.clock.now());
    const grantKey = `vip:${reward.id}`;
    await tx.vipRewardClaim.create({
      data: {
        rewardId: reward.id,
        userId,
        amount: amountOf(reward.amount),
        grantKey,
        idempotencyKey,
      },
    });
    const grant = await this.credits.grantCredits(
      tx,
      userId,
      amountOf(reward.amount),
      `vip_${reward.kind}`,
      grantKey,
      {
        request: meta,
        details: {
          vipRewardId: reward.id,
          kind: reward.kind,
          tier: reward.tier,
          periodKey: reward.periodKey,
        },
      },
    );
    return {
      item: { id: reward.id, kind: view.kind, title: view.title, amount: view.amount },
      balance: grant.balance,
    };
  }

  private refusal(reward: Reward, now: Date): AppError | null {
    const state = rewardState(
      {
        availableAt: reward.availableAt,
        expiresAt: reward.expiresAt,
        claimed: reward.claim !== null,
      },
      now,
    );
    if (state === 'claimed') {
      return new AppError('CONFLICT', 'This reward is already claimed', {
        reason: 'ALREADY_CLAIMED',
      });
    }
    if (state === 'locked') {
      return new AppError('CONFLICT', 'This reward is not claimable yet', {
        reason: 'NOT_CLAIMABLE_YET',
        availableAt: reward.availableAt.toISOString(),
      });
    }
    if (state === 'expired') {
      return new AppError('CONFLICT', 'This reward has expired', {
        reason: 'EXPIRED',
        expiredAt: reward.expiresAt?.toISOString() ?? null,
      });
    }
    return null;
  }

  /** POST /vip/rewards/:id/claim */
  async claim(
    user: AuthUser,
    rewardId: string,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<VipClaimResult> {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'vip.claim', ownerId: user.id, key: idempotencyKey, request: { rewardId } },
      async (tx) => {
        const now = this.clock.now();
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${vipLockKey(user.id)}))`;
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const reward = await tx.vipReward.findFirst({
          where: { id: rewardId, userId: user.id },
          include: { claim: true },
        });
        if (!reward) throw new AppError('NOT_FOUND', 'VIP reward not found');
        const refused = this.refusal(reward, now);
        if (refused) throw refused;
        const paid = await this.pay(tx, user.id, reward, idempotencyKey, meta);
        const result: Omit<VipClaimResult, 'replayed'> = {
          claimed: [paid.item],
          total: paid.item.amount,
          playBalance: paid.balance,
        };
        return toJson(result);
      },
    );
    return { ...(value as unknown as Omit<VipClaimResult, 'replayed'>), replayed };
  }

  /** POST /vip/rewards/claim-all — every reward that is claimable now, in one transaction. */
  async claimAll(
    user: AuthUser,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<VipClaimResult> {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'vip.claim_all', ownerId: user.id, key: idempotencyKey, request: {} },
      async (tx) => {
        const now = this.clock.now();
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${vipLockKey(user.id)}))`;
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const rows = await tx.vipReward.findMany({
          where: { userId: user.id, claim: null, availableAt: { lte: now } },
          include: { claim: true },
          orderBy: [{ availableAt: 'asc' }, { id: 'asc' }],
        });
        const claimable = rows.filter((r) => this.refusal(r, now) === null);
        if (claimable.length === 0) {
          throw new AppError('CONFLICT', 'There is nothing to claim right now', {
            reason: 'NOTHING_TO_CLAIM',
          });
        }
        const items: VipClaimedItem[] = [];
        let balance = '';
        let total = money('0');
        for (const r of claimable) {
          const paid = await this.pay(tx, user.id, r, `${idempotencyKey}:${r.id}`, meta);
          items.push(paid.item);
          balance = paid.balance;
          total = total.plus(money(paid.item.amount));
        }
        const result: Omit<VipClaimResult, 'replayed'> = {
          claimed: items,
          total: amountOf(total.toFixed()),
          playBalance: balance,
        };
        return toJson(result);
      },
    );
    return { ...(value as unknown as Omit<VipClaimResult, 'replayed'>), replayed };
  }
}
