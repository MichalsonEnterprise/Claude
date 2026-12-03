/**
 * PUB-26 / ERR-06 / PUB-20 / PUB-15 — public status, restricted countries and contact form, over HTTP:
 * - `GET /public/status`: component table from real state (controls, VRF requests, settings, incidents), banners with
 *   priority, no write route;
 * - `SystemSettingsService.put()`: compare-and-set version, the SERVICE writes the hash-chained audit row inside the same
 *   transaction (no caller hook), real admin id + written reason required, and a deferred DB trigger refuses a settings /
 *   incident row that changed without its audit row (round-2 finding privacy#3);
 * - `GET /public/restricted-countries` from `geo_rules` + the default list (an `allowed` rule wins);
 * - `POST /public/contact`: validation, idempotency, per-email / per-IP windows, HTTP throttle, no raw IP stored.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { AuditService } from '../src/modules/audit/audit.service';
import { configureApp } from '../src/app.setup';
import { AppConfig } from '../src/config/app-config';
import { parseEnv } from '../src/config/env';

import { PrismaService } from '../src/infra/prisma/prisma.service';
import { GeoService } from '../src/modules/compliance/geo.service';
import { FeatureFlagsService } from '../src/modules/feature-flags/feature-flags.service';
import { PlatformIncidentsService } from '../src/modules/public-status/platform-incidents.service';
import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { SETTING_KEYS } from '../src/modules/public-status/settings.schemas';
import type { PublicStatus } from '../src/modules/public-status/status.types';
import { SystemSettingsService } from '../src/modules/public-status/system-settings.service';
import { createAdmin, createTestApp, openRound, uid, type TestApp, tamperFlags, tamperGeoRules } from './helpers';

let t: TestApp;
let prisma: PrismaService;
let settings: SystemSettingsService;
/** A real admin id: `put()` refuses free text as `updatedBy`. */
let adminId: string;

/**
 * Test fixtures that must write the tables directly (an invalid stored value, seeded incidents) still satisfy the
 * invariant the database enforces at COMMIT: the row change and its audit row share ONE transaction.
 */
async function withAudit<T>(
  target: { type: 'system_setting' | 'platform_incident'; id: string; action: string; version?: number },
  fn: (tx: Parameters<Parameters<PrismaService['tx']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return prisma.tx(async (tx) => {
    const out = await fn(tx);
    await t.app.get(AuditService).record(
      {
        actorType: 'admin',
        actorId: adminId,
        action: target.action,
        targetType: target.type,
        targetId: target.id,
        reason: 'e2e fixture',
        metadata: { version: target.version ?? 1 },
      },
      tx,
    );
    return out;
  });
}

/** Seed incidents (one audit row per incident, same transaction). */
async function seedIncidents(rows: Parameters<PrismaService['platformIncident']['create']>[0]['data'][]) {
  for (const data of rows) {
    await prisma.tx(async (tx) => {
      // the deferred audit trigger also checks WHO: an inserted incident's `created_by` must be the audit row's actor
      const row = await tx.platformIncident.create({ data: { createdBy: adminId, ...data } });
      await t.app.get(AuditService).record(
        {
          actorType: 'admin',
          actorId: adminId,
          action: 'platform.incident.created',
          targetType: 'platform_incident',
          targetId: row.id,
          reason: 'e2e fixture',
        },
        tx,
      );
    });
  }
}

async function wipeIncidents() {
  const rows = await prisma.platformIncident.findMany({ select: { id: true } });
  for (const r of rows) {
    await withAudit({ type: 'platform_incident', id: r.id, action: 'platform.incident.removed' }, (tx) =>
      tx.platformIncident.delete({ where: { id: r.id } }),
    );
  }
}

/** A full app with chosen env overrides (`undefined` removes a variable, e.g. the public RPC URL of .env). */
async function appWith(env: Record<string, string | undefined>): Promise<TestApp> {
  const config = new AppConfig(parseEnv({ ...process.env, ...env }));
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer()),
    prisma: app.get(PrismaService),
    close: () => app.close(),
  };
}

async function resetSettings() {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: Object.values(SETTING_KEYS) } },
    select: { key: true },
  });
  for (const r of rows) {
    await withAudit({ type: 'system_setting', id: r.key, action: 'system.setting.removed' }, (tx) =>
      tx.systemSetting.delete({ where: { key: r.key } }),
    );
  }
  t.app.get(PublicStatusService).invalidate();
}

