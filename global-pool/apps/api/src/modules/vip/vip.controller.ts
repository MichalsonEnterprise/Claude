import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  vipClaimSchema,
  vipPointsQuerySchema,
  vipRewardIdSchema,
  vipRewardsQuerySchema,
} from '@gp/shared/vip';
import { z } from 'zod';

import {
  CurrentUser,
  ReqMeta,
  type AuthUser,
  type GpRequest,
  type RequestMeta,
} from '../../common/request';
import { createZodDto } from '../../common/zod';
import { GAMING_POLICY, PlayerAuth } from '../auth/guards';
import { VipRewardsService } from './vip-rewards.service';
import { VipService } from './vip.service';

class ClaimDto extends createZodDto(vipClaimSchema) {}
class PointsQueryDto extends createZodDto(vipPointsQuerySchema) {}
class RewardsQueryDto extends createZodDto(vipRewardsQuerySchema) {}
class RewardParamDto extends createZodDto(z.object({ id: vipRewardIdSchema })) {}

/**
 * VIP Club (PUB-10, USR-V1…V4) — DEMO credits only, no cash value: never the USDT ledger, wallet, pool or fee tables.
 * The programme table is public. A member's level is DERIVED from the append-only status-point ledger (settled DEMO bets);
 * rewards are DEMO credit grants claimed with an idempotency key under GAMING_POLICY (permitted region, not on a break /
 * self-excluded, no gaming hold). Published terms live in `@gp/shared/vip`. There is no route — admin or otherwise — that
 * edits points, a level, a reward, a claim or a balance, and VIP status never changes odds, outcomes or security checks.
 */
@ApiTags('vip (DEMO credits)')
@Controller('vip')
export class VipController {
  constructor(
    private readonly vip: VipService,
    private readonly rewards: VipRewardsService,
  ) {}

  @Get('programme')
  @ApiOperation({
    summary:
      'PUB-10 (public): the published tier table — levels, thresholds, level-up rewards, weekly / monthly rates. Identical for everyone',
  })
  programme() {
    return this.vip.programme();
  }

  @Get('me')
  @PlayerAuth()
  @ApiOperation({ summary: 'USR-V1: your tier, level, status points, progress, roll-off and rewards waiting' })
  me(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.vip.summary(user, req);
  }

  @Get('points')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'USR-V2: status points (rolling 365 days), this week / month, weekly bars, roll-off schedule and the points history',
  })
  points(@CurrentUser() user: AuthUser, @Query() q: PointsQueryDto, @Req() req: GpRequest) {
    return this.vip.pointsView(user, q, req);
  }

  @Get('rewards')
  @PlayerAuth()
  @ApiOperation({
    summary: 'USR-V3: rewards ready to claim, what is coming up and the claimed history (claim states)',
  })
  rewardsView(@CurrentUser() user: AuthUser, @Query() q: RewardsQueryDto, @Req() req: GpRequest) {
    return this.vip.rewardsView(user, q.limit, req);
  }

  @Post('rewards/claim-all')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({ summary: 'Claim every reward that is claimable now (idempotent; not during a break)' })
  claimAll(@CurrentUser() user: AuthUser, @ReqMeta() meta: RequestMeta, @Body() body: ClaimDto) {
    return this.rewards.claimAll(user, body.idempotencyKey, meta);
  }

  @Post('rewards/:id/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({ summary: 'Claim one reward — once (idempotent; not during a break)' })
  claim(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Param() params: RewardParamDto,
    @Body() body: ClaimDto,
  ) {
    return this.rewards.claim(user, params.id, body.idempotencyKey, meta);
  }
}
