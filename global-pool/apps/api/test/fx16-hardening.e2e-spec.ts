/**
 * fx16 — verify wave 3 pass 4: HTTP hardening that needs the whole app.
 *
 *  · security#4: a body with `Content-Encoding: gzip | deflate | br` and invalid compressed data is a 400, never a 500;
 *  · security#3: an RPC provider key in the URL path never reaches a log line, even when any visitor triggers the probe with
 *    `GET /public/status` while the RPC is down;
 *  · security#6 / security#11: the self-exclusion register shows the @handle only with users.pii.read (and cannot be searched by it
 *    otherwise); the KYC detail tells each caller the truth about `canDecide`;
 *  · security#7: the audit feed per role (free text, delivered counts, staff source IPs).
 */
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditService } from '../src/modules/audit/audit.service';
import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { adminLogin, bearer, createAdmin, createTestApp, newPlayer, uid, type TestApp } from './helpers';

describe('security#4: invalid compressed bodies answer 400', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it.each(['gzip', 'deflate', 'br'])('Content-Encoding: %s with data that is not compressed → 400 BAD_REQUEST, no 500, no internals', async (encoding) => {
    const res = await t
      .http()
      .post('/admin/auth/login')
      .set('content-type', 'application/json')
      .set('content-encoding', encoding)
      .send(Buffer.from('notgzip, definitely not compressed'));
    expect(res.status, encoding).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'The request body could not be read', statusCode: 400 });
    expect(JSON.stringify(res.body)).not.toMatch(/Z_DATA_ERROR|incorrect header|zlib|stack/i);
  });

  it('the typed cases keep their answers: an unknown encoding is 415, a malformed JSON body is a plain 400, an oversized body is 413', async () => {
    const enc = await t.http().post('/admin/auth/login').set('content-type', 'application/json').set('content-encoding', 'foo').send(Buffer.from('{}'));
    expect(enc.status).toBe(415);
    const bad = await t.http().post('/admin/auth/login').set('content-type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    const big = await t.http().post('/admin/auth/login').set('content-type', 'application/json').send(JSON.stringify({ x: 'y'.repeat(400_000) }));
    expect(big.status).toBe(413);
  });
});

