import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  enabledChainKeySchema,
  paginationQuerySchema,
  positiveUsdtAmountSchema,
  withdrawalPrecheckQuerySchema,
  withdrawalRequestSchema,
} from '@gp/shared/schemas';
import { z } from 'zod';

import { DemoOnly } from '../../common/demo-only.guard';
import { CurrentUser, type AuthUser } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { AuditService } from '../audit/audit.service';
import {
  PlayerAuth,
  PlayerPolicy,
  WITHDRAWAL_POLICY,
  type PlayerPolicyOptions,
} from '../auth/guards';
import { STEP_UP_HEADER } from '../security/step-up.service';
import { WithdrawalPrecheckService } from './withdrawal-precheck.service';
import { WithdrawalsService } from './withdrawals.service';

class WithdrawalRequestDto extends createZodDto(withdrawalRequestSchema) {}
class QuoteQueryDto extends createZodDto(
  z.object({ amount: positiveUsdtAmountSchema, network: enabledChainKeySchema }),
) {}
class PaginationDto extends createZodDto(paginationQuerySchema) {}
class PrecheckQueryDto extends createZodDto(withdrawalPrecheckQuerySchema) {}

/**
 * The player's own withdrawal history (list, by id, by reference) is read-only and scoped to the caller, so it stays
 * available while a `withdrawals_frozen` hold is on the account (P4-Q19a): a frozen player must still be able to see
 * the status of what they requested before the hold. Only the routes that quote, pre-check, request or cancel a
 * withdrawal carry `WITHDRAWAL_POLICY` (the hold) — each is marked `@PlayerPolicy(WITHDRAWAL_POLICY)` below.
 */
const WITHDRAWAL_READ_POLICY: PlayerPolicyOptions = { onboarded: true };

@ApiTags('withdrawals')
@PlayerAuth(WITHDRAWAL_READ_POLICY)
@Controller('withdrawals')
export class WithdrawalsController {
  constructor(
    private readonly withdrawals: WithdrawalsService,
    private readonly audit: AuditService,
    private readonly prechecks: WithdrawalPrecheckService,
  ) {}

  @Get('quote')
  @PlayerPolicy(WITHDRAWAL_POLICY)
  @ApiOperation({
    summary: 'Fee breakdown: network fee (deducted), platform fee 0.00, you receive',
  })
  quote(@Query() query: QuoteQueryDto) {
    return this.withdrawals.quote(query.amount, query.network);
  }

  @Get('precheck')
  @PlayerPolicy(WITHDRAWAL_POLICY)
  @ApiOperation({
    summary:
      'Read-only risk validation before 2FA: KYC, limits, balance, account security, AML preview, address risk, network',
  })
  precheck(@CurrentUser() user: AuthUser, @Query() query: PrecheckQueryDto) {
    return this.prechecks.precheck(user, query);
  }

  @Get('ref/:reference')
  @ApiOperation({
    summary:
      'One withdrawal by its reference (WD-20931) with its screening checks (read-only; also available while withdrawals are frozen)',
  })
  byReference(@CurrentUser() user: AuthUser, @Param('reference') reference: string) {
    return this.prechecks.byReference(user.id, reference);
  }

  @Post()
  @HttpCode(201)
  @PlayerPolicy(WITHDRAWAL_POLICY)
  @ApiHeader({
    name: STEP_UP_HEADER,
    required: false,
    description: 'Step-up token (purpose withdrawal) — or send totpCode',
  })
  @ApiOperation({
    summary:
      'Request a withdrawal (idempotent): step-up 2FA, KYC daily limit, AVAILABLE → LOCKED, risk/AML screening',
  })
  async request(
    @CurrentUser() user: AuthUser,
    @Body() body: WithdrawalRequestDto,
    @Headers(STEP_UP_HEADER) stepUpToken?: string,
  ) {
    const result = await this.withdrawals.request(user, body, stepUpToken ?? null);
    if (!result.replayed) {
      await this.audit.record({
        actorType: 'user',
        actorId: user.id,
        actorLabel: user.handle,
        action: 'withdrawal.requested',
        targetType: 'withdrawal',
        targetId: result.id,
        metadata: {
          reference: result.reference,
          amount: result.amount,
          network: result.network,
          status: result.status,
        },
      });
    }
    return result;
  }

  @Get()
  @ApiOperation({
    summary: 'Your withdrawals (read-only; also available while withdrawals are frozen)',
  })
  list(@CurrentUser() user: AuthUser, @Query() query: PaginationDto) {
    return this.withdrawals.list(user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One of your withdrawals (read-only; also available while withdrawals are frozen)',
  })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.get(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @PlayerPolicy(WITHDRAWAL_POLICY)
  @ApiOperation({ summary: 'Cancel before sending — funds return to Available' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.cancel(user, id);
  }
}

@DemoOnly()
@PlayerAuth(WITHDRAWAL_POLICY)
@Controller('dev/withdrawals')
export class DevWithdrawalsController {
  constructor(private readonly withdrawals: WithdrawalsService) {}

  @Post(':id/simulate-confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'DEMO only: simulate broadcast + on-chain confirmation of a QUEUED withdrawal',
  })
  simulate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.simulateConfirm(user.id, id);
  }
}