async function status() {
  t.app.get(PublicStatusService).invalidate();
  t.app.get(FeatureFlagsService).invalidate();
  const res = await t.http().get('/public/status').expect(200);
  return res.body as PublicStatus;
}

beforeAll(async () => {
  process.env.PUBLIC_STATUS_CACHE_SECONDS = '0';
  process.env.CONTACT_THROTTLE_LIMIT = '100000';
  // .env carries the public Arbitrum Sepolia RPC: the functional tests must not depend on the internet.
  t = await appWith({ ARBITRUM_SEPOLIA_RPC_URL: undefined });
  prisma = t.prisma;
  settings = t.app.get(SystemSettingsService);
  adminId = (await createAdmin(t, 'super_admin', 'Status Admin')).id;
  await resetSettings();
  await prisma.contactMessage.deleteMany({});
  // Isolation: earlier specs on a reused test database leave open VRF requests behind, and the status reads the OLDEST open
  // one. Park them in a terminal state (test database only — the guard requires the `_test` suffix) so this file starts clean.
  await prisma.randomnessRequest.updateMany({ where: { status: 'requested' }, data: { status: 'timed_out' } });
});
afterAll(async () => {
  await resetSettings();
  await wipeIncidents();
  await prisma.contactMessage.deleteMany({});
  await t?.close();
});

