import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  invitedQuerySchema,
  pageQuerySchema,
  payoutCancelSchema,
  payoutRequestSchema,
  referralClickSchema,
  referralCodeSchema,
  statsQuerySchema,
} from '@gp/shared/referrals';
import { z } from 'zod';

import {
  CurrentUser,
  ReqMeta,
  type AuthUser,
  type GpRequest,
  type RequestMeta,
} from '../../common/request';
import { createZodDto } from '../../common/zod';
import { PlayerAuth, type PlayerPolicyOptions } from '../auth/guards';
import { GeoService } from '../compliance/geo.service';
import { STEP_UP_HEADER } from '../security/step-up.service';
import { ReferralClicksService } from './referral-clicks.service';
import { ReferralCodesService } from './referral-codes.service';
import { ReferralInvitedService } from './referral-invited.service';
import { ReferralOverviewService } from './referral-overview.service';
import { ReferralPayoutsService } from './referral-payouts.service';

class ClickDto extends createZodDto(referralClickSchema) {}
class CodeParamDto extends createZodDto(z.object({ code: referralCodeSchema })) {}
class StatsQueryDto extends createZodDto(statsQuerySchema) {}
class InvitedQueryDto extends createZodDto(invitedQuerySchema) {}
class PageQueryDto extends createZodDto(pageQuerySchema) {}
class PayoutRequestDto extends createZodDto(payoutRequestSchema) {}
class PayoutCancelDto extends createZodDto(payoutCancelSchema) {}

/** A payout request is a funds-related action: permitted region, not on a break / self-excluded, no suspension or hold. */
const PAYOUT_POLICY: PlayerPolicyOptions = {
  onboarded: true,
  region: true,
  notSelfExcluded: true,
  blockedBy: ['account_suspended', 'withdrawals_frozen'],
};

const publicLimit = (envKey: string, fallback: number) => () =>
  Number(process.env[envKey] ?? fallback);

/**
 * Referral / affiliate programme (PUB-11, USR-R1…R5) — DEMO credits only, no cash value: nothing here touches the USDT
 * ledger, wallet, pool or fee tables. Reading needs a signed-in, onboarded player. A payout is only a REQUEST (idempotent,
 * 2FA step-up, KYC level 2, published minimum); there is no route that approves, executes or edits one, and no route that
 * changes a code or re-assigns an attribution (it happens once, at onboarding).
 */
@ApiTags('referrals (DEMO credits)')
@Controller('referrals')
export class ReferralsController {
  constructor(
    private readonly codes: ReferralCodesService,
    private readonly clicks: ReferralClicksService,
    private readonly geo: GeoService,
    private readonly overview: ReferralOverviewService,
    private readonly invited: ReferralInvitedService,
    private readonly payouts: ReferralPayoutsService,
  ) {}

  // ── public ───────────────────────────────────────────────────────────────────────────────────

  @Get('code/:code')
  @Throttle({ default: { limit: publicLimit('REFERRAL_PUBLIC_THROTTLE_LIMIT', 60), ttl: 60_000 } })
  @ApiOperation({
    summary: 'Public: is this referral code valid? (returns only a masked inviter handle)',
  })
  check(@Param() p: CodeParamDto) {
    return this.codes.check(p.code);
  }

  @Post('clicks')
  @HttpCode(200)
  @Throttle({ default: { limit: publicLimit('REFERRAL_PUBLIC_THROTTLE_LIMIT', 60), ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Public: record a click on an invite link (counted once per network address per code per UTC day; nothing is recorded for a restricted location)',
  })
  async click(@Body() body: ClickDto, @ReqMeta() meta: RequestMeta, @Req() req: GpRequest) {
    const region = await this.geo.checkRequest(req);
    return this.clicks.record(body.code, body.channel, meta, new Date(), region.permitted);
  }

  // ── member views ─────────────────────────────────────────────────────────────────────────────

  @Get('me')
  @PlayerAuth()
  @ApiOperation({
    summary: 'USR-R1: your code / link, KPIs, earnings and payout requirements (DEMO credits)',
  })
  me(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.overview.overview(user, req);
  }

  @Get('stats')
  @PlayerAuth()
  @ApiOperation({
    summary: 'USR-R2: clicks → sign-ups → verified → first entry, daily earnings, channels',
  })
  stats(@CurrentUser() user: AuthUser, @Query() q: StatsQueryDto, @Req() req: GpRequest) {
    return this.overview.stats(user, q.range, req);
  }

  @Get('invited')
  @PlayerAuth()
  @ApiOperation({ summary: 'USR-R3: invited players with MASKED handles and activity totals only' })
  invitedUsers(@CurrentUser() user: AuthUser, @Query() q: InvitedQueryDto, @Req() req: GpRequest) {
    return this.invited.invited(user, q, req);
  }

  @Get('earnings')
  @PlayerAuth()
  @ApiOperation({
    summary: 'USR-R4: earnings by month and by round, and how the 20 % is calculated',
  })
  earnings(@CurrentUser() user: AuthUser, @Query() q: PageQueryDto, @Req() req: GpRequest) {
    return this.invited.earnings(user, q, req);
  }

  @Get('payouts')
  @PlayerAuth()
  @ApiOperation({
    summary: 'USR-R5: available commission, requirements and payout request history',
  })
  payoutsView(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.payouts.view(user, req);
  }

  @Post('payouts')
  @HttpCode(200)
  @PlayerAuth(PAYOUT_POLICY)
  @ApiOperation({
    summary:
      'Request a payout (idempotent; 2FA step-up purpose referral_payout; KYC level 2; minimum 20.00). A request only — execution is disabled in the DEMO build.',
  })
  request(
    @CurrentUser() user: AuthUser,
    @Body() body: PayoutRequestDto,
    @Headers(STEP_UP_HEADER) stepUpToken: string | undefined,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.payouts.request(user, body, stepUpToken ?? null, meta);
  }

  @Post('payouts/:id/cancel')
  @HttpCode(200)
  @PlayerAuth()
  @ApiOperation({
    summary: 'Cancel your own open payout request (idempotent): the amount becomes available again',
  })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _body: PayoutCancelDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.payouts.cancel(user, id, meta);
  }
}
