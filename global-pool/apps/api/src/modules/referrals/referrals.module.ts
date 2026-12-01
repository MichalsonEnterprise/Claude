import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';

import { AdminModule } from '../admin/admin.module';
import { ReferralAccrualService } from './referral-accrual.service';
import { ReferralAttributionService } from './referral-attribution.service';
import { ReferralClicksService } from './referral-clicks.service';
import { ReferralCodesService } from './referral-codes.service';
import { ReferralEligibilityService } from './referral-eligibility.service';
import { ReferralFraudService } from './referral-fraud.service';
import { ReferralInvitedService } from './referral-invited.service';
import { ReferralLedgerService } from './referral-ledger.service';
import { ReferralOverviewService } from './referral-overview.service';
import { ReferralPayoutsService } from './referral-payouts.service';
import { REFERRALS_QUEUE, ReferralsProcessor } from './referrals.processor';
import { ReferralsAdminController } from './referrals-admin.controller';
import { ReferralsController } from './referrals.controller';

/**
 * Referrals / affiliate programme (PUB-11, USR-R1…R5). Global so `AuthService` can attribute a code in the onboarding
 * transaction. DEMO credits only: commission is a published percentage of the invited players' platform-fee rows (read-only),
 * a payout is a request, and execution is disabled in this build. Terms live in `@gp/shared/referrals`.
 */
@Global()
@Module({
  imports: [AdminModule, BullModule.registerQueue({ name: REFERRALS_QUEUE })],
  controllers: [ReferralsController, ReferralsAdminController],
  providers: [
    ReferralCodesService,
    ReferralClicksService,
    ReferralAttributionService,
    ReferralAccrualService,
    ReferralLedgerService,
    ReferralEligibilityService,
    ReferralOverviewService,
    ReferralInvitedService,
    ReferralPayoutsService,
    ReferralFraudService,
    ReferralsProcessor,
  ],
  exports: [ReferralAttributionService, ReferralCodesService, ReferralAccrualService],
})
export class ReferralsModule {}