describe('GET /public/status', () => {
  beforeEach(async () => {
    await resetSettings();
    await wipeIncidents();
    await tamperFlags(prisma, (db) => db.featureFlag.deleteMany({
      where: { key: { in: ['pool.entries.enabled', 'deposits.enabled'] } },
    }));
  });

  it('is public and lists every component with a status, source and plain summary', async () => {
    const res = await t.http().get('/public/status').expect(200);
    const body = await status();
    expect(res.body.checkedAt).toEqual(expect.any(String));
    expect(body.components.map((c) => c.key)).toEqual([
      'web',
      'api',
      'chain',
      'vrf',
      'pool',
      'deposits',
      'withdrawals',
      'games',
    ]);
    for (const c of body.components) {
      expect(['operational', 'degraded', 'paused', 'maintenance', 'outage', 'not_configured']).toContain(c.status);
      expect(['measured', 'control', 'reported']).toContain(c.source);
      expect(c.summary.length).toBeGreaterThan(10);
    }
    const byKey = Object.fromEntries(body.components.map((c) => [c.key, c]));
    expect(byKey.api).toMatchObject({ status: 'operational', source: 'measured' });
    expect(byKey.web).toMatchObject({ status: 'operational', source: 'reported' });
    // no RPC URL in the test environment: neutral, not a problem, and the headline is still "operational"
    expect(byKey.chain).toMatchObject({ status: 'not_configured' });
    expect(byKey.vrf).toMatchObject({ status: 'operational' });
    expect(body.status).toBe('operational');
    expect(body.headline).toBe('All systems operational');
    expect(body.environment).toMatchObject({ demoMode: true, realMoneyEnabled: false, chainEnv: 'testnet' });
    expect(body.contract).toMatchObject({ randomnessProvider: 'mock', onchainMirror: false });
    expect(body.banners).toEqual([]);
    expect(body.incidents).toEqual({ active: [], recent: [] });
    expect(body.maintenance).toBeNull();
  });

  it('shows the circuit breaker (pool.entries.enabled=false) as a paused pool + banner, and nothing else paused', async () => {
    await tamperFlags(prisma, (db) => db.featureFlag.create({ data: { key: 'pool.entries.enabled', enabled: false } }));
    const body = await status();
    expect(body.components.find((c) => c.key === 'pool')).toMatchObject({ status: 'paused', source: 'control' });
    expect(body.components.find((c) => c.key === 'deposits')?.status).toBe('operational');
    expect(body.status).toBe('degraded');
    expect(body.banners[0]).toMatchObject({ kind: 'entries_paused', severity: 'warning', components: ['pool'] });
    expect(body.banners[0]!.message).toMatch(/Deposits, withdrawals and games are not affected/);
  });

  it('shows a VRF request that has waited past the threshold as delayed (and a fresh one as fine)', async () => {
    const round = await openRound(t);
    const fresh = await prisma.randomnessRequest.create({
      data: {
        roundId: round.id,
        provider: 'mock',
        status: 'requested',
        requestId: `pb-${uid()}`,
        requestedAt: new Date(Date.now() - 2 * 60_000),
      },
    });
    try {
      expect((await status()).components.find((c) => c.key === 'vrf')?.status).toBe('operational');
      await prisma.randomnessRequest.update({
        where: { id: fresh.id },
        data: { requestedAt: new Date(Date.now() - 40 * 60_000) },
      });
      const body = await status();
      const vrf = body.components.find((c) => c.key === 'vrf')!;
      expect(vrf.status).toBe('degraded');
      expect(vrf.metrics).toMatchObject({ openRequestRound: round.number, provider: 'mock' });
      expect(vrf.metrics.openRequestMinutes).toBeGreaterThanOrEqual(40);
      expect(body.banners.find((b) => b.kind === 'vrf_delayed')?.message).toContain(`round #${round.number}`);
      expect(body.status).toBe('degraded');
    } finally {
      await prisma.randomnessRequest.delete({ where: { id: fresh.id } });
    }
  });

  it('reads the maintenance setting: flag, affected scopes, real window; an expired window is not active', async () => {
    await settings.put({
      key: SETTING_KEYS.maintenance,
      value: {
        active: true,
        title: 'We are upgrading',
        message: 'Games are paused for a short upgrade.',
        startsAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        endsAt: new Date(Date.now() + 25 * 60_000).toISOString(),
        affects: ['games', 'deposits'],
      },
      updatedBy: adminId,
      reason: 'e2e maintenance window',
      expectedVersion: null,
    });
    const written = await prisma.auditLog.findMany({
      where: { action: 'system.setting.updated', targetId: SETTING_KEYS.maintenance, actorId: adminId },
      orderBy: { seq: 'desc' },
      take: 1,
    });
    expect(written[0]?.metadata).toMatchObject({ key: 'status.maintenance', version: 1 });
    const body = await status();
    expect(body.status).toBe('maintenance');
    expect(body.maintenance).toMatchObject({ active: true, title: 'We are upgrading', affects: ['games', 'deposits'], version: 1 });
    expect(body.components.find((c) => c.key === 'games')?.status).toBe('maintenance');
    expect(body.components.find((c) => c.key === 'deposits')?.status).toBe('maintenance');
    expect(body.components.find((c) => c.key === 'withdrawals')?.status).toBe('operational');
    expect(body.banners[0]).toMatchObject({ kind: 'maintenance_active', components: ['games', 'deposits'] });
    expect(body.banners[0]!.message).toContain('Maintenance is announced for games and deposits; they may be affected during this window.');
    // runner#0: maintenance only INFORMS — the status page never says a component is "paused" by it
    const games = body.components.find((c) => c.key === 'games')!;
    expect(games.summary).toBe('Maintenance is announced for games; games may be affected during the window.');
    expect(JSON.stringify(body)).not.toMatch(/paused during/i);

    // the window ended 1 minute ago: the flag is still stored but it is no longer active
    await settings.put({
      key: SETTING_KEYS.maintenance,
      value: {
        active: true,
        title: 'We are upgrading',
        message: 'Games are paused for a short upgrade.',
        startsAt: new Date(Date.now() - 31 * 60_000).toISOString(),
        endsAt: new Date(Date.now() - 60_000).toISOString(),
        affects: ['games'],
      },
      updatedBy: adminId,
      reason: 'window over',
      expectedVersion: 1,
    });
    const over = await status();
    expect(over.maintenance?.active).toBe(false);
    expect(over.status).toBe('operational');
    expect(over.banners).toEqual([]);
  });

  it('announces a scheduled maintenance notice only inside its lead window', async () => {
    const startsAt = new Date(Date.now() + 5 * 3_600_000).toISOString();
    await settings.put({
      key: SETTING_KEYS.notices,
      value: {
        notices: [
          {
            id: 'an-1',
            kind: 'scheduled_maintenance',
            title: 'Scheduled maintenance',
            message: 'Games pause for 30 minutes.',
            startsAt,
            endsAt: new Date(Date.now() + 5.5 * 3_600_000).toISOString(),
            showFrom: null,
            components: ['games'],
          },
          {
            id: 'an-2',
            kind: 'scheduled_maintenance',
            title: 'Too early',
            message: 'Far away.',
            startsAt: new Date(Date.now() + 200 * 3_600_000).toISOString(),
            endsAt: null,
            showFrom: null,
            components: [],
          },
        ],
      },
      updatedBy: adminId,
      reason: 'e2e notice',
      expectedVersion: null,
    });
    const body = await status();
    expect(body.banners.map((b) => b.id)).toEqual(['notice:an-1']);
    expect(body.banners[0]).toMatchObject({ kind: 'maintenance_scheduled', startsAt });
    expect(body.status).toBe('operational'); // announced, not started
  });

  it('ignores a stored value that no longer matches its schema instead of half-trusting it', async () => {
    await withAudit({ type: 'system_setting', id: SETTING_KEYS.maintenance, action: 'system.setting.updated', version: 1 }, (tx) =>
      tx.systemSetting.create({
        data: { key: SETTING_KEYS.maintenance, value: { active: 'yes please' }, version: 1, updatedBy: adminId },
      }),
    );
    const body = await status();
    expect(body.maintenance).toBeNull();
    expect(body.status).toBe('operational');
  });

  it('lists active incidents and the recent resolved ones from the incident store', async () => {
    const started = new Date(Date.now() - 3_600_000);
    await seedIncidents([
        {
          title: 'Delayed deposits',
          summary: 'Deposits are credited late.',
          status: 'monitoring',
          impact: 'minor',
          components: ['deposits'],
          updates: [{ at: started.toISOString(), status: 'investigating', message: 'Looking into it.' }],
          startedAt: started,
          isDemo: true,
        },
        {
          title: 'Old slow page',
          summary: 'Resolved a week ago.',
          status: 'resolved',
          impact: 'none',
          components: ['web'],
          startedAt: new Date(Date.now() - 8 * 86_400_000),
          resolvedAt: new Date(Date.now() - 7 * 86_400_000),
        },
        {
          title: 'Ancient outage',
          summary: 'Outside the 30-day window.',
          status: 'resolved',
          impact: 'major',
          components: ['api'],
          startedAt: new Date(Date.now() - 50 * 86_400_000),
          resolvedAt: new Date(Date.now() - 49 * 86_400_000),
        },
    ]);
    const body = await status();
    expect(body.incidents.active).toHaveLength(1);
    expect(body.incidents.active[0]).toMatchObject({
      title: 'Delayed deposits',
      status: 'monitoring',
      components: ['deposits'],
      isDemo: true,
    });
    expect(body.incidents.active[0]!.reference).toMatch(/^INC-\d+$/);
    expect(body.incidents.active[0]!.updates[0]!.message).toBe('Looking into it.');
    expect(body.incidents.recent.map((i) => i.title)).toEqual(['Old slow page']);
  });

  it('has no write route: POST/PUT/PATCH/DELETE on /public/status and /public/settings are 404', async () => {
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      await t.http()[method]('/public/status').send({}).expect(404);
      await t.http()[method]('/public/settings').send({}).expect(404);
    }
  });
});

