import { Module } from '@nestjs/common';

import { AdminComplianceModule } from '../admin-compliance/admin-compliance.module';
import { AdminModule } from '../admin/admin.module';
import { PublicStatusModule } from '../public-status/public-status.module';
import { AdminSystemController } from './admin-system.controller';
import { ApiSettingsService } from './api-settings.service';
import { SecurityService } from './security.service';
import { SystemConfigService } from './system-config.service';

/**
 * Admin › System S4…S6 (key adm-compliance): API settings (read-only + four-eyes proposals), security, and the admin
 * side of the system settings / incident store (written only through the public-status module's audited services).
 */
@Module({
  imports: [AdminModule, AdminComplianceModule, PublicStatusModule],
  controllers: [AdminSystemController],
  providers: [ApiSettingsService, SecurityService, SystemConfigService],
})
export class AdminSystemModule {}
