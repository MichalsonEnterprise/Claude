import { Body, Controller, Get, Header, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  COMMUNITY_CACHE_CONTROL,
  communityPreferencesSchema,
  leaderboardMeQuerySchema,
  leaderboardQuerySchema,
  winnersQuerySchema,
} from '@gp/shared/community';

import { CurrentUser, ReqMeta, type AuthUser, type RequestMeta } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { PlayerAuth } from '../auth/guards';
import { LeaderboardService } from './leaderboard.service';
import { PreferencesService } from './preferences.service';
import { WinnersService } from './winners.service';

class WinnersQueryDto extends createZodDto(winnersQuerySchema) {}
class LeaderboardQueryDto extends createZodDto(leaderboardQuerySchema) {}
class LeaderboardMeQueryDto extends createZodDto(leaderboardMeQuerySchema) {}
class PreferencesDto extends createZodDto(communityPreferencesSchema) {}

/**
 * Public reads are rate limited per IP (and per route: each feed has its own counter). The default is 240 a minute (fx18, verify4
 * runner#6): at 60 the budget of `GET /community/winners` was used up by ordinary browsing of about 25 pages (the home strips and the
 * Winners Hall each ask for it), the whole-site crawl got 128 `429 RATE_LIMITED`, and a household or an office behind one address
 * shares the budget. The three feeds are read-only, answered from the 20-second server cache and carry no personal data, so a modest
 * rise is the safer choice: `Cache-Control: public, max-age` would delay an opt-out (a player who switches the boards off must vanish on
 * the NEXT request), so the response stays `no-cache` and the limit is what moved. `COMMUNITY_THROTTLE_LIMIT` still overrides it; no
 * WRITE route (`PUT /community/preferences`) is touched, it keeps the global limit.
 */
export const COMMUNITY_THROTTLE_DEFAULT = 240;
const PUBLIC_THROTTLE = {
  default: { limit: () => Number(process.env.COMMUNITY_THROTTLE_LIMIT ?? COMMUNITY_THROTTLE_DEFAULT), ttl: 60_000 },
};

/**
 * Community boards — Winners Hall (PUB-05) and Leaderboard (PUB-06). Read-only: nothing here can create, edit, rank
 * by hand or hide a result, and nothing can change odds, results or balances. Public endpoints return only settled
 * results, never an id or a real name: a player appears only while they have opted in (default off), under a masked
 * name or their chosen handle; everyone else is "Hidden player" (wins) or absent (leaderboard). Short server cache
 * (20 s) whose key carries the opt-in fingerprint, `Cache-Control: no-cache` for shared caches.
 */
@ApiTags('community')
@Controller('community')
export class CommunityController {
  constructor(
    private readonly winners: WinnersService,
    private readonly boards: LeaderboardService,
    private readonly prefs: PreferencesService,
  ) {}

  @Get('winners')
  @Throttle(PUBLIC_THROTTLE)
  @Header('Cache-Control', COMMUNITY_CACHE_CONTROL)
  @ApiOperation({
    summary:
      'PUB-05 (public): settled wins — Global Pool prizes (verify links) and DEMO-credit game wins; filters, sort, pagination; no PII',
  })
  list(@Query() q: WinnersQueryDto) {
    return this.winners.list(q);
  }

  @Get('winners/summary')
  @Throttle(PUBLIC_THROTTLE)
  @Header('Cache-Control', COMMUNITY_CACHE_CONTROL)
  @ApiOperation({
    summary:
      'PUB-05 (public): latest settled round + podium, paid by the last 3 settled rounds, biggest prize this week, prize split, verifiable draws',
  })
  summary() {
    return this.winners.summary();
  }

  @Get('leaderboard')
  @Throttle(PUBLIC_THROTTLE)
  @Header('Cache-Control', COMMUNITY_CACHE_CONTROL)
  @ApiOperation({
    summary:
      'PUB-06 (public): leaderboard of opted-in players by wagered / biggest multiplier / biggest win (DEMO credits) for day, week, month, all time',
  })
  leaderboard(@Query() q: LeaderboardQueryDto) {
    return this.boards.board(q);
  }

  @Get('leaderboard/me')
  @PlayerAuth()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Your own numbers for a board window and your rank when you are on the public board',
  })
  me(@CurrentUser() user: AuthUser, @Query() q: LeaderboardMeQueryDto) {
    return this.boards.me(user, q);
  }

  @Get('preferences')
  @PlayerAuth()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: '"Show me on public boards" — default OFF; how you would appear' })
  preferences(@CurrentUser() user: AuthUser) {
    return this.prefs.get(user);
  }

  @Put('preferences')
  @PlayerAuth()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Opt in / out of the public boards (explicit, audited, effective on the next request; never blocked by a break or self-exclusion)',
  })
  setPreferences(
    @CurrentUser() user: AuthUser,
    @Body() body: PreferencesDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.prefs.set(user, body, meta);
  }
}
