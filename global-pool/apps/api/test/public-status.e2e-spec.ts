/**
 * PUB-26 / ERR-06 / PUB-20 / PUB-15 — public status, restricted countries and contact form, over HTTP:
 * - `GET /public/status`: component table from real state (controls, VRF requests, settings, incidents), banners with
 *   priority, no write route;
 * - `SystemSettingsService.put()`: compare-and-set version, mandatory audit hook inside the same transaction;
 * - `GET /public/restricted-countries` from `geo_rules` + the default list (an `allowed` rule wins);
 * - `POST /public/contact`: validation, idempotency, per-email / per-IP windows, HTTP throttle, no raw IP stored.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AppConfig } from '../src/config/app-config';
import { parseEnv } from '../src/config/env';

import { PrismaService } from '../src/infra/prisma/prisma.service';
import { GeoService } from '../src/modules/compliance/geo.service';
import { FeatureFlagsService } from '../src/modules/feature-flags/feature-flags.service';
import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { SETTING_KEYS } from '../src/modules/public-status/settings.schemas';
import type { PublicStatus } from '../src/modules/public-status/status.types';
import { SystemSettingsService } from '../src/modules/public-status/system-settings.service';
import { createTestApp, openRound, uid, type TestApp } from './helpers';

let t: TestApp;
let prisma: PrismaService;
let settings: SystemSettingsService;

const noAudit = () => Promise.resolve();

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
  await prisma.systemSetting.deleteMany({
    where: { key: { in: Object.values(SETTING_KEYS) } },
  });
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
  await resetSettings();
  await prisma.contactMessage.deleteMany({});
  // Isolation: earlier specs on a reused test database leave open VRF requests behind, and the status reads the OLDEST open
  // one. Park them in a terminal state (test database only — the guard requires the `_test` suffix) so this file starts clean.
  await prisma.randomnessRequest.updateMany({ where: { status: 'requested' }, data: { status: 'timed_out' } });
});
afterAll(async () => {
  await resetSettings();
  await prisma.contactMessage.deleteMany({});
  await t?.close();
});

describe('GET /public/status', () => {
  beforeEach(async () => {
    await resetSettings();
    await prisma.platformIncident.deleteMany({});
    await prisma.featureFlag.deleteMany({
      where: { key: { in: ['pool.entries.enabled', 'deposits.enabled'] } },
    });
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
    await prisma.featureFlag.create({ data: { key: 'pool.entries.enabled', enabled: false } });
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
    const hook: string[] = [];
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
      updatedBy: 'qa-admin',
      reason: 'e2e maintenance window',
      expectedVersion: null,
      audit: (_tx, c) => {
        hook.push(`${c.key}@${c.after.version}`);
        return Promise.resolve();
      },
    });
    expect(hook).toEqual(['status.maintenance@1']);
    const body = await status();
    expect(body.status).toBe('maintenance');
    expect(body.maintenance).toMatchObject({ active: true, title: 'We are upgrading', affects: ['games', 'deposits'], version: 1 });
    expect(body.components.find((c) => c.key === 'games')?.status).toBe('maintenance');
    expect(body.components.find((c) => c.key === 'deposits')?.status).toBe('maintenance');
    expect(body.components.find((c) => c.key === 'withdrawals')?.status).toBe('operational');
    expect(body.banners[0]).toMatchObject({ kind: 'maintenance_active', components: ['games', 'deposits'] });
    expect(body.banners[0]!.message).toContain('Paused during this window: games and deposits.');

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
      updatedBy: 'qa-admin',
      reason: 'window over',
      expectedVersion: 1,
      audit: noAudit,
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
      updatedBy: 'qa-admin',
      reason: 'e2e notice',
      expectedVersion: null,
      audit: noAudit,
    });
    const body = await status();
    expect(body.banners.map((b) => b.id)).toEqual(['notice:an-1']);
    expect(body.banners[0]).toMatchObject({ kind: 'maintenance_scheduled', startsAt });
    expect(body.status).toBe('operational'); // announced, not started
  });

  it('ignores a stored value that no longer matches its schema instead of half-trusting it', async () => {
    await prisma.systemSetting.create({
      data: { key: SETTING_KEYS.maintenance, value: { active: 'yes please' }, version: 1, updatedBy: 'x' },
    });
    const body = await status();
    expect(body.maintenance).toBeNull();
    expect(body.status).toBe('operational');
  });

  it('lists active incidents and the recent resolved ones from the incident store', async () => {
    const started = new Date(Date.now() - 3_600_000);
    await prisma.platformIncident.createMany({
      data: [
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
      ],
    });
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

describe('SystemSettingsService.put — version compare-and-set + mandatory audit hook', () => {
  const value = (title: string) => ({
    active: false,
    title,
    message: 'm',
    startsAt: null,
    endsAt: null,
    affects: [] as never[],
  });

  beforeEach(resetSettings);

  it('bumps the version, records updatedBy and runs the audit hook inside the same transaction', async () => {
    let inTx: unknown;
    const first = await settings.put({
      key: SETTING_KEYS.maintenance,
      value: value('v1'),
      updatedBy: 'admin-1',
      reason: 'create',
      expectedVersion: null,
      audit: (tx, c) => {
        inTx = tx;
        expect(c.before).toBeNull();
        expect(c.after.version).toBe(1);
        return Promise.resolve();
      },
    });
    expect(first).toMatchObject({ version: 1, updatedBy: 'admin-1' });
    expect(inTx).toBeDefined();
    expect(inTx).not.toBe(prisma);

    const second = await settings.put({
      key: SETTING_KEYS.maintenance,
      value: value('v2'),
      updatedBy: 'admin-2',
      reason: 'edit',
      expectedVersion: 1,
      audit: (_tx, c) => {
        expect(c.before).toMatchObject({ version: 1 });
        expect((c.before!.value as { title: string }).title).toBe('v1');
        return Promise.resolve();
      },
    });
    expect(second).toMatchObject({ version: 2, updatedBy: 'admin-2' });
    expect((await settings.get(SETTING_KEYS.maintenance))?.value.title).toBe('v2');
  });

  it('refuses a stale expected version (CONFLICT) and changes nothing', async () => {
    await settings.put({ key: SETTING_KEYS.maintenance, value: value('v1'), updatedBy: 'a', reason: 'r', expectedVersion: null, audit: noAudit });
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('stale'), updatedBy: 'b', reason: 'r', expectedVersion: 5, audit: noAudit }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('again'), updatedBy: 'b', reason: 'r', expectedVersion: null, audit: noAudit }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await settings.get(SETTING_KEYS.maintenance))?.value.title).toBe('v1');
  });

  it('rolls the write back when the audit hook fails — a setting never changes without its audit row', async () => {
    await expect(
      settings.put({
        key: SETTING_KEYS.maintenance,
        value: value('unaudited'),
        updatedBy: 'a',
        reason: 'r',
        expectedVersion: null,
        audit: () => Promise.reject(new Error('audit down')),
      }),
    ).rejects.toThrow('audit down');
    expect(await settings.get(SETTING_KEYS.maintenance)).toBeNull();
  });

  it('refuses a missing audit hook, a missing reason and an invalid value', async () => {
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('x'), updatedBy: 'a', reason: 'r', expectedVersion: null, audit: undefined as never }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: value('x'), updatedBy: 'a', reason: '  ', expectedVersion: null, audit: noAudit }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      settings.put({ key: SETTING_KEYS.maintenance, value: { ...value('x'), title: '' }, updatedBy: 'a', reason: 'r', expectedVersion: null, audit: noAudit }),
    ).rejects.toBeDefined();
    expect(await settings.get(SETTING_KEYS.maintenance)).toBeNull();
  });
});

describe('GET /public/restricted-countries (PUB-20)', () => {
  const touched = ['ZW', 'CU', 'FR'];
  const cleanup = () => prisma.geoRule.deleteMany({ where: { countryCode: { in: touched } } });
  beforeEach(cleanup);
  afterAll(cleanup);

  it('lists the default list plus blocked rules, sorted by name, without exposing rule reasons', async () => {
    await prisma.geoRule.create({ data: { countryCode: 'ZW', status: 'blocked', reason: 'internal note: do not publish' } });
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
    await prisma.geoRule.create({ data: { countryCode: 'CU', status: 'allowed' } });
    const res = await t.http().get('/public/restricted-countries').expect(200);
    expect((res.body.countries as { code: string }[]).map((c) => c.code)).not.toContain('CU');
    // and the guard agrees
    const geo = t.app.get(GeoService);
    geo.invalidate();
    expect(await geo.isPermitted('CU')).toBe(true);
    expect(await geo.isPermitted('US')).toBe(false);
  });

  it('also lists a blocked country that is not in the default list (France via a rule)', async () => {
    await prisma.geoRule.create({ data: { countryCode: 'FR', status: 'blocked' } });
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
