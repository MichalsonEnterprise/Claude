import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminChainEventsQuerySchema,
  adminChainFailuresQuerySchema,
  adminChainGasQuerySchema,
  adminChainTransactionsQuerySchema,
  chainAddressChangeRequestSchema,
  chainBroadcastRetryRequestSchema,
  chainChangeCancelSchema,
  chainChangeDecisionSchema,
  chainExportSchema,
} from '@gp/shared/schemas';

import { notFound } from '../../common/errors';
import { CurrentAdmin, ReqMeta, type AuthAdmin, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { PermissionsGuard, RequirePermissions } from '../admin/admin.guards';
import { AdminChainActivityService } from './admin-chain-activity.service';
import { AdminChainChangesService } from './admin-chain-changes.service';
import { AdminChainReadService } from './admin-chain-read.service';
import { ChainAdminAuth } from './chain-guards';
import { ChainExportService } from './chain-export.service';

class TransactionsQueryDto extends createZodDto(adminChainTransactionsQuerySchema) {}
class EventsQueryDto extends createZodDto(adminChainEventsQuerySchema) {}
class FailuresQueryDto extends createZodDto(adminChainFailuresQuerySchema) {}
class GasQueryDto extends createZodDto(adminChainGasQuerySchema) {}
class AddressChangeDto extends createZodDto(chainAddressChangeRequestSchema) {}
class RetryDto extends createZodDto(chainBroadcastRetryRequestSchema) {}
class DecisionDto extends createZodDto(chainChangeDecisionSchema) {}
class CancelDto extends createZodDto(chainChangeCancelSchema) {}
class ExportDto extends createZodDto(chainExportSchema) {}

/**
 * Blockchain management (ADM-B1…B8). Read endpoints show what the platform recorded about the chain and say where
 * each value comes from; the only writes are two audited four-eyes REQUESTS (an address-change proposal, and a retry
 * of ONE stuck withdrawal through the existing broadcaster). There is no endpoint that sends a transfer, moves or
 * adjusts a balance, edits a ledger row or a result, or accepts / returns a private key — such paths answer 404.
 */
@ApiTags('admin · blockchain')
@ChainAdminAuth()
@Controller('admin/blockchain')
export class AdminChainController {
  constructor(
    private readonly read: AdminChainReadService,
    private readonly activity: AdminChainActivityService,
    private readonly changes: AdminChainChangesService,
    private readonly exporter: ChainExportService,
  ) {}

  @Get('networks')
  @ApiOperation({ summary: 'ADM-B1 supported networks: RPC state, confirmations, modes, limits' })
  networks(@CurrentAdmin() admin: AuthAdmin) {
    return this.read.networks(admin);
  }

  @Get('contracts')
  @ApiOperation({
    summary: 'ADM-B2 smart contracts: GlobalPoolRounds status, ABI, VRF v2.5 settings (read-only)',
  })
  contracts() {
    return this.read.contracts();
  }

  @Get('addresses')
  @ApiOperation({ summary: 'ADM-B3 address book (read-only) + change proposals' })
  addresses(@CurrentAdmin() admin: AuthAdmin) {
    return this.read.addresses(admin);
  }

  @Post('address-changes')
  @HttpCode(201)
  @ApiOperation({
    summary:
      'PROPOSE an address change (reason + fresh 2FA; creates a four-eyes request — nothing changes by itself)',
  })
  proposeAddress(
    @CurrentAdmin() admin: AuthAdmin,
    @Body() body: AddressChangeDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.requestAddressChange(admin, body, meta);
  }

  @Get('changes')
  @ApiOperation({ summary: 'Change / retry requests (newest first)' })
  listChanges(@CurrentAdmin() admin: AuthAdmin) {
    return this.changes.list(admin, { take: 50 }).then((items) => ({ items }));
  }

  @Post('changes/:id/decision')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Second approver: approve or decline (different person + different role, own reason + fresh 2FA). Approving an address change only records the decision.',
  })
  decide(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.decide(admin, id, body, meta);
  }

  @Post('changes/:id/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Requester withdraws their own pending request (reason; audited)' })
  withdraw(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.cancel(admin, id, body, meta);
  }

  @Get('transactions')
  @ApiOperation({ summary: 'ADM-B4 transfers (deposits, withdrawals, round steps) with filters' })
  transactions(@Query() query: TransactionsQueryDto) {
    return this.activity.transactions(query);
  }

  @Get('transactions/:kind/:id')
  @ApiOperation({ summary: 'ADM-B4 transfer detail (timeline, fields, outbox, links)' })
  transaction(@Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.activity.transactionDetail(kind, id);
  }

  @Get('events')
  @ApiOperation({ summary: 'ADM-B5 recorded contract events + token transfers' })
  events(@Query() query: EventsQueryDto) {
    return this.activity.events(query);
  }

  @Get('events/:source/:id')
  @ApiOperation({ summary: 'ADM-B5 decoded event detail' })
  event(@Param('source') source: string, @Param('id', ParseUUIDPipe) id: string) {
    if (!['round_op', 'randomness', 'deposit', 'withdrawal'].includes(source))
      throw notFound('Event');
    return this.activity.eventDetail(`${source}:${id}`);
  }

  @Get('health')
  @ApiOperation({
    summary: 'ADM-B6 network health: RPC, watcher lag, confirmation time, throughput, incidents',
  })
  health() {
    return this.read.health();
  }

  @Get('failures')
  @ApiOperation({
    summary:
      'ADM-B7 failed / stuck transactions (needs action · handled by the system · retry requests)',
  })
  failures(@CurrentAdmin() admin: AuthAdmin, @Query() query: FailuresQueryDto) {
    return this.activity.failures(admin, query);
  }

  @Post('failures/:withdrawalId/retry-requests')
  @HttpCode(201)
  @ApiOperation({
    summary:
      'Ask for ONE stuck withdrawal to go through the existing broadcaster again (reason + fresh 2FA; four-eyes). Amount and destination cannot be edited.',
  })
  requestRetry(
    @CurrentAdmin() admin: AuthAdmin,
    @Param('withdrawalId', ParseUUIDPipe) withdrawalId: string,
    @Body() body: RetryDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.changes.requestRetry(admin, withdrawalId, body, meta);
  }

  @Get('gas')
  @ApiOperation({ summary: 'ADM-B8 gas statistics from recorded transaction receipts' })
  gas(@Query() query: GasQueryDto) {
    return this.activity.gas(query);
  }

  @Post('exports')
  @HttpCode(201)
  @UseGuards(PermissionsGuard)
  @RequirePermissions('reports.export')
  @ApiOperation({
    summary:
      'Export the address book or the recorded chain events as CSV (chain read access + reports.export; reason; watermark; SHA-256; formula guard; one audit row). Public addresses and event rows only — never a key or a secret.',
  })
  exportData(
    @CurrentAdmin() admin: AuthAdmin,
    @Body() body: ExportDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.exporter.export(admin, body, meta);
  }
}
