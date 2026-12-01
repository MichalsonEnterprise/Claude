import { Global, Module } from '@nestjs/common';

import { AffiliatesService } from './affiliates.service';

@Global()
@Module({
  providers: [AffiliatesService],
  exports: [AffiliatesService],
})
export class AffiliatesModule {}
