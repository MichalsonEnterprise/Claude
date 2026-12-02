import { describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../../infra/prisma/prisma.service';
import type { GeoService } from '../compliance/geo.service';
import type { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { GameConfigService } from './game-config.service';

/**
 * fx16 (verify4 power#5): the cache of GameConfigService has a generation counter like FeatureFlagsService and GeoService. A read that
 * STARTED before `invalidate()` must not put its (older) rows back into the cache after the approval committed.
 */
function setup() {
  const findFirst = vi.fn();
  const db = {
    gameConfigActivation: { findFirst },
    gameConfigVersion: { findUnique: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const svc = new GameConfigService(db as unknown as PrismaService, {} as GeoService, {} as FeatureFlagsService);
  return { svc, db, findFirst };
}

describe('GameConfigService cache generation', () => {
  it('a read that began before invalidate() does not refill the cache; the next read goes to the database again', async () => {
    const { svc, db, findFirst } = setup();
    let first = true;
    let resolveFirst!: () => void;
    const blocker = new Promise<void>((resolve) => (resolveFirst = resolve));
    findFirst.mockImplementation(async () => {
      if (first) {
        first = false;
        await blocker; // the read is "in flight" while the approval commits
      }
      return null;
    });
    const slow = svc.effective('skyline', undefined, db as never);
    await Promise.resolve();
    svc.invalidate('skyline'); // the approval committed and dropped the cache
    resolveFirst();
    await slow;
    expect(findFirst).toHaveBeenCalledTimes(1);
    await svc.effective('skyline', undefined, db as never); // must NOT be served from the (stale) refill
    expect(findFirst).toHaveBeenCalledTimes(2);
    // …and a read that started AFTER the invalidation is cached as usual
    await svc.effective('skyline', undefined, db as never);
    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it('without an invalidation in between the second read is the cached one (2 s bound)', async () => {
    const { svc, db, findFirst } = setup();
    findFirst.mockResolvedValue(null);
    await svc.effective('pool-dice', undefined, db as never);
    await svc.effective('pool-dice', undefined, db as never);
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('invalidate() without a slug drops every title and also blocks refills of reads in flight', async () => {
    const { svc, db, findFirst } = setup();
    findFirst.mockResolvedValue(null);
    await svc.effective('pool-dice', undefined, db as never);
    svc.invalidate();
    await svc.effective('pool-dice', undefined, db as never);
    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it('an explicit instant always reads the database and never fills the cache', async () => {
    const { svc, db, findFirst } = setup();
    findFirst.mockResolvedValue(null);
    await svc.effective('pool-dice', new Date(), db as never);
    await svc.effective('pool-dice', new Date(), db as never);
    expect(findFirst).toHaveBeenCalledTimes(2);
  });
});
