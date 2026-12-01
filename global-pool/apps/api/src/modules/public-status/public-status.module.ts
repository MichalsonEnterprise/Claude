import { Module } from '@nestjs/common';

import { ContactService } from './contact.service';
import { PlatformIncidentsService } from './platform-incidents.service';
import { PublicStatusController } from './public-status.controller';
import { PublicStatusService } from './public-status.service';
import { RestrictedCountriesService } from './restricted-countries.service';
import { SystemSettingsService } from './system-settings.service';

/**
 * Public status, restricted countries and contact (key public-b). `SystemSettingsService` and
 * `PlatformIncidentsService` are the ONLY writers of `system_settings` / `platform_incidents`: each writes its own
 * hash-chained audit row inside the same transaction (AuditModule is global). The admin-system module calls them
 * behind RBAC + reason + MFA; nothing in this module exposes a write over HTTP.
 */
@Module({
  controllers: [PublicStatusController],
  providers: [
    PublicStatusService,
    RestrictedCountriesService,
    ContactService,
    SystemSettingsService,
    PlatformIncidentsService,
  ],
  exports: [SystemSettingsService, PlatformIncidentsService, PublicStatusService],
})
export class PublicStatusModule {}
