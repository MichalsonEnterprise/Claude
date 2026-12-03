import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CommunityModule } from '../community/community.module';
import { GamesModule } from '../games/games.module';
import { BetsQueryService } from './bets-query.service';
import { DailyService } from './daily.service';
import { PromoEligibilityService } from './eligibility.service';
import { HubService } from './hub.service';
import { PromoPayoutService } from './payout.service';
import { PROMOTIONS_QUEUE, PromotionsProcessor } from './promotions.processor';
import { PromotionsController } from './promotions.controller';
import { RakebackService } from './rakeback.service';
import { TournamentService } from './tournament.service';
import { WelcomeService } from './welcome.service';

/**
 * Promotions (PROMO-01…05): daily rewards + missions, rakeback + cashback, weekly tournament, welcome-offer bonus
 * balance. Everything is paid in DEMO credits through `CreditsService.grantCredits` (no cash value; never the USDT
 * ledger, wallet, pool or fee tables). Terms and rates come from `@gp/shared/promotions` (DEMO placeholders).
 */
@Module({
  // CommunityModule (no imports of its own, so no cycle) exports the ONE opt-in that decides who a public board may name
  imports: [GamesModule, CommunityModule, BullModule.registerQueue({ name: PROMOTIONS_QUEUE })],
  controllers: [PromotionsController],
  providers: [
    BetsQueryService,
    PromoEligibilityService,
    PromoPayoutService,
    DailyService,
    RakebackService,
    TournamentService,
    WelcomeService,
    HubService,
    PromotionsProcessor,
  ],
  exports: [WelcomeService, TournamentService],
})
export class PromotionsModule {}
