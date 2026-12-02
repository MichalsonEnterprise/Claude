import { describe, expect, it, vi } from 'vitest';

import { AppConfig } from '../../config/app-config';
import { parseEnv } from '../../config/env';
import type { Db, PrismaService } from '../../infra/prisma/prisma.service';
import { FeatureFlagsService } from './feature-flags.service';

const base = {
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:5432/globalpool',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  JWT_REFRESH_SECRET: 'x'.repeat(32),
  ADMIN_JWT_ACCESS_SECRET: 'y'.repeat(32),
  ADMIN_JWT_REFRESH_SECRET: 'y'.repeat(32),
  TOTP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

const rows = (enabled: boolean) => [{ key: 'games.simulation.enabled', enabled }];
const client = (impl: () => Promise<unknown>) =>
  ({ featureFlag: { findMany: vi.fn(impl) } }) as unknown as Db & {
    featureFlag: { findMany: ReturnType<typeof vi.fn> };
  };

function service(root: Db) {
  return new FeatureFlagsService(root as unknown as PrismaService, new AppConfig(parseEnv(base)));
}

describe('FeatureFlagsService — verify3 power#0 (no second connection inside a transaction)', () => {
  it('a refresh runs on the client the caller passes (the transaction), never on the root client', async () => {
    const root = client(() => Promise.resolve(rows(true)));
    const tx = client(() => Promise.resolve(rows(false)));
    const flags = service(root);
    expect(await flags.isEnabled('games.simulation.enabled', tx)).toBe(false);
    expect(tx.featureFlag.findMany).toHaveBeenCalledTimes(1);
    expect(root.featureFlag.findMany).not.toHaveBeenCalled();
  });

  it('without a client the root client is used; the result is cached for the next caller, transaction or not', async () => {
    const root = client(() => Promise.resolve(rows(true)));
    const tx = client(() => Promise.resolve(rows(false)));
    const flags = service(root);
    expect(await flags.isEnabled('games.simulation.enabled')).toBe(true);
    expect(await flags.isEnabled('games.simulation.enabled', tx)).toBe(true); // served by the cache
    expect(root.featureFlag.findMany).toHaveBeenCalledTimes(1);
    expect(tx.featureFlag.findMany).not.toHaveBeenCalled();
  });

  it('assertEnabled passes the client through', async () => {
    const root = client(() => Promise.resolve(rows(true)));
    const tx = client(() => Promise.resolve(rows(false)));
    await expect(
      service(root).assertEnabled('games.simulation.enabled', 'Games', tx),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(root.featureFlag.findMany).not.toHaveBeenCalled();
  });

  it('a refresh that started before invalidate() does not put its older rows back into the cache', async () => {
    let release!: (v: unknown) => void;
    const slow = client(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const root = client(() => Promise.resolve(rows(false)));
    const flags = service(slow);
    const stale = flags.isEnabled('games.simulation.enabled'); // reads the OLD value (still pending)
    flags.invalidate(); // an approval committed and dropped the cache
    release(rows(true));
    expect(await stale).toBe(true);
    // the next reader must go back to the database (and see the new value), not to the stale rows
    const flags2 = service(root);
    expect(await flags2.isEnabled('games.simulation.enabled')).toBe(false);
    expect(slow.featureFlag.findMany).toHaveBeenCalledTimes(1);
    // …and on the SAME service the late result was not cached: a second read queries again
    slow.featureFlag.findMany.mockResolvedValue(rows(false));
    expect(await flags.isEnabled('games.simulation.enabled')).toBe(false);
    expect(slow.featureFlag.findMany).toHaveBeenCalledTimes(2);
  });

  it('real_money.enabled is never read from the database', async () => {
    const root = client(() => Promise.resolve([{ key: 'real_money.enabled', enabled: true }]));
    expect(await service(root).isEnabled('real_money.enabled')).toBe(false);
    expect(root.featureFlag.findMany).not.toHaveBeenCalled();
  });
});
