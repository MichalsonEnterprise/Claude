import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Permission } from '@gp/shared/enums';
import {
  adminCasesQuerySchema,
  adminExclusionsQuerySchema,
  adminGeoQuerySchema,
  adminRgReportQuerySchema,
  adminSanctionsQuerySchema,
  caseNoteSchema,
  changeCancelSchema,
  changeDecisionSchema,
  geoChangeRequestSchema,
  rgExportSchema,
  sanctionsConfirmRequestSchema,
  sanctionsDismissSchema,
  sanctionsRunSchema,
  type ChangeRequestKind,
} from '@gp/shared/schemas';

import { CurrentAdmin, ReqMeta, type AuthAdmin, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { AdminAnyOf } from './any-permission.guard';
import { CasesService } from './cases.service';
import { ChangeRequestsService } from './change-requests.service';
import { ExclusionsService } from './exclusions.service';
import { GEO_CHANGE_ACTION, GeoRulesService } from './geo-rules.service';
import { RgReportsService } from './rg-reports.service';
import { SANCTIONS_CONFIRM_ACTION, SanctionsService } from './sanctions.service';

class CasesQueryDto extends createZodDto(adminCasesQuerySchema) {}
class CaseNoteDto extends createZodDto(caseNoteSchema) {}
class SanctionsQueryDto extends createZodDto(adminSanctionsQuerySchema) {}
class SanctionsRunDto extends createZodDto(sanctionsRunSchema) {}
class SanctionsDismissDto extends createZodDto(sanctionsDismissSchema) {}
class SanctionsConfirmDto extends createZodDto(sanctionsConfirmRequestSchema) {}
class GeoQueryDto extends createZodDto(adminGeoQuerySchema) {}
class GeoChangeDto extends createZodDto(geoChangeRequestSchema) {}
class ExclusionsQueryDto extends createZodDto(adminExclusionsQuerySchema) {}
class RgReportQueryDto extends createZodDto(adminRgReportQuerySchema) {}
class RgExportDto extends createZodDto(rgExportSchema) {}
class DecisionDto extends createZodDto(changeDecisionSchema) {}
class CancelDto extends createZodDto(changeCancelSchema) {}

/** Requests of the Compliance section: decided here (the four-eyes inbox links to these pages). */
const COMPLIANCE_KINDS: readonly ChangeRequestKind[] = ['geo_rule', 'sanctions_confirm'];

/**
 * Who may SEE a request of each kind (fx12, verify wave 3 pass 2, security#0): the list route admits three permissions, but a
 * sanctions-confirmation request carries the screening reference, the matched list entry and the requester's reason (which
 * normally names the subject), so it is shown only to holders of `aml.read` — the same rule as GET /admin/approvals/:id, which
 * answers 403 for Support. Restricted-country requests stay visible to the three permissions that open C5.
 */
export const CHANGE_VIEW_PERMISSIONS: Readonly<Record<string, readonly Permission[]>> = {
  [GEO_CHANGE_ACTION]: ['aml.read', 'kyc.read', 'compliance.geo_rules.manage'],
  [SANCTIONS_CONFIRM_ACTION]: ['aml.read'],
};
export const viewableChangeActions = (admin: AuthAdmin): string[] =>
  Object.entries(CHANGE_VIEW_PERMISSIONS)
    .filter(([, anyOf]) => anyOf.some((p) => admin.permissions.includes(p)))
    .map(([action]) => action);

/**
 * Admin › Compliance (ADM-C3…C7). Reads show what the platform recorded; the writes are case notes (append-only),
 * a screening run, a dismissal, and two four-eyes REQUESTS (a confirmed sanctions match, a restricted-country change).
 * There is no endpoint that freezes an account or moves funds, that ends / shortens / edits a self-exclusion or a
 * cooling-off break, or that claims a clean screening — those paths answer 404 (covered by e2e).
 */
@ApiTags('admin · compliance (C3–C7)')
@Controller('admin/compliance')
export class AdminComplianceExtraController {
  constructor(
    private readonly cases: CasesService,
    private readonly sanctions: SanctionsService,
    private readonly geo: GeoRulesService,
    private readonly exclusions: ExclusionsService,
    private readonly reports: RgReportsService,
    private readonly changes: ChangeRequestsService,
  ) {}

  // ── C3 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('cases')
  @AdminAuth()
  @RequirePermissions('aml.read')
  @ApiOperation({ summary: 'ADM-C3 suspicious-transaction cases on top of the AML alerts (rule-based flags)' })
  caseList(@Query() query: CasesQueryDto) {
    return this.cases.list(query);
  }

  @Get('cases/:id')
  @AdminAuth()
  @RequirePermissions('aml.read')
  @ApiOperation({ summary: 'ADM-C3 case detail: checks, linked movement, player restrictions, notes, audit trail' })
  caseDetail(@CurrentAdmin() admin: AuthAdmin, @Param('id', ParseUUIDPipe) id: string) {
    return this.cases.detail(admin, id);
  }

  @Post('cases/:id/notes')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('aml.note')
  @ApiOperation({ summary: 'Add a case note (append-only; audited). Decisions stay on POST /admin/aml/alerts/{id}/resolve.' })
  caseNote(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CaseNoteDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.cases.addNote(admin, id, body, meta);
  }

  // ── C4 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('sanctions')
  @AdminAuth()
  @RequirePermissions('aml.read')
  @ApiOperation({ summary: 'ADM-C4 sanctions screening: provider state (DEMO list), results, address hits, requests' })
  sanctionsOverview(@CurrentAdmin() admin: AuthAdmin, @Query() query: SanctionsQueryDto) {
    return this.sanctions.overview(admin, query);
  }

  @Post('sanctions/screenings')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('aml.screen')
  @ApiOperation({
    summary: 'Run ONE screening against the configured provider (the DEMO list adapter in this build) — reason + fresh 2FA',
  })
  sanctionsRun(@CurrentAdmin() admin: AuthAdmin, @Body() body: SanctionsRunDto, @ReqMeta() meta: RequestMeta) {
    return this.sanctions.run(admin, body, meta);
  }

  @Post('sanctions/:id/dismiss')
  @HttpCode(200)
  @AdminAuth()
  @RequirePermissions('aml.resolve')
  @ApiOperation({ summary: 'Dismiss a potential match as a false positive (reason + fresh 2FA; audited)' })
  sanctionsDismiss(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SanctionsDismissDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.sanctions.dismiss(admin, id, body, meta);
  }

  @Post('sanctions/:id/confirm-requests')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('aml.resolve')
  @ApiOperation({
    summary: 'Ask for a potential match to be recorded as CONFIRMED (four-eyes). Never freezes an account by itself.',
  })
  sanctionsConfirm(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SanctionsConfirmDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.sanctions.requestConfirm(admin, id, body, meta);
  }

  // ── C5 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('restricted-countries')
  @AdminAnyOf('aml.read', 'kyc.read', 'compliance.geo_rules.manage')
  @ApiOperation({ summary: 'ADM-C5 restricted countries: effective list, origin, players, pending requests' })
  geoOverview(@CurrentAdmin() admin: AuthAdmin, @Query() query: GeoQueryDto) {
    return this.geo.overview(admin, query);
  }

  @Post('restricted-countries/changes')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('compliance.geo_rules.manage')
  @ApiOperation({
    summary: 'PROPOSE adding / removing a restricted country (reason + 2FA; four-eyes — nothing changes by itself)',
  })
  geoPropose(@CurrentAdmin() admin: AuthAdmin, @Body() body: GeoChangeDto, @ReqMeta() meta: RequestMeta) {
    return this.geo.propose(admin, body, meta);
  }

  // ── requests of this section ───────────────────────────────────────────────────────────────

  @Get('changes')
  @AdminAnyOf('aml.read', 'kyc.read', 'compliance.geo_rules.manage')
  @ApiOperation({
    summary:
      'Change requests of the Compliance section, filtered PER KIND by the permission the kind needs: restricted-country requests for aml.read / kyc.read / compliance.geo_rules.manage, sanctions confirmations (screening reference, matched list entry, the requester’s reason) only for aml.read',
  })
  async changeList(@CurrentAdmin() admin: AuthAdmin) {
    return { items: await this.changes.list(admin, viewableChangeActions(admin), { take: 50 }) };
  }

  @Post('changes/:id/decision')
  @HttpCode(200)
  @AdminAuth()
  @ApiOperation({ summary: 'Second approver: approve or decline (different admin, own reason + fresh 2FA)' })
  decide(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.decide(admin, id, body, meta, COMPLIANCE_KINDS);
  }

  @Post('changes/:id/withdraw')
  @HttpCode(200)
  @AdminAuth()
  @ApiOperation({ summary: 'Requester withdraws their own pending request (reason; audited)' })
  withdraw(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.cancel(admin, id, body, meta, COMPLIANCE_KINDS);
  }

  // ── C6 / C7 ────────────────────────────────────────────────────────────────────────────────

  @Get('self-exclusions')
  @AdminAuth()
  @RequirePermissions('rg.read', 'aml.read')
  @ApiOperation({
    summary:
      'ADM-C6 self-exclusions and cooling-off breaks (read-only). The register names players, so it needs aml.read as well as rg.read — Support (rg.read only) and Marketing cannot read it',
  })
  exclusionList(@CurrentAdmin() admin: AuthAdmin, @Query() query: ExclusionsQueryDto) {
    return this.exclusions.list(admin, query);
  }

  @Post('self-exclusions/export')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('rg.read', 'aml.read')
  @ApiOperation({ summary: 'Regulator CSV export (rg.read + audit.read; reason; watermarked; SHA-256; audited)' })
  exclusionExport(@CurrentAdmin() admin: AuthAdmin, @Body() body: RgExportDto, @ReqMeta() meta: RequestMeta) {
    return this.exclusions.export(admin, body, meta);
  }

  @Get('rg-reports')
  @AdminAuth()
  @RequirePermissions('rg.read')
  @ApiOperation({ summary: 'ADM-C7 responsible-gaming report: aggregated, anonymised indicators' })
  rgReport(@CurrentAdmin() admin: AuthAdmin, @Query() query: RgReportQueryDto) {
    return this.reports.report(admin, query);
  }

  @Post('rg-reports/export')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('rg.read')
  @ApiOperation({ summary: 'RG report CSV (aggregates only; rg.read + audit.read; reason; audited)' })
  rgExport(@CurrentAdmin() admin: AuthAdmin, @Body() body: RgExportDto, @ReqMeta() meta: RequestMeta) {
    return this.reports.export(admin, body, meta);
  }
}
