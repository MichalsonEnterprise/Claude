import { Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors';
import { AppConfig } from '../../config/app-config';
import { PrismaService, type Db } from '../../infra/prisma/prisma.service';

/** Default flags (seeded). `real_money.enabled` is informational: REAL_MONEY_ENABLED is a hard env kill switch. */
export const DEFAULT_FLAGS: { key: string; enabled: boolean; description: string }[] = [
  {
    key: 'pool.entries.enabled',
    enabled: true,
    description: 'Players can buy Global Pool entries',
  },
  { key: 'deposits.enabled', enabled: true, description: 'Deposit addresses + watcher (testnet)' },
  { key: 'withdrawals.enabled', enabled: true, description: 'Withdrawal requests (testnet)' },
  {
    key: 'games.simulation.enabled',
    enabled: true,
    description: 'Games run as non-monetary simulations',
  },
  {
    key: 'real_money.enabled',
    enabled: false,
    description: 'Locked off — mirrors REAL_MONEY_ENABLED=false',
  },
];

/** How long a read of the flag table is reused (an approval drops it at once on the instance that applied it). */
const FLAG_CACHE_MS = 15_000;

@Injectable()
export class FeatureFlagsService {
  private cache: { at: number; flags: Map<string, boolean> } | null = null;
  /** Bumped by `invalidate()`: a refresh that started before it must not put its (older) rows back into the cache. */
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  /**
   * `db`: a caller that is INSIDE a database transaction passes the transaction client, so a cache refresh runs on the
   * connection it already holds. Reading through the root client from inside a transaction needs a SECOND pool connection:
   * when the cache expires under a burst, every connection is held by a transaction that waits for another one and the
   * whole burst fails after the pool timeout (verify3 power#0, P2024). The transaction must not itself have written
   * `feature_flags` (no caller does: flags change only in the approval transaction, which invalidates the cache after commit).
   */
  async isEnabled(key: string, db: Db = this.prisma): Promise<boolean> {
    if (key === 'real_money.enabled') return this.config.env.REAL_MONEY_ENABLED;
    const flags = await this.flags(db);
    return flags.get(key) ?? DEFAULT_FLAGS.find((f) => f.key === key)?.enabled ?? false;
  }

  /** Throws SERVICE_UNAVAILABLE when an operational kill switch is off (`db`: see `isEnabled`). */
  async assertEnabled(key: string, what: string, db: Db = this.prisma): Promise<void> {
    if (!(await this.isEnabled(key, db))) {
      throw new AppError('SERVICE_UNAVAILABLE', `${what} is temporarily paused`, { flag: key });
    }
  }

  async list() {
    const rows = await this.prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });
    const keys = new Set(rows.map((r) => r.key));
    return [
      ...rows.map((r) => ({
        key: r.key,
        enabled: r.key === 'real_money.enabled' ? false : r.enabled,
        description: r.description,
      })),
      ...DEFAULT_FLAGS.filter((f) => !keys.has(f.key)),
    ];
  }

  /** Drop the 15 s cache so a flag change (e.g. the dual-approved circuit breaker) applies at once. */
  invalidate(): void {
    this.cache = null;
    this.generation += 1;
  }

  private async flags(db: Db): Promise<Map<string, boolean>> {
    if (this.cache && Date.now() - this.cache.at < FLAG_CACHE_MS) return this.cache.flags;
    const generation = this.generation;
    const rows = await db.featureFlag.findMany();
    const flags = new Map(rows.map((r) => [r.key, r.enabled]));
    if (generation === this.generation) this.cache = { at: Date.now(), flags };
    return flags;
  }
}
