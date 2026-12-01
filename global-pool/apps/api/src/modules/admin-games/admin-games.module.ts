import { Module } from '@nestjs/common';

import { AdminModule } from '../admin/admin.module';
import { GamesModule } from '../games/games.module';
import { AdminGamesSectionController } from './admin-games.controller';
import { CatalogueService } from './catalogue.service';
import { GameConfigAdminService } from './config-admin.service';
import { GameExportsService } from './exports.service';
import { HistoryService } from './history.service';
import { PfService } from './pf.service';
import { RoundsService } from './rounds.service';
import { StatsService } from './stats.service';

/**
 * Admin Games section (ADM-G1…G7): list, versioned dual-approved configuration, status, statistics, round monitoring,
 * history and provably fair logs. Imports the games module for read access to the engine (crash snapshot, bet
 * re-derivation); the games engine reads the configuration in force through the global `GameConfigModule`.
 */
@Module({
  imports: [AdminModule, GamesModule],
  controllers: [AdminGamesSectionController],
  providers: [
    CatalogueService,
    GameConfigAdminService,
    StatsService,
    RoundsService,
    HistoryService,
    PfService,
    GameExportsService,
  ],
})
export class AdminGamesModule {}
