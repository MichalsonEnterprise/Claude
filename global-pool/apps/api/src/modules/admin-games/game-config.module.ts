import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { GameConfigService } from './game-config.service';
import { GameRegionGuard } from './game-region.guard';

/**
 * Read side of the admin game configuration (limits in force, status, switched-off regions). Global so the games engine
 * can ask it before it accepts a new bet without importing the admin module (which itself imports the games module).
 */
@Global()
@Module({
  providers: [GameConfigService, { provide: APP_GUARD, useClass: GameRegionGuard }],
  exports: [GameConfigService],
})
export class GameConfigModule {}
