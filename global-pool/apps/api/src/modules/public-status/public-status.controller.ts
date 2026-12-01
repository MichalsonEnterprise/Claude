import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import type { GpRequest } from '../../common/request';
import { createZodDto } from '../../common/zod';
import { contactMessageSchema } from './contact.dto';
import { ContactService } from './contact.service';
import { PublicStatusService } from './public-status.service';
import { RestrictedCountriesService } from './restricted-countries.service';

class ContactMessageDto extends createZodDto(contactMessageSchema) {}

/**
 * Public, unauthenticated information endpoints (status page, restricted countries, contact form). Everything is
 * read-only except the contact message, which only stores a row — no endpoint here can change a setting, flag,
 * balance, round or result.
 */
@ApiTags('public')
@Controller('public')
export class PublicStatusController {
  constructor(
    private readonly status: PublicStatusService,
    private readonly restricted: RestrictedCountriesService,
    private readonly contact: ContactService,
  ) {}

  @Get('status')
  @ApiOperation({
    summary:
      'Platform status: components (web, api, chain RPC lag, VRF, pool / deposits / withdrawals / games controls), maintenance flag, banners and incidents',
  })
  getStatus() {
    return this.status.snapshot();
  }

  @Get('restricted-countries')
  @ApiOperation({
    summary:
      'Countries blocked by the server (geo_rules + the default list) — the same decision applied to every gaming / deposit request',
  })
  restrictedCountries() {
    return this.restricted.list();
  }

  @Post('contact')
  @HttpCode(201)
  @Throttle({
    default: { limit: () => Number(process.env.CONTACT_THROTTLE_LIMIT ?? 5), ttl: 60_000 },
  })
  @ApiOperation({
    summary:
      'Public contact form (DEMO: the message is stored, nobody reads it). Rate-limited; idempotent per idempotencyKey',
  })
  sendContact(@Body() body: ContactMessageDto, @Req() req: GpRequest) {
    return this.contact.submit(body, req.ip ?? null);
  }
}
