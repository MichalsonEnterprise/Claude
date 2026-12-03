import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MAX_ENTRIES_PER_PURCHASE, MIN_ENTRIES_PER_PURCHASE } from '@gp/shared/fees';
import { enterRoundSchema, paginationQuerySchema } from '@gp/shared/schemas';
import { z } from 'zod';

import { notFound } from '../../common/errors';
import { CurrentUser, type AuthUser } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { GAMING_POLICY, PlayerAuth } from '../auth/guards';
import { OptionalViewer, ViewerAwareRead } from '../community/viewer';
import { EntriesService } from './entries.service';
import { EntryHistoryService } from './entry-history.service';
import { MAX_ROUND_NUMBER, RoundNumberPipe } from './round-number.pipe';
import { RoundsService } from './rounds.service';

class EnterRoundDto extends createZodDto(enterRoundSchema.omit({ roundId: true })) {}
class PaginationDto extends createZodDto(paginationQuerySchema) {}
const HISTORY_STATUSES = ['closed', 'drawing', 'settled', 'cancelled'] as const;
/** GET /pool/rounds filters (additive): ?status=settled,cancelled&number=1245 */
class RoundHistoryDto extends createZodDto(
  paginationQuerySchema.extend({
    status: z
      .string()
      .optional()
      .transform((v) =>
        v
          ? v
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      )
      .pipe(z.array(z.enum(HISTORY_STATUSES))),
    number: z.coerce.number().int().min(1).max(MAX_ROUND_NUMBER).optional(),
  }),
) {}
class QuoteDto extends createZodDto(
  z.object({
    entries: z.coerce.number().int().min(MIN_ENTRIES_PER_PURCHASE).max(MAX_ENTRIES_PER_PURCHASE),
  }),
) {}
class LimitDto extends createZodDto(
  z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }),
) {}

@ApiTags('pool')
@Controller('pool')
export class PoolController {
  constructor(
    private readonly rounds: RoundsService,
    private readonly entries: EntriesService,
    private readonly entryHistory: EntryHistoryService,
  ) {}

  @Get('rounds/current')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Current round (open → next scheduled → latest) with pool, thresholds and prize table; winners named only when they opted in (`hidden`, `mine`)',
  })
  async current(@OptionalViewer() viewer: AuthUser | null) {
    const round = await this.rounds.current();
    if (!round) throw notFound('Round');
    return this.rounds.publicView(round, viewer);
  }

  @Get('rounds')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Round history (closed, drawing, settled, cancelled); winners named only when they opted in (`hidden`, `mine`)',
  })
  history(@Query() query: RoundHistoryDto, @OptionalViewer() viewer: AuthUser | null) {
    return this.rounds.publicHistory(
      { page: query.page, pageSize: query.pageSize },
      { statuses: query.status, number: query.number },
      viewer,
    );
  }

  @Get('me/entries')
  @PlayerAuth()
  @ApiOperation({
    summary:
      'Your entry history: one row per purchase (entries + separate platform fee) with its result, plus lifetime summary',
  })
  myEntryHistory(@CurrentUser() user: AuthUser, @Query() query: PaginationDto) {
    return this.entryHistory.history(user.id, query);
  }

  @Get('quote')
  @ApiOperation({
    summary: 'Entry quote: n × 10.00 + platform fee n × 0.05 (separate line) + network fee 0.00',
  })
  quote(@Query() query: QuoteDto) {
    return this.entries.quote(query.entries);
  }

  @Get('winners')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Recent winners; a winner is named only when they opted in to the public boards (`handle: null, hidden: true` otherwise)',
  })
  winners(@Query() query: LimitDto, @OptionalViewer() viewer: AuthUser | null) {
    return this.rounds.recentWinners(query.limit, viewer);
  }

  @Get('rounds/:number')
  @ViewerAwareRead()
  @ApiOperation({
    summary: 'Round by public number (e.g. 1248); winners named only when they opted in',
  })
  async byNumber(
    @Param('number', RoundNumberPipe) number: number,
    @OptionalViewer() viewer: AuthUser | null,
  ) {
    return this.rounds.publicView(await this.rounds.byNumber(number), viewer);
  }

  @Get('rounds/:number/verify')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Verification bundle: VRF word, algorithm, recomputed winners vs stored winners (by entry code; named only when they opted in)',
  })
  verify(
    @Param('number', RoundNumberPipe) number: number,
    @OptionalViewer() viewer: AuthUser | null,
  ) {
    return this.rounds.verification(number, viewer);
  }

  @Get('rounds/:number/feed')
  @ViewerAwareRead()
  @ApiOperation({
    summary:
      'Latest entry purchases in a round; a buyer is named only when they opted in (amounts and times stay public)',
  })
  async feed(
    @Param('number', RoundNumberPipe) number: number,
    @Query() query: LimitDto,
    @OptionalViewer() viewer: AuthUser | null,
  ) {
    const round = await this.rounds.byNumber(number);
    return this.rounds.publicFeed(round.id, query.limit, viewer);
  }

  @Post('rounds/:roundId/entries')
  @HttpCode(201)
  @PlayerAuth(GAMING_POLICY)
  @ApiOperation({
    summary:
      'Buy entries (idempotent): RG limits, balance check, AVAILABLE → POOL + FEES in one DB transaction',
  })
  enter(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Body() body: EnterRoundDto,
  ) {
    return this.entries.enter(user, roundId, body.entries, body.idempotencyKey);
  }

  @Get('rounds/:roundId/my-entries')
  @PlayerAuth()
  @ApiOperation({ summary: 'Your entries in a round + odds disclosure' })
  myEntries(@CurrentUser() user: AuthUser, @Param('roundId', ParseUUIDPipe) roundId: string) {
    return this.rounds.myEntries(user.id, roundId);
  }
}