describe('GET /public/status — chain RPC lag (ERR-06 degraded chain)', () => {
  let rpc: Server;
  let url: string;
  let head = { chainId: 421_614, ageSeconds: 2, down: false };

  beforeAll(async () => {
    rpc = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString()));
      req.on('end', () => {
        if (head.down) {
          res.destroy();
          return;
        }
        const call = JSON.parse(raw) as { id: number; method: string };
        const block = {
          number: '0x3e8',
          hash: `0x${'11'.repeat(32)}`,
          parentHash: `0x${'22'.repeat(32)}`,
          timestamp: `0x${(Math.floor(Date.now() / 1000) - head.ageSeconds).toString(16)}`,
          transactions: [],
          uncles: [],
          gasLimit: '0x1c9c380',
          gasUsed: '0x0',
          miner: `0x${'00'.repeat(20)}`,
          nonce: '0x0000000000000000',
          difficulty: '0x0',
          totalDifficulty: '0x0',
          extraData: '0x',
          logsBloom: `0x${'00'.repeat(256)}`,
          mixHash: `0x${'00'.repeat(32)}`,
          receiptsRoot: `0x${'00'.repeat(32)}`,
          sha3Uncles: `0x${'00'.repeat(32)}`,
          size: '0x200',
          stateRoot: `0x${'00'.repeat(32)}`,
          transactionsRoot: `0x${'00'.repeat(32)}`,
        };
        const result =
          call.method === 'eth_chainId'
            ? `0x${head.chainId.toString(16)}`
            : call.method === 'eth_getBlockByNumber'
              ? block
              : call.method === 'eth_blockNumber'
                ? '0x3e8'
                : null;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
      });
    });
    await new Promise<void>((resolve) => rpc.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => rpc.close(() => resolve())));

  async function chainFor(over: Partial<typeof head>) {
    head = { chainId: 421_614, ageSeconds: 2, down: false, ...over };
    const app = await appWith({ ARBITRUM_SEPOLIA_RPC_URL: url });
    try {
      const res = await app.http().get('/public/status').expect(200);
      return res.body as PublicStatus;
    } finally {
      await app.close();
    }
  }

  it('is operational with a fresh head block and reports head age, block and latency', async () => {
    const body = await chainFor({});
    const chain = body.components.find((c) => c.key === 'chain')!;
    expect(chain).toMatchObject({ status: 'operational', source: 'measured' });
    expect(chain.metrics).toMatchObject({ headBlock: '1000', rpcConfigured: true, reachable: true });
    expect(chain.metrics.headAgeSeconds).toBeLessThan(30);
    expect(chain.metrics.rpcLatencyMs).toEqual(expect.any(Number));
  });

  it('is degraded (warning banner) when the latest block is older than the threshold', async () => {
    const body = await chainFor({ ageSeconds: 600 });
    expect(body.components.find((c) => c.key === 'chain')?.status).toBe('degraded');
    expect(body.banners.map((b) => b.kind)).toEqual(['chain_degraded']);
    expect(body.status).toBe('degraded');
    expect(body.thresholds.chainHeadStaleSeconds).toBe(60);
  });

  it('is an outage (danger banner) when the RPC does not answer', async () => {
    const body = await chainFor({ down: true });
    expect(body.components.find((c) => c.key === 'chain')?.status).toBe('outage');
    expect(body.banners[0]).toMatchObject({ kind: 'chain_outage', severity: 'danger' });
    expect(body.status).toBe('outage');
    expect(body.headline).toMatch(/^Service disruption: /);
  });

  it('refuses an RPC that serves another chain id', async () => {
    const body = await chainFor({ chainId: 1 });
    const chain = body.components.find((c) => c.key === 'chain')!;
    expect(chain.status).toBe('outage');
    expect(chain.summary).toContain('serves chain 1');
  });
});

