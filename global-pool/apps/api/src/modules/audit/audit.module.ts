import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { AuditInterceptor } from './audit.interceptor';
import { AuditChainCheckService } from './audit-chain-check.service';
import { AuditService } from './audit.service';

@Global()
@Module({
  providers: [AuditService, AuditChainCheckService, { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
  exports: [AuditService, AuditChainCheckService],
})
export class AuditModule {}
