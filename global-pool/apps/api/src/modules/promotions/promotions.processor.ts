import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import { AppConfig } from '../../config/app-config';
import { TournamentService } from './tournament.service';
import { WelcomeService } from './welcome.service';

export const PROMOTIONS_QUEUE = 'promotions';
export const PROMOTIONS_TICK = 'promotions.tick';

/**
 * Promotions job (every minute, only with JOBS_ENABLED=true): settles ended tournaments from their ranking
 * (idempotent — a second run is a no-op) and completes / expires welcome bonuses that are due. The two halves are
 * isolated: one failing tournament never blocks another, and never skips the welcome sweep (money#7).
 */
@Processor(PROMOTIONS_QUEUE, { autorun: false, concurrency: 1 })
export class PromotionsProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(PromotionsProcessor.name);

  constructor(
    private readonly tournaments: TournamentService,
    private readonly welcome: WelcomeService,
    private readonly config: AppConfig,
    @InjectQueue(PROMOTIONS_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.env.JOBS_ENABLED) return;
    await this.queue.upsertJobScheduler(
      'promotions-tick',
      { every: 60_000 },
      { name: PROMOTIONS_TICK, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    void this.worker.run();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== PROMOTIONS_TICK) return null;
    // money#7: the two halves of the tick are independent. A failing tournament settlement must never skip the welcome-bonus
    // release / expiry sweep (the `finally` runs it whatever happens above, and an error from the settlement still fails the job).
    let settled: string[] = [];
    let distributed: string[] = [];
    let failed: string[] = [];
    let bonuses = 0;
    try {
      ({ settled, distributed, failed } = await this.tournaments.settleDue());
    } finally {
      bonuses = await this.welcome.sweepAll();
    }
    if (settled.length) this.logger.log(`Tournaments settled: ${settled.join(', ')}`);
    if (distributed.length)
      this.logger.log(`Prize distributions finished: ${distributed.join(', ')}`);
    if (failed.length)
      this.logger.error(`Tournaments with a failed step (retried next run): ${failed.join(', ')}`);
    return { settled, distributed, failed, bonusesChecked: bonuses };
  }
}
