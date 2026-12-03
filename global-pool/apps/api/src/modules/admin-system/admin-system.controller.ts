import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  apiSettingChangeSchema,
  changeCancelSchema,
  changeDecisionSchema,
  flagRequestSchema,
  incidentCreateSchema,
  incidentUpdateSchema,
  maintenanceRequestSchema,
  noticesWriteSchema,
  webComponentWriteSchema,
  type ChangeRequestKind,
} from '@gp/shared/schemas';

import { CurrentAdmin, ReqMeta, type AuthAdmin, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AdminAnyOf } from '../admin-compliance/any-permission.guard';
import { ChangeRequestsService } from '../admin-compliance/change-requests.service';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { API_SETTING_ACTION, ApiSettingsService } from './api-settings.service';
import { SecurityService } from './security.service';
import { FLAG_ACTION, MAINTENANCE_ACTION, SystemConfigService } from './system-config.service';

class ApiSettingChangeDto extends createZodDto(apiSettingChangeSchema) {}
class MaintenanceRequestDto extends createZodDto(maintenanceRequestSchema) {}
class NoticesWriteDto extends createZodDto(noticesWriteSchema) {}
class WebComponentDto extends createZodDto(webComponentWriteSchema) {}
class FlagRequestDto extends createZodDto(flagRequestSchema) {}
class IncidentCreateDto extends createZodDto(incidentCreateSchema) {}
class IncidentUpdateDto extends createZodDto(incidentUpdateSchema) {}
class DecisionDto extends createZodDto(changeDecisionSchema) {}
class CancelDto extends createZodDto(changeCancelSchema) {}

const SYSTEM_KINDS: readonly ChangeRequestKind[] = ['maintenance', 'feature_flag', 'api_setting'];

/**
 * Admin › System (ADM-S4 API settings, ADM-S5 security, ADM-S6 system configuration). Reads need `system.read` (or
 * `system.config.manage` for S4 / S6, `audit.read` for S5 — the same rule as the System sidebar group); every
 * write needs `system.config.manage` + a written reason + a fresh 2FA code, and maintenance mode, feature flags and
 * API-setting proposals a second admin. There is no endpoint that changes REAL_MONEY_ENABLED, a secret, a result, a
 * balance or a ledger / audit row (those paths answer 404 — covered by e2e).
 */
@ApiTags('admin · system (S4–S6)')
@Controller('admin/system')
export class AdminSystemController {
  constructor(
    private readonly apiSettings: ApiSettingsService,
    private readonly security: SecurityService,
    private readonly config: SystemConfigService,
    private readonly changes: ChangeRequestsService,
  ) {}

  // ── S4 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('api-settings')
  @AdminAnyOf('system.read', 'system.config.manage')
  @ApiOperation({ summary: 'ADM-S4 API settings (read-only): rate limits, CORS, webhooks, secret slots (masked)' })
  apiSettingsView(@CurrentAdmin() admin: AuthAdmin) {
    return this.apiSettings.overview(admin);
  }

  @Post('api-settings/changes')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({
    summary: 'PROPOSE a change to a NON-SECRET setting (reason + 2FA; four-eyes; approving records the decision only)',
  })
  apiSettingPropose(
    @CurrentAdmin() admin: AuthAdmin,
    @Body() body: ApiSettingChangeDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.apiSettings.propose(admin, body, meta);
  }

  // ── S5 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('security')
  @AdminAnyOf('system.read', 'audit.read')
  @ApiOperation({ summary: 'ADM-S5 security: sessions, MFA coverage, failed sign-ins, policy, audit-chain check' })
  securityView(@CurrentAdmin() admin: AuthAdmin) {
    return this.security.overview(admin);
  }

  @Post('security/audit-chain/verify')
  @HttpCode(200)
  @AdminAuth()
  @RequirePermissions('audit.read', 'system.read')
  @ApiOperation({
    summary:
      'Recompute the audit hash chain end to end (records its own result as an audit row; one run per 5 minutes — inside the window the last result is returned with computedAt)',
  })
  verifyChain(@CurrentAdmin() admin: AuthAdmin, @ReqMeta() meta: RequestMeta) {
    return this.security.verifyChain(admin, meta);
  }

  // ── S6 ─────────────────────────────────────────────────────────────────────────────────────

  @Get('config')
  @AdminAnyOf('system.read', 'system.config.manage')
  @ApiOperation({
    summary: 'ADM-S6 system configuration: maintenance, banner messages, incidents, feature flags, REAL_MONEY (read-only)',
  })
  configView(@CurrentAdmin() admin: AuthAdmin) {
    return this.config.overview(admin);
  }

  @Post('config/maintenance-requests')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Request a maintenance-mode change (reason + 2FA; four-eyes — nothing changes by itself)' })
  maintenance(@CurrentAdmin() admin: AuthAdmin, @Body() body: MaintenanceRequestDto, @ReqMeta() meta: RequestMeta) {
    return this.config.requestMaintenance(admin, body, meta);
  }

  @Put('config/notices')
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Replace the status banner messages (reason + 2FA; version compare-and-set; audited)' })
  notices(@CurrentAdmin() admin: AuthAdmin, @Body() body: NoticesWriteDto, @ReqMeta() meta: RequestMeta) {
    return this.config.writeNotices(admin, body, meta);
  }

  @Put('config/web-component')
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Set the operator-reported state of the web app on the status page (reason + 2FA; audited)' })
  webComponent(@CurrentAdmin() admin: AuthAdmin, @Body() body: WebComponentDto, @ReqMeta() meta: RequestMeta) {
    return this.config.writeWebComponent(admin, body, meta);
  }

  @Post('config/flag-requests')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Request an operational feature-flag change (four-eyes; never real money or withdrawals)' })
  flag(@CurrentAdmin() admin: AuthAdmin, @Body() body: FlagRequestDto, @ReqMeta() meta: RequestMeta) {
    return this.config.requestFlag(admin, body, meta);
  }

  @Post('config/incidents')
  @HttpCode(201)
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Open an incident for the status page (reason + 2FA; audited; idempotent)' })
  incidentCreate(@CurrentAdmin() admin: AuthAdmin, @Body() body: IncidentCreateDto, @ReqMeta() meta: RequestMeta) {
    return this.config.createIncident(admin, body, meta);
  }

  @Post('config/incidents/:id/updates')
  @HttpCode(200)
  @AdminAuth()
  @RequirePermissions('system.config.manage')
  @ApiOperation({ summary: 'Post an incident update or resolve it (status "resolved"); reason + 2FA; audited' })
  incidentUpdate(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IncidentUpdateDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.config.updateIncident(admin, id, body, meta);
  }

  // ── requests of this section ───────────────────────────────────────────────────────────────

  @Get('requests')
  @AdminAnyOf('system.read', 'system.config.manage')
  @ApiOperation({ summary: 'Change requests of the System section (maintenance, flags, API settings)' })
  async requestList(@CurrentAdmin() admin: AuthAdmin) {
    return {
      items: await this.changes.list(admin, [MAINTENANCE_ACTION, FLAG_ACTION, API_SETTING_ACTION], { take: 50 }),
    };
  }

  @Post('requests/:id/decision')
  @HttpCode(200)
  @AdminAuth()
  @ApiOperation({ summary: 'Second approver: approve or decline (different admin, own reason + fresh 2FA)' })
  decide(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.decide(admin, id, body, meta, SYSTEM_KINDS);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @AdminAuth()
  @ApiOperation({ summary: 'Requester withdraws their own pending request (reason; audited)' })
  withdraw(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.cancel(admin, id, body, meta, SYSTEM_KINDS);
  }
}
