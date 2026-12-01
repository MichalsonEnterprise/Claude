import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import { AppConfig } from '../../config/app-config';
import { VipPointsService } from './vip-points.service';

export const VIP_QUEUE = 'vip';
export const VIP_TICK = 'vip.tick';

/**
 * VIP job (every minute, only with JOBS_ENABLED=true): turns the bets that settled recently into status points so `/me`
 * and the dashboard are fresh within a minute. Idempotent — every VIP page also syncs on read, so this only keeps the
 * projection warm; it never decides anything the ledger does not.
 */
@Processor(VIP_QUEUE, { autorun: false, concurrency: 1 })
export class VipProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(VipProcessor.name);

  constructor(
    private readonly points: VipPointsService,
    private readonly config: AppConfig,
    @InjectQueue(VIP_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.env.JOBS_ENABLED) return;
    await this.queue.upsertJobScheduler(
      'vip-tick',
      { every: 60_000 },
      { name: VIP_TICK, opts: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    void this.worker.run();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== VIP_TICK) return null;
    const synced = await this.points.syncRecentPlayers();
    if (synced > 0) this.logger.debug(`VIP points synced for ${synced} player(s)`);
    return { synced };
  }
}
