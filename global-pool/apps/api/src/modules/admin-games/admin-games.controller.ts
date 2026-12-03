import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  gameCatalogueQuerySchema,
  gameConfigChangeSchema,
  gameExportSchema,
  gameHistoryQuerySchema,
  gameRequestDecisionSchema,
  gameRequestWithdrawSchema,
  gameStatsQuerySchema,
  gameStatusRequestSchema,
  pfLogsQuerySchema,
  pfVerifyQuerySchema,
  roundFlagSchema,
} from '@gp/shared/schemas';

import { CurrentAdmin, ReqMeta, type AuthAdmin, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { CatalogueService } from './catalogue.service';
import { GameConfigAdminService } from './config-admin.service';
import { GameExportsService } from './exports.service';
import { HistoryService } from './history.service';
import { PfService } from './pf.service';
import { RoundsService } from './rounds.service';
import { StatsService } from './stats.service';

class CatalogueQueryDto extends createZodDto(gameCatalogueQuerySchema) {}
class ConfigChangeDto extends createZodDto(gameConfigChangeSchema) {}
class StatusRequestDto extends createZodDto(gameStatusRequestSchema) {}
class DecisionDto extends createZodDto(gameRequestDecisionSchema) {}
class WithdrawDto extends createZodDto(gameRequestWithdrawSchema) {}
class StatsQueryDto extends createZodDto(gameStatsQuerySchema) {}
class HistoryQueryDto extends createZodDto(gameHistoryQuerySchema) {}
class PfLogsQueryDto extends createZodDto(pfLogsQuerySchema) {}
class PfVerifyQueryDto extends createZodDto(pfVerifyQuerySchema) {}
class FlagDto extends createZodDto(roundFlagSchema) {}
class ExportDto extends createZodDto(gameExportSchema) {}

/**
 * Admin Games section (ADM-G1…G7). Reads need `games.read`. The only writes are dual-controlled requests (`games.configure`:
 * reason + fresh 2FA, applied only after a SECOND admin approves), an audit-only flag for Compliance and audited exports.
 * No route here chooses, edits, re-rolls or biases an outcome, a seed, a crash point, a card, a winner or a payout; none
 * changes a house edge, paytable or round timing; none settles a round by hand or edits a settled bet.
 */
@ApiTags('admin · games')
@AdminAuth()
@Controller('admin/games')
export class AdminGamesSectionController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly config: GameConfigAdminService,
    private readonly stats: StatsService,
    private readonly rounds: RoundsService,
    private readonly history: HistoryService,
    private readonly pf: PfService,
    private readonly exports: GameExportsService,
  ) {}

  // ── G1 Games list ──────────────────────────────────────────────────────────────────────────────

  @Get('catalogue')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary: 'ADM-G1: every title with limits, edge, config version, status and pending requests',
  })
  list(@CurrentAdmin() admin: AuthAdmin, @Query() query: CatalogueQueryDto) {
    return this.catalogue.list(admin, query);
  }

  // ── G2 Configuration (versioned, dual-approved) ────────────────────────────────────────────────

  @Get('config/:slug')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary: 'ADM-G2: configuration in force, bounds, the pending request, version history',
  })
  configPage(@CurrentAdmin() admin: AuthAdmin, @Param('slug') slug: string) {
    return this.config.configPage(admin, slug);
  }

  @Post('config/:slug/changes')
  @HttpCode(201)
  @RequirePermissions('games.configure')
  @ApiOperation({
    summary:
      'ADM-G2: propose a new configuration version (stake limits, enabled, switched-off regions). Reason + fresh 2FA; nothing changes until a second admin approves',
  })
  proposeConfig(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('slug') slug: string,
    @Body() body: ConfigChangeDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.config.proposeConfig(admin, slug, body, meta);
  }

  // ── requests (config + status): list, detail, decide, withdraw ─────────────────────────────────

  @Get('requests')
  @RequirePermissions('games.read')
  @ApiOperation({ summary: 'Open and recent configuration / status requests of the Games section' })
  requests(@CurrentAdmin() admin: AuthAdmin) {
    return this.config.requests(admin, { take: 50 });
  }

  @Get('requests/:id')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary: 'One request with its eligible approvers and its hash-chained audit trail',
  })
  request(@CurrentAdmin() admin: AuthAdmin, @Param('id', ParseUUIDPipe) id: string) {
    return this.config.requestDetail(admin, id);
  }

  @Post('requests/:id/decision')
  @HttpCode(200)
  @RequirePermissions('games.configure')
  @ApiOperation({
    summary:
      'Second admin (never the requester): approve or reject with their own reason + fresh 2FA; an approved request is applied in the same transaction',
  })
  decide(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.config.decide(admin, id, body, meta);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @RequirePermissions('games.configure')
  @ApiOperation({
    summary: 'The requester withdraws their own pending request (reason; audited; nothing changes)',
  })
  withdraw(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: WithdrawDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.config.withdraw(admin, id, body.reason, meta);
  }

  // ── G3 Game status ─────────────────────────────────────────────────────────────────────────────

  @Get('status')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G3: catalogue health, per-title status, incidents, maintenance windows, open status requests',
  })
  status(@CurrentAdmin() admin: AuthAdmin) {
    return this.catalogue.statusPage(admin);
  }

  @Post('status/:slug/requests')
  @HttpCode(201)
  @RequirePermissions('games.configure')
  @ApiOperation({
    summary:
      'ADM-G3: request to pause NEW bets, resume, or schedule a maintenance window (reason + fresh 2FA; second approver; bets already accepted are never affected)',
  })
  requestStatus(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('slug') slug: string,
    @Body() body: StatusRequestDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.config.proposeStatus(admin, slug, body, meta);
  }

  // ── G4 Statistics ──────────────────────────────────────────────────────────────────────────────

  @Get('stats')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G4: wagered, GGR and realised vs published edge per title (24 h / 7 d / 30 d) with statistical checks',
  })
  statistics(@Query() query: StatsQueryDto) {
    return this.stats.stats(query.period);
  }

  // ── G5 Round management (monitor + permitted controls) ─────────────────────────────────────────

  @Get('rounds')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G5: rounds in progress (read-only; the live crash point is never shown), KPIs and recent flags',
  })
  roundsOverview() {
    return this.rounds.overview();
  }

  @Get('rounds/:slug/open')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary: 'Open stateful rounds of one title (reference, player, stake, idle time)',
  })
  openRounds(@Param('slug') slug: string) {
    return this.rounds.openRounds(slug);
  }

  @Post('rounds/flags')
  @HttpCode(201)
  @RequirePermissions('games.configure')
  @ApiOperation({
    summary:
      'ADM-G5: add an audited note on a title / round (an audit row with a reason; there is no Compliance queue and nobody is notified; changes nothing). A WRITE: needs games.configure (Super Admin, Compliance) — never the read permission — and is limited per admin',
  })
  flag(@CurrentAdmin() admin: AuthAdmin, @Body() body: FlagDto, @ReqMeta() meta: RequestMeta) {
    return this.rounds.flag(admin, body, meta);
  }

  // ── G6 Game history ────────────────────────────────────────────────────────────────────────────

  @Get('history')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G6: searchable, append-only record of every bet (filters: game, reference / player / hash, period, stake, result)',
  })
  historyList(@Query() query: HistoryQueryDto) {
    return this.history.page(query);
  }

  @Get('history/:id')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G6: one bet with its proof (commitment, revealed seed only after rotation) and the API re-derivation',
  })
  historyDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.history.detail(id);
  }

  // ── G7 Provably fair logs ──────────────────────────────────────────────────────────────────────

  @Get('pf/summary')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary:
      'ADM-G7: seed commitments / reveals (30 d) and a sampled server-side re-derivation of recent bets',
  })
  pfSummary() {
    return this.pf.summary();
  }

  @Get('pf/logs')
  @RequirePermissions('games.read')
  @ApiOperation({
    summary: 'ADM-G7: append-only commit · reveal log (hashes and revealed seeds only)',
  })
  pfLogs(@Query() query: PfLogsQueryDto) {
    return this.pf.logs(query);
  }

  @Get('pf/verify')
  @RequirePermissions('games.read')
  @ApiOperation({ summary: 'ADM-G7: re-verify a bet / round by reference (revealed seeds only)' })
  pfVerify(@Query() query: PfVerifyQueryDto) {
    return this.pf.verify(query);
  }

  @Get('pf/vrf')
  @RequirePermissions('games.read')
  @ApiOperation({ summary: 'ADM-G7: Chainlink VRF requests of Global Pool (read-only)' })
  pfVrf() {
    return this.pf.vrf();
  }

  // ── exports ────────────────────────────────────────────────────────────────────────────────────

  @Post('exports')
  @HttpCode(200)
  @RequirePermissions('games.read', 'reports.export')
  @ApiOperation({
    summary:
      'Export history / statistics (CSV) or PF logs (JSON): reason required, handles masked, audited with the filters',
  })
  exportData(
    @CurrentAdmin() admin: AuthAdmin,
    @Body() body: ExportDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.exports.export(admin, body, meta);
  }
}
