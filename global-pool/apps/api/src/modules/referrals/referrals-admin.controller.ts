import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { FRAUD_STATUSES } from '@gp/shared/referrals';
import { paginationQuerySchema } from '@gp/shared/schemas';

import { createZodDto } from '../../common/zod';
import { AdminAuth, RequirePermissions } from '../admin/admin.guards';
import { ReferralFraudService } from './referral-fraud.service';
import { z } from 'zod';

class FlagsQueryDto extends createZodDto(
  paginationQuerySchema.extend({ status: z.enum(FRAUD_STATUSES).optional() }),
) {}

/**
 * Admin review of referral fraud flags (read-only): self-referral, shared wallet / network address, sign-up clusters and
 * duplicate devices recorded by the rules at attribution. Deciding on a flag (four-eyes) is built in the admin wave.
 */
@ApiTags('admin · referrals')
@AdminAuth()
@Controller('admin/referrals')
export class ReferralsAdminController {
  constructor(private readonly fraud: ReferralFraudService) {}

  @Get('fraud-flags')
  @RequirePermissions('affiliates.read')
  @ApiOperation({
    summary: 'Referral fraud flags awaiting review (rule, severity, masked parties; read-only)',
  })
  flags(@Query() q: FlagsQueryDto) {
    return this.fraud.list(q);
  }
}
