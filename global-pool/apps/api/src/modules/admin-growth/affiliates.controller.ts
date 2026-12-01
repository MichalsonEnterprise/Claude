import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  affiliateCommissionsQuerySchema,
  affiliatePayoutsQuerySchema,
  affiliateStatsQuerySchema,
  affiliateStatusActionSchema,
  affiliatesListQuerySchema,
  fraudCaseActionSchema,
  fraudCasesQuerySchema,
  growthExportSchema,
  payoutProposalDecisionSchema,
  payoutProposalSchema,
  payoutProposalWithdrawSchema,
} from '@gp/shared/schemas';

import { CurrentAdmin, ReqMeta, type AuthAdmin, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { AffiliateFraudService } from './affiliate-fraud.service';
import { AffiliatePayoutsService } from './affiliate-payouts.service';
import { AffiliatesAdminService } from './affiliates-admin.service';
import { AffiliatesReadService } from './affiliates-read.service';
import { GrowthExportsService } from './growth-exports.service';

class ListQueryDto extends createZodDto(affiliatesListQuerySchema) {}
class StatsQueryDto extends createZodDto(affiliateStatsQuerySchema) {}
class CommissionsQueryDto extends createZodDto(affiliateCommissionsQuerySchema) {}
class PayoutsQueryDto extends createZodDto(affiliatePayoutsQuerySchema) {}
class StatusActionDto extends createZodDto(affiliateStatusActionSchema) {}
class ProposalDto extends createZodDto(payoutProposalSchema) {}
class ProposalDecisionDto extends createZodDto(payoutProposalDecisionSchema) {}
class ProposalWithdrawDto extends createZodDto(payoutProposalWithdrawSchema) {}
class FraudQueryDto extends createZodDto(fraudCasesQuerySchema) {}
class FraudActionDto extends createZodDto(fraudCaseActionSchema) {}
class ExportDto extends createZodDto(growthExportSchema) {}

/**
 * Admin Affiliates (ADM-A1…A5). Reads need `affiliates.read`. Writes: approve / hold / suspend an affiliate and review fraud
 * cases (`affiliates.manage`: reason; confirming a case also a fresh authenticator code) and payout decisions
 * (`affiliates.payouts.approve`: a proposal by one admin, confirmed by a DIFFERENT admin, each with reason + fresh 2FA;
 * approval only marks a request approved — execution stays disabled). There is no route that edits a commission amount,
 * a balance, a ledger row or a referral attribution, or that pays anything out.
 */
@ApiTags('admin · affiliates')
@AdminAuth()
@Controller('admin/affiliates')
export class AffiliatesAdminController {
  constructor(
    private readonly read: AffiliatesReadService,
    private readonly admin: AffiliatesAdminService,
    private readonly payouts: AffiliatePayoutsService,
    private readonly fraud: AffiliateFraudService,
    private readonly exports: GrowthExportsService,
  ) {}

  // ── A1 ───────────────────────────────────────────────────────────────────────────────────────

  // NOTE: `GET /admin/affiliates` itself is the legacy partner roster of the admin controller (DEMO placeholder rows), so the
  // real list lives under /overview.
  @Get('overview')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A1: affiliates (referral-code owners) with month figures, status and KPIs (DEMO credits)' })
  list(@Query() query: ListQueryDto) {
    return this.read.list(query);
  }

  // ── A2 ───────────────────────────────────────────────────────────────────────────────────────

  @Get('stats')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A2: referral statistics — attribution funnel, channels, daily series, top affiliates' })
  stats(@Query() query: StatsQueryDto) {
    return this.read.stats(query.range);
  }

  // ── A3 ───────────────────────────────────────────────────────────────────────────────────────

  @Get('commissions')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A3: commissions of a UTC month per affiliate (read-only ledger of accruals)' })
  commissions(@Query() query: CommissionsQueryDto) {
    return this.read.commissions(query);
  }

  @Get('commissions/:userId')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A3: the accrual rows of one affiliate in a month, with a recomputation of the newest row' })
  accruals(@Param('userId', ParseUUIDPipe) userId: string, @Query() query: CommissionsQueryDto) {
    return this.read.accruals(userId, query.month);
  }

  // ── A4 ───────────────────────────────────────────────────────────────────────────────────────

  @Get('payouts')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A4: payout requests with pre-checks and the open four-eyes proposal of each (execution disabled)' })
  payoutList(@CurrentAdmin() admin: AuthAdmin, @Query() query: PayoutsQueryDto) {
    return this.payouts.list(admin, query);
  }

  @Post('payouts/:id/proposals')
  @HttpCode(201)
  @RequirePermissions('affiliates.payouts.approve')
  @ApiOperation({ summary: 'ADM-A4: propose approving or rejecting a payout request (reason + fresh 2FA; needs a second admin)' })
  propose(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProposalDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.payouts.propose(admin, id, body, meta);
  }

  @Post('payouts/proposals/:approvalId/decision')
  @HttpCode(200)
  @RequirePermissions('affiliates.payouts.approve')
  @ApiOperation({
    summary:
      'ADM-A4: a DIFFERENT admin confirms (approve) or declines (reject) a proposal with their own reason + fresh 2FA; a confirmed approval only marks the request approved',
  })
  decide(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
    @Body() body: ProposalDecisionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.payouts.decide(admin, approvalId, body, meta);
  }

  @Post('payouts/proposals/:approvalId/withdraw')
  @HttpCode(200)
  @RequirePermissions('affiliates.payouts.approve')
  @ApiOperation({ summary: 'The proposer withdraws their own pending proposal (reason; audited; nothing changes)' })
  withdraw(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
    @Body() body: ProposalWithdrawDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.payouts.withdraw(admin, approvalId, body.reason, meta);
  }

  // ── A5 ───────────────────────────────────────────────────────────────────────────────────────

  @Get('fraud')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A5: fraud cases (one per referral fraud flag), KPIs, outcomes and the rules in force' })
  fraudList(@Query() query: FraudQueryDto) {
    return this.fraud.list(query);
  }

  @Get('fraud/:id')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A5: one case with its evidence, timeline and the other cases of the same affiliate' })
  fraudDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.fraud.detail(id);
  }

  @Post('fraud/:id/actions')
  @HttpCode(200)
  @RequirePermissions('affiliates.manage')
  @ApiOperation({
    summary:
      'ADM-A5: add a note, keep the hold, escalate, dismiss (review rules only) or confirm (voids the referral; fresh 2FA) — always with a reason',
  })
  fraudAct(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FraudActionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.fraud.act(admin, id, body, meta);
  }

  // ── exports ──────────────────────────────────────────────────────────────────────────────────

  @Post('exports')
  @HttpCode(200)
  @RequirePermissions('affiliates.read', 'reports.export')
  @ApiOperation({ summary: 'Export affiliates / commissions / payouts / fraud cases (CSV): reason required, handles masked, audited' })
  exportData(@CurrentAdmin() admin: AuthAdmin, @Body() body: ExportDto, @ReqMeta() meta: RequestMeta) {
    return this.exports.export(admin, body, meta);
  }

  // ── A1 (path params last: static routes above win) ───────────────────────────────────────────

  @Get(':userId/history')
  @RequirePermissions('affiliates.read')
  @ApiOperation({ summary: 'ADM-A1: the append-only status history of one affiliate' })
  history(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.admin.history(userId);
  }

  @Post(':userId/status')
  @HttpCode(200)
  @RequirePermissions('affiliates.manage')
  @ApiOperation({
    summary:
      'ADM-A1: approve (release), put under review (hold) or suspend an affiliate — reason required; changes accrual only, never an amount or balance',
  })
  setStatus(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: StatusActionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.admin.setStatus(admin, userId, body, meta);
  }
}
