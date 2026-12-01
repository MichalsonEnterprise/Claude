import { Body, Controller, Get, Header, HttpCode, Post, Put, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { COMMUNITY_CACHE_CONTROL } from '@gp/shared/community';
import {
  cashbackClaimSchema,
  cashbackOlderQuerySchema,
  missionClaimSchema,
  promoClaimSchema,
  promoPreferencesSchema,
  welcomeForfeitSchema,
  welcomeOptInSchema,
} from '@gp/shared/promotions';
import { z } from 'zod';

import {
  CurrentUser,
  ReqMeta,
  type AuthUser,
  type GpRequest,
  type RequestMeta,
} from '../../common/request';
import { createZodDto } from '../../common/zod';
import { GAMING_POLICY, PlayerAuth } from '../auth/guards';
import { DailyService } from './daily.service';
import { HubService } from './hub.service';
import { RakebackService } from './rakeback.service';
import { TournamentService } from './tournament.service';
import { WelcomeService } from './welcome.service';

class ClaimDto extends createZodDto(promoClaimSchema) {}
class MissionClaimDto extends createZodDto(missionClaimSchema) {}
class CashbackClaimDto extends createZodDto(cashbackClaimSchema) {}
class WelcomeOptInDto extends createZodDto(welcomeOptInSchema) {}
class WelcomeForfeitDto extends createZodDto(welcomeForfeitSchema) {}
class PreferencesDto extends createZodDto(promoPreferencesSchema) {}
class CashbackOlderQueryDto extends createZodDto(cashbackOlderQuerySchema) {}
class WeekQueryDto extends createZodDto(
  z.object({
    week: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
) {}
class ClaimsQueryDto extends createZodDto(
  z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
) {}

/**
 * Promotions (PROMO-01…05) — DEMO credits only, no cash value: never the USDT ledger, wallet, pool or fee tables.
 * Reading pages needs a signed-in, onboarded player (locked states are explained by `eligibility`); every CLAIM uses
 * GAMING_POLICY (permitted region, not on a break / self-excluded, no gaming hold) and takes an idempotency key.
 * Published terms live in `@gp/shared/promotions`. There is no admin route that edits a ranking, a prize or a balance.
 */
@ApiTags('promotions (DEMO credits)')
@Controller('promotions')
export class PromotionsController {
  constructor(
    private readonly hub: HubService,
    private readonly daily: DailyService,
    private readonly rakeback: RakebackService,
    private readonly tournament: TournamentService,
    private readonly welcome: WelcomeService,
  ) {}

  // ── hub ──────────────────────────────────────────────────────────────────────────────────────

  @Get('summary')
  @PlayerAuth()
  @ApiOperation({
    summary: 'PROMO-01: what is claimable now + every offer’s status (DEMO credits)',
  })
  summary(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.hub.summary(user, req);
  }

  @Get('claims')
  @PlayerAuth()
  @ApiOperation({
    summary: 'Your promotion payouts (daily, missions, rakeback, cashback, prizes), newest first',
  })
  claims(@CurrentUser() user: AuthUser, @Query() q: ClaimsQueryDto) {
    return this.hub.claims(user.id, q.limit);
  }

  // ── daily rewards + missions ────────────────────────────────────────────────────────────────

  @Get('daily')
  @PlayerAuth()
  @ApiOperation({
    summary: 'PROMO-02: 7-day streak, weekly missions (progress from settled bets), recent payouts',
  })
  getDaily(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.daily.view(user, req);
  }

  @Post('daily/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({
    summary: 'Claim today’s reward — once per UTC day (idempotent; not during a break)',
  })
  claimDaily(@CurrentUser() user: AuthUser, @ReqMeta() meta: RequestMeta, @Body() body: ClaimDto) {
    return this.daily.claimDaily(user, body.idempotencyKey, meta);
  }

  @Post('missions/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({ summary: 'Claim a completed weekly mission — once per week (idempotent)' })
  claimMission(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: MissionClaimDto,
  ) {
    return this.daily.claimMission(user, body.missionKey, body.idempotencyKey, meta);
  }

  // ── rakeback + cashback ────────────────────────────────────────────────────────────────────

  @Get('rakeback')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'PROMO-03: rakeback (5 % of the published house edge on settled wagers) + weekly cashback (10 % of net losses)',
  })
  getRakeback(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.rakeback.view(user, req);
  }

  @Post('rakeback/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({ summary: 'Claim the rakeback accrued since the last claim (idempotent)' })
  claimRakeback(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: ClaimDto,
  ) {
    return this.rakeback.claimRakeback(user, body.idempotencyKey, meta);
  }

  @Get('cashback/older')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'Claimable cashback weeks older than the 4-week table (cashback never expires): newest first, one bounded page at a time',
  })
  getOlderCashback(@CurrentUser() user: AuthUser, @Query() q: CashbackOlderQueryDto) {
    return this.rakeback.olderWeeks(user.id, q.before, q.limit);
  }

  @Post('cashback/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({
    summary: 'Claim the cashback of a finished week (from Monday 10:00 UTC; idempotent)',
  })
  claimCashback(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: CashbackClaimDto,
  ) {
    return this.rakeback.claimCashback(user, body.week, body.idempotencyKey, meta);
  }

  // ── tournament ─────────────────────────────────────────────────────────────────────────────

  @Get('tournament')
  // names are resolved per request (opt-in, style, active account): a shared cache must revalidate (the ETag stays) — the same
  // directive as the community boards (verify3 privacy#6)
  @Header('Cache-Control', COMMUNITY_CACHE_CONTROL)
  @ApiOperation({
    summary:
      'PROMO-04 (public): the weekly tournament, prize tiers and the leaderboard — only players who opted in show a handle',
  })
  getTournament(@Query() q: WeekQueryDto) {
    return this.tournament.view(q.week);
  }

  @Get('tournament/me')
  @PlayerAuth()
  @ApiOperation({
    summary: 'Your own standing in the tournament (rank, points, prize now, held prizes)',
  })
  getTournamentMe(@CurrentUser() user: AuthUser, @Query() q: WeekQueryDto, @Req() req: GpRequest) {
    return this.tournament.me(user, q.week, req);
  }

  @Post('tournament/claim')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({
    summary:
      'Credit tournament prizes that were held (break, self-exclusion, restriction, region) once you can receive them (idempotent)',
  })
  claimTournament(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: ClaimDto,
  ) {
    return this.tournament.claimHeld(user, body.idempotencyKey, meta);
  }

  @Get('preferences')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'Read-only mirror of the one public-boards setting (OFF by default; managed in Account → Notifications)',
  })
  getPreferences(@CurrentUser() user: AuthUser) {
    return this.tournament.preferences(user.id);
  }

  @Put('preferences')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'Alias of the public-boards opt-in (Winners Hall, leaderboard, tournament board): writes the community setting, audited',
  })
  setPreferences(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: PreferencesDto,
  ) {
    return this.tournament.setPreferences(user, body.leaderboardPublic, meta);
  }

  // ── welcome offer ──────────────────────────────────────────────────────────────────────────

  @Get('welcome')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'PROMO-05: the welcome offer, key terms, bonus balance (apart from the play balance) and wagering progress',
  })
  getWelcome(@CurrentUser() user: AuthUser, @Req() req: GpRequest) {
    return this.welcome.view(user, req);
  }

  @Post('welcome/opt-in')
  @HttpCode(200)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({
    summary: 'Opt in to the welcome offer: explicit consent (never pre-ticked) + terms version',
  })
  optIn(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: WelcomeOptInDto,
  ) {
    return this.welcome.optIn(user, body, meta);
  }

  @Post('welcome/forfeit')
  @HttpCode(200)
  @PlayerAuth()
  @ApiOperation({
    summary: 'Forfeit the active bonus — removes only the bonus, never the play balance',
  })
  forfeit(
    @CurrentUser() user: AuthUser,
    @ReqMeta() meta: RequestMeta,
    @Body() body: WelcomeForfeitDto,
  ) {
    return this.welcome.forfeit(user, body.idempotencyKey, meta);
  }
}
