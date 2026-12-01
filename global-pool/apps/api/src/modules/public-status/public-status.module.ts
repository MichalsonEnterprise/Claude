import { Module } from '@nestjs/common';

import { ContactService } from './contact.service';
import { PublicStatusController } from './public-status.controller';
import { PublicStatusService } from './public-status.service';
import { RestrictedCountriesService } from './restricted-countries.service';
import { SystemSettingsService } from './system-settings.service';

/**
 * Public status, restricted countries and contact (key public-b). `SystemSettingsService` is exported so the admin
 * system / compliance module can use its audited `put()` later; nothing in this module writes settings.
 */
@Module({
  controllers: [PublicStatusController],
  providers: [
    PublicStatusService,
    RestrictedCountriesService,
    ContactService,
    SystemSettingsService,
  ],
  exports: [SystemSettingsService, PublicStatusService],
})
export class PublicStatusModule {}