describe('SystemSettingsService.put — unskippable audit (round-2 finding privacy#3)', () => {
  const value = (title: string) => ({
    active: false,
    title,
    message: 'm',
    startsAt: null,
    endsAt: null,
    affects: [] as never[],
  });
  const auditRows = (key: string) =>
    prisma.auditLog.findMany({
      where: { action: 'system.setting.updated', targetType: 'system_setting', targetId: key },
      orderBy: { seq: 'asc' },
    });

  beforeEach(resetSettings);

  it('bumps the version, records the admin and writes the hash-chained audit row ITSELF in the same transaction', async () => {
    const before = (await auditRows(SETTING_KEYS.maintenance)).length;
    const first = await settings.put({
      key: SETTING_KEYS.maintenance,
      value: value('v1'),
      updatedBy: adminId,
      reason: 'create the setting',
      expectedVersion: null,
      meta: { ip: '203.0.113.7', requestId: 'req-put-1' },
      context: { approvalId: 'AR-TEST' },
    });
    expect(first).toMatchObject({ version: 1, updatedBy: adminId });
    const second = await settings.put({
      key: SETTING_KEYS.maintenance,
      value: value('v2'),
      updatedBy: adminId,
      reason: 'edit the setting',
      expectedVersion: 1,
    });
    expect(second).toMatchObject({ version: 2, updatedBy: adminId });
    expect((await settings.get(SETTING_KEYS.maintenance))?.value.title).toBe('v2');

    const rows = (await auditRows(SETTING_KEYS.maintenance)).slice(before);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      actorType: 'admin',
      actorId: adminId,
      actorLabel: 'Status Admin',
      reason: 'create the setting',
      ip: '203.0.113.7',
      requestId: 'req-put-1',
    });
    expect(rows[0]!.metadata).toMatchObject({ version: 1, before: null, context: { approvalId: 'AR-TEST' } });
    expect(rows[1]!.metadata).toMatchObject({ version: 2, before: { version: 1 }, after: { version: 2 } });
    // the rows are part of the verifiable hash chain
    const chain = await t.app.get(AuditService).verify();
    expect(chain.ok).toBe(true);
  });

  it('ignores any caller-supplied audit hook: a no-op hook cannot stand in for the audit row', async () => {
    const before = (await auditRows(SETTING_KEYS.maintenance)).length;
    let hookCalled = false;
    await settings.put({
      key: SETTING_KEYS.maintenance,
      value: value('hooked'),
      updatedBy: adminId,
      reason: 'a hook is passed anyway',
      expectedVersion: null,
      audit: () => {
        hookCalled = true;
        return Promise.resolve();
      },
    } as never);
    expect(hookCalled).toBe(false);
    expect((await auditRows(SETTING_KEYS.maintenance)).length).toBe(before + 1);
  });

  it('refuses a stale expected version (CONFLICT) and changes nothing, audit row included', async () => {
    await settings.put({ key: SETTING_KEYS.maintenance, value: value('v1'), updatedBy: adminId, reason: 'first write', expectedVersion: null });
    const rows = (await auditRows(SETTING_KEYS.maintenance)).length;
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('stale'), updatedBy: adminId, reason: 'stale write', expectedVersion: 5 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('again'), updatedBy: adminId, reason: 'again write', expectedVersion: null }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await settings.get(SETTING_KEYS.maintenance))?.value.title).toBe('v1');
    expect((await auditRows(SETTING_KEYS.maintenance)).length).toBe(rows);
  });

  it('rolls the write back when the audit row cannot be written — a setting never changes without it', async () => {
    const audit = t.app.get(AuditService);
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit down'));
    try {
      await expect(
        settings.put({ key: SETTING_KEYS.maintenance, value: value('unaudited'), updatedBy: adminId, reason: 'audit is down', expectedVersion: null }),
      ).rejects.toThrow('audit down');
    } finally {
      spy.mockRestore();
    }
    expect(await settings.get(SETTING_KEYS.maintenance)).toBeNull();
  });

  it('refuses free-text / unknown / disabled actors, a missing reason and an invalid value', async () => {
    const base = { key: SETTING_KEYS.maintenance, value: value('x'), expectedVersion: null } as const;
    await expect(settings.put({ ...base, updatedBy: 'qa-admin', reason: 'free text actor' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(settings.put({ ...base, updatedBy: 'system', reason: 'a system label' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      settings.put({ ...base, updatedBy: '00000000-0000-4000-8000-000000000000', reason: 'no such admin' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const disabled = await createAdmin(t, 'super_admin', 'Disabled Admin');
    await prisma.adminUser.update({ where: { id: disabled.id }, data: { status: 'disabled' } });
    await expect(settings.put({ ...base, updatedBy: disabled.id, reason: 'disabled admin' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(settings.put({ ...base, updatedBy: adminId, reason: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(settings.put({ ...base, updatedBy: adminId, reason: '  ' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(settings.put({ ...base, updatedBy: adminId, reason: 'r' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      settings.put({ ...base, value: { ...value('x'), title: '' }, updatedBy: adminId, reason: 'invalid value' }),
    ).rejects.toBeDefined();
    expect(await settings.get(SETTING_KEYS.maintenance)).toBeNull();
  });

  it('the database itself refuses a settings row that changed without a matching audit row (deferred constraint trigger)', async () => {
    // raw writes, no audit row: the COMMIT fails
    await expect(
      prisma.systemSetting.create({ data: { key: SETTING_KEYS.maintenance, value: value('sneaky'), version: 1, updatedBy: adminId } }),
    ).rejects.toThrow(/without a matching audit row/);
    expect(await prisma.systemSetting.count({ where: { key: SETTING_KEYS.maintenance } })).toBe(0);

    await settings.put({ key: SETTING_KEYS.maintenance, value: value('v1'), updatedBy: adminId, reason: 'legit first write', expectedVersion: null });
    await expect(
      prisma.systemSetting.update({ where: { key: SETTING_KEYS.maintenance }, data: { value: value('sneaky-update') } }),
    ).rejects.toThrow(/without a matching audit row/);
    await expect(prisma.systemSetting.delete({ where: { key: SETTING_KEYS.maintenance } })).rejects.toThrow(/without a matching audit row/);
    expect((await settings.get(SETTING_KEYS.maintenance))?.value.title).toBe('v1');

    // an audit row of ANOTHER transaction (or for another key / version) does not count
    await expect(
      prisma.tx(async (tx) => {
        await t.app.get(AuditService).record(
          { actorType: 'admin', actorId: adminId, action: 'system.setting.updated', targetType: 'system_setting', targetId: 'status.notices', reason: 'wrong key', metadata: { version: 2 } },
          tx,
        );
        await tx.systemSetting.update({ where: { key: SETTING_KEYS.maintenance }, data: { value: value('wrong-key'), version: 2 } });
      }),
    ).rejects.toThrow(/without a matching audit row/);
    expect((await settings.get(SETTING_KEYS.maintenance))?.version).toBe(1);
  });

  it('platform incidents are audited the same way: the service writes the row, the database refuses an unaudited change', async () => {
    const incidents = t.app.get(PlatformIncidentsService);
    const made = await incidents.create({
      adminId,
      reason: 'Deposits are delayed',
      title: 'Delayed deposits',
      summary: 'Some deposits are credited late.',
      status: 'investigating',
      impact: 'minor',
      components: ['deposits'],
      message: 'We are looking into it.',
    });
    expect(made.number).toBeGreaterThan(0);
    const updated = await incidents.update(made.id, { adminId, reason: 'Found the cause', status: 'monitoring', message: 'A fix is rolling out.' });
    expect(updated.status).toBe('monitoring');
    const resolved = await incidents.resolve(made.id, { adminId, reason: 'Fix confirmed', message: 'Resolved.' });
    expect(resolved).toMatchObject({ status: 'resolved' });
    expect(resolved.resolvedAt).not.toBeNull();
    await expect(incidents.update(made.id, { adminId, reason: 'Too late', status: 'monitoring', message: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const actions = (
      await prisma.auditLog.findMany({ where: { targetType: 'platform_incident', targetId: made.id }, orderBy: { seq: 'asc' } })
    ).map((r) => r.action);
    expect(actions).toEqual(['platform.incident.created', 'platform.incident.updated', 'platform.incident.resolved']);
    // free-text actor / empty reason refused
    await expect(
      incidents.create({ adminId: 'ops', reason: 'free text', title: 'x1y', summary: 'x1y', status: 'investigating', impact: 'none', components: [], message: 'x1y' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    // a raw unaudited write fails at COMMIT
    await expect(
      prisma.platformIncident.create({
        data: { title: 'sneaky', summary: 'sneaky', status: 'investigating', impact: 'none', components: [], startedAt: new Date() },
      }),
    ).rejects.toThrow(/without a matching audit row/);
    await expect(prisma.platformIncident.update({ where: { id: made.id }, data: { title: 'edited silently' } })).rejects.toThrow(
      /without a matching audit row/,
    );
  });
});

describe('GET /public/restricted-countries (PUB-20)', () => {
  const touched = ['ZW', 'CU', 'FR'];
  const cleanup = () => tamperGeoRules(prisma, (db) => db.geoRule.deleteMany({ where: { countryCode: { in: touched } } }));
  const rule = (data: { countryCode: string; status: 'blocked' | 'allowed'; reason?: string }) => tamperGeoRules(prisma, (db) => db.geoRule.create({ data }));
  beforeEach(cleanup);
  afterAll(cleanup);

  it('lists the default list plus blocked rules, sorted by name, without exposing rule reasons', async () => {
    await rule({ countryCode: 'ZW', status: 'blocked', reason: 'internal note: do not publish' });
    const res = await t.http().get('/public/restricted-countries').expect(200);
    const codes = (res.body.countries as { code: string }[]).map((c) => c.code);
    expect(codes).toContain('ZW');
    expect(codes).toEqual(expect.arrayContaining(['US', 'CU', 'IR', 'KP', 'SY']));
    const names = (res.body.countries as { name: string }[]).map((c) => c.name);
    expect([...names].sort((a, b) => a.localeCompare(b, 'en'))).toEqual(names);
    const zw = (res.body.countries as { code: string; origin: string; since: string | null; name: string }[]).find((c) => c.code === 'ZW')!;
    expect(zw).toMatchObject({ origin: 'rule', name: 'Zimbabwe' });
    expect(zw.since).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain('internal note');
    const us = (res.body.countries as { code: string; origin: string; since: null }[]).find((c) => c.code === 'US')!;
    expect(us).toMatchObject({ origin: 'default', since: null });
    expect(res.body.updatedAt).toEqual(expect.any(String));
    expect(res.body.paused).toEqual(['games', 'pool_entries', 'deposits', 'promotions']);
    expect(res.body.stillAvailable).toContain('withdraw');
  });

  it('applies the same override as the geo guard: an allowed rule removes a default country', async () => {
    await rule({ countryCode: 'CU', status: 'allowed' });
    const res = await t.http().get('/public/restricted-countries').expect(200);
    expect((res.body.countries as { code: string }[]).map((c) => c.code)).not.toContain('CU');
    // and the guard agrees
    const geo = t.app.get(GeoService);
    geo.invalidate();
    expect(await geo.isPermitted('CU')).toBe(true);
    expect(await geo.isPermitted('US')).toBe(false);
  });

  it('also lists a blocked country that is not in the default list (France via a rule)', async () => {
    await rule({ countryCode: 'FR', status: 'blocked' });
    const res = await t.http().get('/public/restricted-countries').expect(200);
    expect((res.body.countries as { code: string; origin: string }[]).find((c) => c.code === 'FR')).toMatchObject({ origin: 'rule' });
  });
});

describe('POST /public/contact (PUB-15)', () => {
  const body = (over: Record<string, unknown> = {}) => ({
    topic: 'withdrawals',
    name: 'Nova',
    email: `PublicB-${uid()}@Example.com`,
    accountRef: 'GP-1234',
    reference: 'WD-20931',
    message: 'My withdrawal WD-20931 is still under review and I would like to know why.',
    idempotencyKey: `ct-${uid()}`,
    ...over,
  });

  beforeEach(async () => {
    await prisma.contactMessage.deleteMany({});
  });

  it('stores the message and answers with a reference + the honest DEMO notice', async () => {
    const payload = body();
    const res = await t.http().post('/public/contact').send(payload).expect(201);
    expect(res.body).toMatchObject({ topic: 'withdrawals', status: 'received', replayed: false, isDemo: true });
    expect(res.body.reference).toMatch(/^CT-\d+$/);
    expect(res.body.notice).toMatch(/Nobody reads this inbox/);
    const row = await prisma.contactMessage.findUniqueOrThrow({ where: { idempotencyKey: payload.idempotencyKey } });
    expect(row).toMatchObject({
      email: payload.email.toLowerCase(),
      accountRef: 'GP-1234',
      reference: 'WD-20931',
      topic: 'withdrawals',
      status: 'received',
    });
    // the raw client address is never stored — only an HMAC
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toMatch(/127\.0\.0\.1|::1|::ffff/);
  });

  it('is idempotent: the same key and message returns the same reference; another message with that key is 409', async () => {
    const payload = body();
    const a = await t.http().post('/public/contact').send(payload).expect(201);
    const b = await t.http().post('/public/contact').send(payload).expect(201);
    expect(b.body).toMatchObject({ reference: a.body.reference, replayed: true });
    expect(await prisma.contactMessage.count({ where: { idempotencyKey: payload.idempotencyKey } })).toBe(1);
    const c = await t.http().post('/public/contact').send({ ...payload, message: `${payload.message} (changed)` }).expect(409);
    expect(c.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('validates every field with readable messages and stores nothing', async () => {
    const res = await t
      .http()
      .post('/public/contact')
      .send({ topic: 'nope', email: 'not-an-email', message: 'too short', idempotencyKey: 'x' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const messages = (res.body.error.issues as { path: (string | number)[]; message: string }[]).map((i) => `${i.path.join('.')}: ${i.message}`);
    expect(messages.join(' | ')).toMatch(/topic/);
    expect(messages.join(' | ')).toMatch(/email: Enter a full email address/);
    expect(messages.join(' | ')).toMatch(/message: Add a little more detail/);
    expect(await prisma.contactMessage.count()).toBe(0);
    await t.http().post('/public/contact').send(body({ message: 'x'.repeat(4_001) })).expect(400);
    await t.http().post('/public/contact').send(body({ idempotencyKey: 'has spaces!!' })).expect(400);
  });

  it('limits one email address to 3 stored messages per hour (429 with retryAfterSeconds), then lets other addresses through', async () => {
    const email = `limit-${uid()}@example.com`;
    for (let i = 0; i < 3; i++) await t.http().post('/public/contact').send(body({ email })).expect(201);
    const res = await t.http().post('/public/contact').send(body({ email })).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(3_000);
    expect(res.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(3_600);
    await t.http().post('/public/contact').send(body()).expect(201);
    // a replay of an already stored message is never rate-limited
    const first = await prisma.contactMessage.findFirstOrThrow({ where: { email } });
    await t
      .http()
      .post('/public/contact')
      .send({ topic: first.topic, email, message: first.message, idempotencyKey: first.idempotencyKey })
      .expect(201);
  });

  it('limits one client address to 10 stored messages per hour regardless of the email used', async () => {
    for (let i = 0; i < 10; i++) await t.http().post('/public/contact').send(body()).expect(201);
    const res = await t.http().post('/public/contact').send(body()).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('is HTTP-throttled per IP per minute (CONTACT_THROTTLE_LIMIT)', async () => {
    const strict = await createTestApp();
    process.env.CONTACT_THROTTLE_LIMIT = '3';
    try {
      for (let i = 0; i < 3; i++) {
        await strict.http().post('/public/contact').send(body({ email: `th-${uid()}@example.com` })).expect(201);
      }
      const res = await strict.http().post('/public/contact').send(body({ email: `th-${uid()}@example.com` })).expect(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
    } finally {
      process.env.CONTACT_THROTTLE_LIMIT = '100000';
      await strict.close();
    }
  });
});
