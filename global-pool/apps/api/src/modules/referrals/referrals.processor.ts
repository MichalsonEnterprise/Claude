import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import { AppConfig } from '../../config/app-config';
import { ReferralAccrualService } from './referral-accrual.service';

export const REFERRALS_QUEUE = 'referrals';
export const REFERRALS_TICK = 'referrals.accrue';

/**
 * Referral accrual job (every minute, only with JOBS_ENABLED=true): qualifies invitees that completed KYC and books the
 * commission of newly settled rounds. Idempotent — a second run, or the lazy accrual of a page read, is a no-op.
 */
@Processor(REFERRALS_QUEUE, { autorun: false, concurrency: 1 })
export class ReferralsProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReferralsProcessor.name);

  constructor(
    private readonly accrual: ReferralAccrualService,
    private readonly config: AppConfig,
    @InjectQueue(REFERRALS_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.env.JOBS_ENABLED) return;
    await this.queue.upsertJobScheduler(
      'referrals-accrue',
      { every: 60_000 },
      { name: REFERRALS_TICK, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    void this.worker.run();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== REFERRALS_TICK) return null;
    const result = await this.accrual.accrue();
    if (result.accrued || result.skipped)
      this.logger.log(`Referral accrual: ${JSON.stringify(result)}`);
    return result;
  }
}
