import { Module } from '@nestjs/common';

import { AdminModule } from '../admin/admin.module';
import { PublicStatusModule } from '../public-status/public-status.module';
import { WithdrawalsModule } from '../withdrawals/withdrawals.module';
import { AddressBookService } from './address-book.service';
import { AdminChainActivityService } from './admin-chain-activity.service';
import { AdminChainChangesService } from './admin-chain-changes.service';
import { AdminChainReadService } from './admin-chain-read.service';
import { AdminChainController } from './admin-chain.controller';
import { ChainExportService } from './chain-export.service';
import { AnyPermissionGuard } from './chain-guards';
import { ChainStateService } from './chain-state.service';

/**
 * Admin › Blockchain management (ADM-B1…B8). Uses the admin bearer guard exported by AdminModule, the platform health
 * probe (PublicStatusModule) and the existing withdrawal broadcaster (WithdrawalsModule); BlockchainModule, audit,
 * security (TOTP) and Prisma are global.
 */
@Module({
  imports: [AdminModule, PublicStatusModule, WithdrawalsModule],
  controllers: [AdminChainController],
  providers: [
    AnyPermissionGuard,
    AddressBookService,
    ChainStateService,
    AdminChainChangesService,
    AdminChainReadService,
    AdminChainActivityService,
    ChainExportService,
  ],
})
export class AdminChainModule {}
