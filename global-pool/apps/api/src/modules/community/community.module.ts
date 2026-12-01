import { Module } from '@nestjs/common';

import { CommunityController } from './community.controller';
import { LeaderboardService } from './leaderboard.service';
import { PreferencesService } from './preferences.service';
import { WinnersService } from './winners.service';

/**
 * Community boards (PUB-05 Winners Hall, PUB-06 Leaderboard): read-only views over settled results with an opt-in
 * privacy setting. Winners = Global Pool settled rounds + settled DEMO-credit game wins; Leaderboard = wagered /
 * biggest multiplier / biggest win of opted-in players. No write path touches a result, odds, a ledger or a balance.
 *
 * It also exports the SINGLE source of a public display name (`PreferencesService.playersOf`) that the Global Pool and Orbit
 * Rush modules import for their own public / broadcast surfaces. It imports no module, so those can import it without a cycle.
 */
@Module({
  controllers: [CommunityController],
  providers: [PreferencesService, WinnersService, LeaderboardService],
  exports: [PreferencesService],
})
export class CommunityModule {}
