import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

import { withUtcSession } from './connection-url';
import { assertUtcTimezone } from './timezone-guard';

/** Interactive-transaction client (what `prisma.$transaction(async (tx) => …)` hands you). */
export type Tx = Prisma.TransactionClient;
/** Either the root client or a transaction client — services accept both so they compose inside one DB tx. */
export type Db = PrismaClient | Tx;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      // every connection starts in UTC (money#4): windowed amounts compare UTC instants with `timestamp` columns
      datasourceUrl: withUtcSession(process.env.DATABASE_URL),
      log: [
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    // refuse to boot on a non-UTC session (verify2 money#4): the message names the fix
    try {
      await assertUtcTimezone(this);
    } catch (err) {
      await this.$disconnect();
      this.logger.error(err instanceof Error ? err.message : String(err));
      throw err;
    }
    this.logger.log('Connected to PostgreSQL (session time zone UTC)');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Run `fn` in a SERIALIZABLE-safe interactive transaction with sane defaults for financial writes.
   * (Isolation: READ COMMITTED + explicit row locks — see LedgerService.lockAccounts.)
   */
  tx<T>(fn: (tx: Tx) => Promise<T>, options: { timeoutMs?: number } = {}): Promise<T> {
    return this.$transaction(fn, {
      maxWait: 10_000,
      timeout: options.timeoutMs ?? 20_000,
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }
}
