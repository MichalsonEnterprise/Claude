import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { GamesModule } from '../games/games.module';
import { VipEligibilityService } from './vip-eligibility.service';
import { VipPointsService } from './vip-points.service';
import { VipRewardsService } from './vip-rewards.service';
import { VIP_QUEUE, VipProcessor } from './vip.processor';
import { VipController } from './vip.controller';
import { VipService } from './vip.service';

/**
 * VIP Club (PUB-10, USR-V1…V4): status points from real settled DEMO bets, levels derived from the point ledger,
 * level-up / weekly / monthly rewards paid as DEMO credits through `CreditsService.grantCredits` (no cash value; never the
 * USDT ledger, wallet, pool or fee tables). Terms and rates come from `@gp/shared/vip` (DEMO placeholders).
 */
@Module({
  imports: [GamesModule, BullModule.registerQueue({ name: VIP_QUEUE })],
  controllers: [VipController],
  providers: [VipEligibilityService, VipPointsService, VipRewardsService, VipService, VipProcessor],
  exports: [VipPointsService],
})
export class VipModule {}
