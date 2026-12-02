import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  marketingAudienceQuerySchema,
  marketingCommentSchema,
  marketingCreateSchema,
  marketingListQuerySchema,
  marketingRetireSchema,
  marketingReviewSchema,
  marketingSaveSchema,
  marketingSubmitSchema,
} from '@gp/shared/schemas';

import { CurrentAdmin, ReqMeta, type AuthAdmin, type AuthUser, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { OptionalViewer, ViewerAwareRead } from '../community/viewer';
import { MarketingAudienceService, canSeeSelfExclusion } from './marketing-audience.service';
import { MarketingInsightsService } from './marketing-insights.service';
import { MarketingPublicService } from './marketing-public.service';
import { MarketingService } from './marketing.service';

class ListDto extends createZodDto(marketingListQuerySchema) {}
class CreateDto extends createZodDto(marketingCreateSchema) {}
class SaveDto extends createZodDto(marketingSaveSchema) {}
class SubmitDto extends createZodDto(marketingSubmitSchema) {}
class ReviewDto extends createZodDto(marketingReviewSchema) {}
class RetireDto extends createZodDto(marketingRetireSchema) {}
class CommentDto extends createZodDto(marketingCommentSchema) {}
class AudienceDto extends createZodDto(marketingAudienceQuerySchema) {}

/**
 * Admin Marketing (ADM-M1…M6). Reads need `marketing.promotions.read`. Authoring needs the permission of the kind (banners,
 * promotions, announcements, referral campaigns: `marketing.promotions.manage`; notification campaigns: `notifications.send`;
 * CMS pages: `marketing.cms.manage`); reviewing needs `marketing.promotions.review` and a DIFFERENT admin than the author.
 * Every write needs a written reason and is audited (hash-chained); approving also needs a full checklist and a fresh 2FA code.
 */
@ApiTags('admin · marketing')
@AdminAuth()
@Controller('admin/marketing')
export class MarketingAdminController {
  constructor(
    private readonly marketing: MarketingService,
    private readonly audience: MarketingAudienceService,
    private readonly insights: MarketingInsightsService,
  ) {}

  @Get('summary')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Counts per kind (tab badges) and the compliance review queue' })
  summary() {
    return this.marketing.summary();
  }

  @Get('items')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Items of one kind with state, schedule, audience and review status' })
  list(@Query() query: ListDto) {
    return this.marketing.list(query.kind, query.state);
  }

  @Get('items/:id')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'One item: versions, live automated checks, comments, audit trail and what you can do' })
  detail(@CurrentAdmin() admin: AuthAdmin, @Param('id', ParseUUIDPipe) id: string) {
    return this.marketing.detail(admin, id);
  }

  @Post('items')
  @HttpCode(201)
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Create an item as draft v1 (the content is validated per kind; reason = change note)' })
  create(@CurrentAdmin() admin: AuthAdmin, @Body() body: CreateDto, @ReqMeta() meta: RequestMeta) {
    return this.marketing.create(admin, body, meta);
  }

  @Post('items/:id/versions')
  @HttpCode(200)
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Save content: updates your draft in place, or creates version n+1 after a submitted / approved one' })
  save(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SaveDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.marketing.save(admin, id, body, meta);
  }

  @Post('items/:id/submit')
  @HttpCode(200)
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Submit your draft for compliance review (the version becomes immutable)' })
  submit(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.marketing.submit(admin, id, body, meta);
  }

  @Post('items/:id/review')
  @HttpCode(200)
  @RequirePermissions('marketing.promotions.review')
  @ApiOperation({
    summary:
      'A different admin approves (full checklist, reason, fresh 2FA; refused while an automated check blocks) or requests changes (reason)',
  })
  review(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.marketing.review(admin, id, body, meta);
  }

  @Post('items/:id/retire')
  @HttpCode(200)
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({
    summary:
      'Take an item down (reason; audited). Needs the author permission and a reason only — NO second admin reviews it in this build. Retiring a LIVE essential notice (maintenance, warning, regulatory) or a legal CMS page by one admin is an OPEN OWNER QUESTION (a second admin for retiring live essential content): players lose information they may rely on, so the web dialog asks for an explicit, never pre-ticked acknowledgement first',
  })
  retire(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RetireDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.marketing.retire(admin, id, body.reason, meta);
  }

  @Post('items/:id/comments')
  @HttpCode(201)
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Add a comment to a version (append-only; an audit row `marketing.commented` is written, without the text)' })
  comment(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CommentDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.marketing.comment(admin, id, body, meta);
  }

  @Get('audience')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({
    summary:
      'How many players a segment reaches, every exclusion counted (aggregates only). Self-exclusion and cooling-off counts are shown only to roles that may read the register; others get one combined "excluded by safeguards" line',
  })
  audienceBreakdown(@CurrentAdmin() admin: AuthAdmin, @Query() query: AudienceDto) {
    return this.audience.breakdown(query.segment, query.marketing === 'true', {
      seeSelfExclusion: canSeeSelfExclusion(admin.permissions),
    });
  }

  @Get('consent')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'Marketing opt-in report (aggregates only)' })
  consent(@CurrentAdmin() admin: AuthAdmin) {
    return this.audience.consentReport({ seeSelfExclusion: canSeeSelfExclusion(admin.permissions) });
  }

  @Get('programmes')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'The promotion programmes with the published key terms the engine enforces (read-only)' })
  programmes() {
    return { items: this.insights.programmes() };
  }

  @Get('templates')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'The transactional / security / safer-gambling messages the platform sends (read-only)' })
  templates() {
    return this.insights.templates();
  }

  @Get('referral-campaigns/:id/stats')
  @RequirePermissions('marketing.promotions.read')
  @ApiOperation({ summary: 'ADM-M5: funnel and top affiliates of a referral campaign window (real data)' })
  referralStats(@Param('id', ParseUUIDPipe) id: string) {
    return this.insights.referralCampaignStats(id);
  }
}

const pageQuery = z.object({ path: z.string().min(2).max(80), lang: z.enum(['en', 'pt']).default('en') });
class PageQueryDto extends createZodDto(pageQuery) {}
const bannerQuery = z.object({
  placement: z.enum(['lobby_hero', 'lobby_side', 'sidebar_tile', 'mobile_home', 'game_footer']).optional(),
});
class BannerQueryDto extends createZodDto(bannerQuery) {}

/** What players are shown: approved, in-force content only. Public reads (banners are viewer-aware). */
@ApiTags('marketing')
@Controller('marketing')
export class MarketingPublicController {
  constructor(private readonly pub: MarketingPublicService) {}

  @Get('announcements')
  @ApiOperation({ summary: 'Service and regulatory notices in force now (not promotional: shown to everyone)' })
  announcements() {
    return this.pub.announcements();
  }

  @Get('pages')
  @ApiOperation({ summary: 'The approved CMS page at a path (English, or Português where translated)' })
  page(@Query() query: PageQueryDto) {
    return this.pub.page(query.path, query.lang);
  }

  @Get('banners')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Banners in force for this visitor: withheld in restricted regions and for self-excluded / on-a-break / suspended players; a banner shows only while its linked promotion is approved and in force',
  })
  banners(@Req() req: Request, @OptionalViewer() viewer: AuthUser | null, @Query() query: BannerQueryDto) {
    return this.pub.banners(req, viewer, query.placement);
  }
}
