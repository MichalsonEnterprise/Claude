import { Module } from '@nestjs/common';

import { AdminModule } from '../admin/admin.module';
import { AdminComplianceExtraController } from './admin-compliance.controller';
import { AnyOfPermissionGuard } from './any-permission.guard';
import { CasesService } from './cases.service';
import { ChangeRequestsService } from './change-requests.service';
import { ExclusionsService } from './exclusions.service';
import { GeoRulesService } from './geo-rules.service';
import { RgReportsService } from './rg-reports.service';
import { DemoListAdapter, SANCTIONS_PROVIDER } from './sanctions.provider';
import { SanctionsService } from './sanctions.service';

/**
 * Admin › Compliance C3…C7 (key adm-compliance). Uses the admin guards of AdminModule; audit, security (TOTP),
 * compliance (GeoService) and Prisma are global. `ChangeRequestsService` is exported: the admin-system module reuses it
 * for its four-eyes requests (maintenance mode, feature flags, API-setting proposals).
 */
@Module({
  imports: [AdminModule],
  controllers: [AdminComplianceExtraController],
  providers: [
    AnyOfPermissionGuard,
    ChangeRequestsService,
    CasesService,
    SanctionsService,
    GeoRulesService,
    ExclusionsService,
    RgReportsService,
    { provide: SANCTIONS_PROVIDER, useClass: DemoListAdapter },
  ],
  exports: [ChangeRequestsService],
})
export class AdminComplianceModule {}
