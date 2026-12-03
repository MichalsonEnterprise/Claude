import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AdminModule } from '../admin/admin.module';
import { AffiliateFraudService } from './affiliate-fraud.service';
import { AffiliatePayoutsService } from './affiliate-payouts.service';
import { AffiliatesAdminController } from './affiliates.controller';
import { AffiliatesAdminService } from './affiliates-admin.service';
import { AffiliatesReadService } from './affiliates-read.service';
import { GrowthExportsService } from './growth-exports.service';
import { MarketingAudienceService } from './marketing-audience.service';
import {
  MARKETING_QUEUE,
  MarketingDispatchService,
  MarketingProcessor,
} from './marketing-dispatch.service';
import { MarketingInsightsService } from './marketing-insights.service';
import { MarketingPublicService } from './marketing-public.service';
import { MarketingAdminController, MarketingPublicController } from './marketing.controller';
import { MarketingService } from './marketing.service';

/**
 * Admin growth: Affiliates (ADM-A1…A5) and Marketing (ADM-M1…M6). Builds on the referral models (read-only except the review
 * fields the referral guards allow) and reuses the admin four-eyes / audit / MFA services. Everything is DEMO credits.
 * No admin tool here edits a balance, a ledger row, an accrual amount, wagering progress, a ranking or a prize, or pays out.
 */
@Module({
  imports: [AdminModule, BullModule.registerQueue({ name: MARKETING_QUEUE })],
  controllers: [AffiliatesAdminController, MarketingAdminController, MarketingPublicController],
  providers: [
    AffiliatesReadService,
    AffiliatesAdminService,
    AffiliatePayoutsService,
    AffiliateFraudService,
    GrowthExportsService,
    MarketingService,
    MarketingAudienceService,
    MarketingDispatchService,
    MarketingProcessor,
    MarketingInsightsService,
    MarketingPublicService,
  ],
  exports: [MarketingDispatchService],
})
export class AdminGrowthModule {}