describe('security#3: an RPC key in the URL never reaches a log line', () => {
  const KEY = 'SECRETRPCKEY123abc';
  let t: TestApp;
  const previous = process.env.ARBITRUM_SEPOLIA_RPC_URL;
  beforeAll(async () => {
    process.env.ARBITRUM_SEPOLIA_RPC_URL = `http://127.0.0.1:9/v2/${KEY}`;
    t = await createTestApp();
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env.ARBITRUM_SEPOLIA_RPC_URL;
    else process.env.ARBITRUM_SEPOLIA_RPC_URL = previous;
    await t?.close();
  });
  afterEach(() => vi.restoreAllMocks());

  it('GET /public/status with the RPC down logs the probe failure WITHOUT the URL', async () => {
    const lines: string[] = [];
    for (const level of ['warn', 'error', 'log', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    }
    t.app.get(PublicStatusService).invalidate?.();
    const res = await t.http().get('/public/status').expect(200);
    expect(res.status).toBe(200);
    const probe = lines.filter((l) => l.includes('chain probe failed'));
    expect(probe.length, `the probe path must have run: ${lines.join(' | ').slice(0, 300)}`).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(KEY);
    expect(lines.join('\n')).not.toMatch(/127\.0\.0\.1:9/);
    // the public body never carries it either
    expect(JSON.stringify(res.body)).not.toContain(KEY);
  }, 60_000);
});

describe('security#6 / #11 / #7: least privilege on the compliance register, the KYC detail and the audit feed', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });
  const login = async (role: Parameters<typeof createAdmin>[1], name = `${role}-${uid()}`) => {
    const a = await createAdmin(t, role, name);
    return { id: a.id, name, token: await adminLogin(t, a, 0) };
  };

  it('the self-exclusion register: the @handle only with users.pii.read; the handle search the same', async () => {
    const player = await newPlayer(t);
    await t.prisma.rgSelfExclusion.create({
      data: { userId: player.userId, duration: '7d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 6 * 86_400_000) },
    });
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: player.userId } });
    const handle = user.handle!;
    const list = async (a: { token: string }, q?: string) =>
      (await t.http().get('/admin/compliance/self-exclusions').query(q ? { q, view: 'active', pageSize: 100 } : { view: 'active', pageSize: 100 }).set(bearer(a.token)).expect(200)).body as {
        items: { player: { publicId: string; handle: string | null } }[];
        controls: { canSeePersonalData: boolean };
      };
    const roles = {
      compliance: await login('compliance'), // holds users.pii.read
      superAdmin: await login('super_admin'),
      readOnly: await login('read_only'), // rg.read + aml.read, NO users.pii.read
    };
    for (const a of [roles.compliance, roles.superAdmin]) {
      const r = await list(a, handle);
      expect(r.controls.canSeePersonalData).toBe(true);
      expect(r.items.find((i) => i.player.publicId === user.publicId)?.player.handle).toBe(handle);
    }
    // the auditor: the list and the response never carry the handle, and a search by handle finds nothing
    const noName = await list(roles.readOnly);
    expect(noName.controls.canSeePersonalData).toBe(false);
    expect(noName.items.length).toBeGreaterThan(0);
    expect(noName.items.every((i) => i.player.handle === null)).toBe(true);
    expect(JSON.stringify(noName)).not.toContain(handle);
    const byHandle = await list(roles.readOnly, handle);
    expect(byHandle.items).toEqual([]);
    expect(JSON.stringify(byHandle)).not.toContain(handle);
    // …but the pseudonymous GP- id works for everybody
    const byId = await list(roles.readOnly, user.publicId);
    expect(byId.items.map((i) => i.player.publicId)).toContain(user.publicId);
    expect(byId.items.every((i) => i.player.handle === null)).toBe(true);
  });

  it('the KYC detail: canDecide follows the caller\'s own kyc.review (Support reads, cannot decide)', async () => {
    const player = await newPlayer(t);
    const rec = await t.prisma.kycRecord.create({ data: { userId: player.userId, level: 'level_1', status: 'pending', provider: 'demo', providerRef: `fx16-${uid()}` } });
    const view = async (a: { token: string }) => (await t.http().get(`/admin/compliance/kyc/${rec.id}`).set(bearer(a.token)).expect(200)).body as { canDecide: boolean };
    expect((await view(await login('compliance'))).canDecide).toBe(true);
    expect((await view(await login('super_admin'))).canDecide).toBe(true);
    expect((await view(await login('support'))).canDecide).toBe(false);
    expect((await view(await login('read_only'))).canDecide).toBe(false);
    // …and the decision route agrees with what it said
    const support = await login('support');
    await t.http().post(`/admin/compliance/kyc/${rec.id}/decision`).set(bearer(support.token)).send({ decision: 'approve', reason: 'fx16 probe', mfaCode: '123456' }).expect(403);
  });

  it('the audit feed per role: restriction / kyc / rg free text, delivered counts, staff source IPs', async () => {
    const audit = t.app.get(AuditService);
    const target = `fx16-${uid()}`;
    const actor = await createAdmin(t, 'compliance', 'Feed actor');
    const row = (action: string, extra: Record<string, unknown> = {}) =>
      audit.record({
        actorType: 'admin',
        actorId: actor.id,
        actorLabel: 'Feed actor',
        action,
        targetType: 'fx16_probe',
        targetId: target,
        reason: 'restrict: player seems to have a gambling problem, sister called',
        ip: '203.0.113.9',
        metadata: { note: 'free text of the agent', ref: 'R-1' },
        ...extra,
      });
    await row('user.restriction.applied');
    await row('kyc.reject');
    await row('user.rg.cooling_off');
    await row('withdrawal.approved');
    await audit.record({ actorType: 'system', action: 'marketing.dispatched', targetType: 'fx16_probe', targetId: target, metadata: { ref: 'AN-9999', version: 1, delivered: 412, batch: 1, notice: 'regulatory', audience: 'all_active_accounts' } });
    const feed = async (role: Parameters<typeof createAdmin>[1]) => {
      const a = await login(role);
      const res = await t.http().get('/admin/audit-logs').query({ targetType: 'fx16_probe', targetId: target, pageSize: 50 }).set(bearer(a.token)).expect(200);
      return Object.fromEntries((res.body.items as { action: string; reason: string | null; ip: string | null; actorLabel: string | null; metadata: Record<string, unknown> }[]).map((r) => [r.action, r]));
    };
    const finance = await feed('finance');
    for (const action of ['user.restriction.applied', 'kyc.reject', 'user.rg.cooling_off']) {
      expect(finance[action]?.reason, action).toBeNull();
      expect(finance[action]?.metadata.note, action).toBeUndefined();
      expect(finance[action]?.metadata.ref, action).toBe('R-1');
      expect(finance[action]?.actorLabel, action).toBe('Feed actor');
      expect(finance[action]?.ip, action).toBeNull();
    }
    expect(finance['withdrawal.approved']?.reason).toMatch(/sister called/); // an ordinary row keeps its reason
    expect(finance['withdrawal.approved']?.ip).toBeNull();
    expect(finance['marketing.dispatched']?.metadata.delivered).toBeUndefined();
    expect(finance['marketing.dispatched']?.metadata.ref).toBe('AN-9999');
    for (const role of ['compliance', 'read_only', 'super_admin'] as const) {
      const f = await feed(role);
      for (const action of ['user.restriction.applied', 'kyc.reject', 'user.rg.cooling_off']) expect(f[action]?.reason, `${role} ${action}`).toMatch(/sister called/);
      expect(f['marketing.dispatched']?.metadata.delivered, role).toBe(412);
    }
    expect((await feed('compliance'))['withdrawal.approved']?.ip).toBe('203.0.113.9'); // compliance holds system.config.manage
    expect((await feed('read_only'))['withdrawal.approved']?.ip).toBeNull();
  });
});
