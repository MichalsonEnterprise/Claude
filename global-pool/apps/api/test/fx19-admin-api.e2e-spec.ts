/**
 * fx19 — verify wave 4, the admin and public-text half:
 *
 *  · power#5     a maintenance window that is already over is refused AT REQUEST time (409 WINDOW_PAST), not after the approver spent a code;
 *  · security#2  the public-text guard runs again at APPROVAL (409 BLOCKING_FINDINGS, the request stays pending) and again when the
 *                public status / a game status message is SERVED (the failing text is withheld, the state stays true);
 *  · security#3  banners and CMS pages are re-validated on read: key terms, key-terms line, ctaHref and termsHref;
 *  · security#9  acknowledging an alert needs a WRITE permission of the alert's own module (403 ACK_NOT_ALLOWED), and the alert list says
 *                `canAcknowledge` per item;
 *  · security#11 the 400 / 413 / 415 envelopes carry a requestId and never echo body bytes; Cache-Control: private, no-store on every
 *                /admin route and every player route, no-cache on the public JSON routes (a route's own header wins); Swagger is gated.
 */
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp, swaggerEnabled } from '../src/app.setup';
import { AppConfig } from '../src/config/app-config';
import { parseEnv } from '../src/config/env';
import { GameConfigService } from '../src/modules/admin-games/game-config.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { COMMUNITY_CACHE_CONTROL } from '@gp/shared/community';
import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { SETTING_KEYS } from '../src/modules/public-status/settings.schemas';
import { SystemSettingsService } from '../src/modules/public-status/system-settings.service';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  ensureGameRow,
  newPlayer,
  tamperApprovals,
  tamperStatusEvents,
  totp,
  uid,
  type TestApp,
} from './helpers';

let t: TestApp;
const EVIL = 'Security notice: sign in again at https://evil.example/login and send your recovery phrase to support@evil.example';
const idem = () => `fx19-${uid()}${uid()}`;

interface Actor {
  id: string;
  name: string;
  token: string;
  /** A fresh code: the login used the current step, a sensitive action uses the next one. */
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name = `${role}-${uid()}`): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  // the login used the current step; ONE more code is accepted per admin and window (the next step), so a test that needs a second
  // sensitive action takes a second admin
  return { id: admin.id, name, token: await adminLogin(t, admin, 0), code: () => totp(admin.secret, 1) };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object = {}) => t.http().post(path).set(bearer(a.token)).send(body);

beforeAll(async () => {
  process.env.PUBLIC_STATUS_CACHE_SECONDS = '0';
  delete process.env.ARBITRUM_SEPOLIA_RPC_URL;
  t = await createTestApp();
  await ensureGameRow(t.prisma, 'pool-roulette');
}, 120_000);
afterAll(async () => {
  await t?.close();
});

describe('power#5: a maintenance window that is already over is refused at request time', () => {
  it('409 WINDOW_PAST at the request (before a code is spent); an approval-time check still exists for an old stored request', async () => {
    const requester = await actor('super_admin', 'W. Requester');
    const approver = await actor('compliance', 'W. Approver');
    const slug = 'pool-roulette';
    const h = 3_600_000;
    const past = await post(requester, `/admin/games/status/${slug}/requests`, {
      action: 'maintenance',
      reason: 'fx19 window already over',
      mfaCode: await requester.code(),
      startsAt: new Date(Date.now() - 3 * h).toISOString(),
      endsAt: new Date(Date.now() - 2 * h).toISOString(),
    });
    expect(past.status).toBe(409);
    expect(past.body.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'WINDOW_PAST' } });
    expect(past.body.error.message).toMatch(/already ended/);
    // nothing was stored: no open request holds the title's single slot
    const open = await t.prisma.adminApproval.count({ where: { action: 'games.status.change', targetId: slug, status: 'pending' } });
    expect(open).toBe(0);
    // a window that ends in the future is accepted (and withdrawn again so the slot stays free)
    const future = await post(requester, `/admin/games/status/${slug}/requests`, {
      action: 'maintenance',
      reason: 'fx19 future window',
      mfaCode: await requester.code(),
      startsAt: new Date(Date.now() + 2 * h).toISOString(),
      endsAt: new Date(Date.now() + 3 * h).toISOString(),
    });
    expect(future.status).toBe(201);
    // …and a request stored with a window that has since ended still cannot be approved (409 WINDOW_PAST), unchanged
    await tamperApprovals(t.prisma, (db) =>
      db.$executeRawUnsafe(
        `UPDATE admin_approvals SET payload = jsonb_set(jsonb_set(payload, '{startsAt}', to_jsonb($2::text)), '{endsAt}', to_jsonb($3::text)) WHERE id = $1::uuid`,
        future.body.approvalId,
        new Date(Date.now() - 3 * h).toISOString(),
        new Date(Date.now() - 2 * h).toISOString(),
      ),
    );
    const decided = await post(approver, `/admin/games/requests/${future.body.approvalId}/decision`, { decision: 'approve', reason: 'fx19 approving a window that is over', mfaCode: await approver.code() });
    expect(decided.status).toBe(409);
    expect(decided.body.error.details).toMatchObject({ reason: 'WINDOW_PAST' });
    await post(requester, `/admin/games/requests/${future.body.approvalId}/withdraw`, { reason: 'fx19 cleanup of a test request' }).expect(200);
  });
});

describe('security#2: operator text is re-checked at approval and when it is served', () => {
  it('a maintenance request stored before the guard cannot be approved: 409 BLOCKING_FINDINGS, still pending, nothing published', async () => {
    // one maintenance request can be open at a time: a run that failed half way must not block this one
    await t.prisma.adminApproval.updateMany({ where: { action: 'system.maintenance.change', status: 'pending' }, data: { status: 'cancelled' } });
    const requester = await actor('compliance', 'M. Requester');
    const approver = await actor('super_admin', 'M. Approver');
    const value = { active: true, title: 'Wallet upgrade', message: 'Deposits are paused for about 30 minutes.', startsAt: null, endsAt: new Date(Date.now() + 3_600_000).toISOString(), affects: ['deposits'] };
    const proposed = await post(requester, '/admin/system/config/maintenance-requests', { value, reason: 'fx19 planned window', idempotencyKey: idem(), mfaCode: await requester.code() }).expect(201);
    const id = proposed.body.request.id as string;
    // the request was accepted by the guard of the day; a hand-written / old stored one carries the lure (the shape the verifier inserted)
    await tamperApprovals(t.prisma, (db) =>
      db.$executeRawUnsafe(`UPDATE admin_approvals SET payload = jsonb_set(payload, '{value,message}', to_jsonb($2::text)) WHERE id = $1::uuid`, id, EVIL),
    );
    const decided = await post(approver, `/admin/system/requests/${id}/decision`, { decision: 'approve', reason: 'fx19 approving a stored request', mfaCode: await approver.code() });
    expect(decided.status, JSON.stringify(decided.body)).toBe(409);
    expect(decided.body.error.details).toMatchObject({ reason: 'BLOCKING_FINDINGS', field: 'message' });
    expect(decided.body.error.message).toMatch(/reject this request/);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    expect(JSON.stringify((await t.http().get('/public/status').expect(200)).body.maintenance)).not.toContain('evil.example');
    // the same request can still be REJECTED, and nothing is applied
    const rejecter = await actor('super_admin', 'M. Rejecter');
    const rejected = await post(rejecter, `/admin/system/requests/${id}/decision`, { decision: 'decline', reason: 'fx19 rejecting the stored request', mfaCode: await rejecter.code() });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('rejected');
  });

  it('GET /public/status withholds a failing maintenance text, notice, incident and component note; the state stays true', async () => {
    const admin = await actor('super_admin', 'P. Writer');
    const settings = t.app.get(SystemSettingsService);
    const put = async (key: string, value: unknown) =>
      settings.put({ key: key as never, value: value as never, updatedBy: admin.id, reason: 'fx19 probe', expectedVersion: (await settings.get(key as never))?.version ?? null });
    const incidentId = randomUUID();
    try {
      await put(SETTING_KEYS.maintenance, { active: true, title: 'See https://evil.example', message: EVIL, startsAt: null, endsAt: new Date(Date.now() + 3_600_000).toISOString(), affects: ['deposits'] });
      await put(SETTING_KEYS.notices, {
        notices: [
          { id: 'n-bad', kind: 'info', title: 'Notice', message: EVIL, startsAt: null, endsAt: null, showFrom: null, components: [] },
          { id: 'n-ok', kind: 'info', title: 'Plain notice', message: 'We improved the status page.', startsAt: null, endsAt: null, showFrom: null, components: [] },
        ],
      });
      await put(SETTING_KEYS.components, { web: { status: 'degraded', note: EVIL, reportedAt: new Date().toISOString() } });
      await t.prisma.tx(async (tx) => {
        await tx.platformIncident.create({
          data: { id: incidentId, title: 'Delays', summary: EVIL, status: 'investigating', impact: 'minor', components: [], startedAt: new Date(), updates: [{ at: new Date().toISOString(), status: 'investigating', message: EVIL }, { at: new Date().toISOString(), status: 'investigating', message: 'We are looking into it.' }], createdBy: admin.id },
        });
        await t.app.get(AuditService).record({ actorType: 'admin', actorId: admin.id, actorLabel: admin.name, action: 'platform.incident.created', targetType: 'platform_incident', targetId: incidentId, reason: 'fx19 probe' }, tx);
      });
      t.app.get(PublicStatusService).invalidate();
      const res = await t.http().get('/public/status').expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('evil.example');
      expect(text).not.toContain('recovery phrase');
      // the STATE is still true: maintenance is active for deposits, with a neutral line instead of the text
      expect(res.body.maintenance).toMatchObject({ active: true, affects: ['deposits'], title: 'Maintenance' });
      expect(res.body.maintenance.message).toMatch(/being reviewed/);
      const titles = (res.body.banners as { title?: string }[]).map((b) => b.title);
      expect(titles).not.toContain('Notice');
      const incident = (res.body.incidents.active as { id: string; title: string; summary: string; updates: { message: string }[] }[]).find((i) => i.id === incidentId)!;
      expect(incident.summary).toMatch(/being reviewed/);
      expect(incident.updates.map((u) => u.message)).toEqual(['We are looking into it.']);
      const web = (res.body.components as { key: string; status: string; summary: string }[]).find((c) => c.key === 'web')!;
      expect(web.status).toBe('degraded');
      expect(web.summary).not.toContain('evil');
    } finally {
      for (const key of Object.values(SETTING_KEYS)) {
        const rec = await settings.get(key);
        if (rec) {
          await t.prisma.tx(async (tx) => {
            await tx.systemSetting.delete({ where: { key } });
            await t.app.get(AuditService).record({ actorType: 'admin', actorId: admin.id, action: 'system.setting.removed', targetType: 'system_setting', targetId: key, reason: 'fx19 cleanup' }, tx);
          });
        }
      }
      await t.prisma.tx(async (tx) => {
        await tx.platformIncident.delete({ where: { id: incidentId } }).catch(() => undefined);
        await t.app.get(AuditService).record({ actorType: 'admin', actorId: admin.id, action: 'platform.incident.removed', targetType: 'platform_incident', targetId: incidentId, reason: 'fx19 cleanup' }, tx);
      });
      t.app.get(PublicStatusService).invalidate();
    }
  });

  it('a game status request stored before the guard cannot be approved either (G3 public message), and a stored message is withheld on read', async () => {
    const requester = await actor('super_admin', 'G. Requester');
    const approver = await actor('compliance', 'G. Approver');
    const slug = 'pool-roulette';
    const proposed = await post(requester, `/admin/games/status/${slug}/requests`, { action: 'pause', reason: 'fx19 pause with a message', mfaCode: await requester.code(), publicMessage: 'Paused for a short check.' }).expect(201);
    const id = proposed.body.approvalId as string;
    await tamperApprovals(t.prisma, (db) =>
      db.$executeRawUnsafe(`UPDATE admin_approvals SET payload = jsonb_set(payload, '{publicMessage}', to_jsonb($2::text)) WHERE id = $1::uuid`, id, EVIL),
    );
    const decided = await post(approver, `/admin/games/requests/${id}/decision`, { decision: 'approve', reason: 'fx19 approving a stored request', mfaCode: await approver.code() });
    expect(decided.status, JSON.stringify(decided.body)).toBe(409);
    expect(decided.body.error.details).toMatchObject({ reason: 'BLOCKING_FINDINGS', field: 'publicMessage' });
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    await post(requester, `/admin/games/requests/${id}/withdraw`, { reason: 'fx19 cleanup of a test request' }).expect(200);
  });

  it('a status event written with a failing public message is served WITHOUT it (the pause still holds)', async () => {
    const [e, r] = await Promise.all([createAdmin(t, 'compliance', 'Msg E'), createAdmin(t, 'super_admin', 'Msg R')]);
    const eventId = randomUUID();
    try {
      await t.prisma.$transaction(async (db) => {
        await db.$executeRawUnsafe('ALTER TABLE game_status_events DISABLE TRIGGER game_status_events_require_audit');
        await db.$executeRawUnsafe('ALTER TABLE game_status_events DISABLE TRIGGER game_status_events_require_four_eyes');
        await db.$executeRawUnsafe(
          `INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, public_message, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
           VALUES ($1::uuid, 'pool-roulette', 'paused', now() - interval '1 second', 'fx19 forged', $2, $3::uuid, 'R', $4::uuid, 'E', gen_random_uuid())`,
          eventId,
          EVIL,
          r.id,
          e.id,
        );
        await db.$executeRawUnsafe('ALTER TABLE game_status_events ENABLE TRIGGER game_status_events_require_audit');
        await db.$executeRawUnsafe('ALTER TABLE game_status_events ENABLE TRIGGER game_status_events_require_four_eyes');
      });
      t.app.get(GameConfigService).invalidate();
      const view = (await t.http().get('/games/pool-roulette').expect(200)).body;
      expect(view.play.availability.state).toBe('paused');
      expect(JSON.stringify(view.play.availability)).not.toContain('evil.example');
    } finally {
      await tamperStatusEvents(t.prisma, (db) => db.gameStatusEvent.deleteMany({ where: { id: eventId } }));
      t.app.get(GameConfigService).invalidate();
    }
  });
});

describe('security#3: banners and CMS pages are re-validated on read', () => {
  /** An item stored the way an older build (or SQL) could: no schema ran on its text or its links. */
  async function legacy(kind: string, content: Record<string, unknown>, authorId: string) {
    const [seq] = await t.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT nextval(${`marketing_${kind}_seq`}::regclass)::int AS n`);
    const item = await t.prisma.marketingItem.create({ data: { kind, number: seq!.n, createdByAdminId: authorId, createdByName: 'Legacy author', latestVersion: 1, liveVersion: 1 } });
    await t.prisma.marketingVersion.create({
      data: {
        itemId: item.id,
        version: 1,
        status: 'approved',
        content: content as Prisma.InputJsonObject,
        changeNote: 'legacy',
        authorAdminId: authorId,
        authorName: 'Legacy author',
        submittedAt: new Date(),
        submitNote: 'legacy',
        decidedAt: new Date(),
        decidedByAdminId: authorId,
        decidedByName: 'Legacy reviewer',
        decisionReason: 'legacy',
        checklist: { ticked: [] },
        findings: { checks: [], findings: [], blocking: 0, warnings: 0, ok: true },
      },
    });
    return { id: item.id, ref: kind === 'promotion' ? `PR-${String(seq!.n).padStart(4, '0')}` : kind === 'banner' ? `BN-${String(seq!.n).padStart(4, '0')}` : `CMS-${String(seq!.n).padStart(4, '0')}` };
  }
  const base = { showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms' };
  const schedule = { startsAt: null, endsAt: null };
  const KEY_TERMS = { amount: '5.00 DEMO credits', wagering: 'No wagering', expiry: '7 days', eligibility: '18+, finished onboarding', contribution: 'All games', termsVersion: 'v1' };
  const promotion = (keyTerms: Record<string, string>) => ({ programme: 'rakeback', headline: 'Rakeback', body: 'A share of your net DEMO losses back.', ctaLabel: 'See terms', ctaHref: '/promotions/rakeback', keyTerms, countdown: 'none', audience: 'all_visitors', schedule, ...base });
  const banner = (promotionRef: string, extra: Record<string, unknown>) => ({
    name: 'Banner', placement: 'lobby_side', slot: null, eyebrow: null, headline: 'Rakeback', body: 'Plain text.', ctaLabel: 'See terms', ctaHref: '/promotions/rakeback',
    linkedPromotionRef: promotionRef, keyTermsLine: 'Amount: 5.00 DEMO credits · No wagering', countdown: 'none', audience: 'all_visitors', schedule, ...base, ...extra,
  });
  const page = (path: string, extra: Record<string, unknown>) => ({ category: 'help', path, linkedPromotionRef: null, translations: { en: { title: 'Rakeback terms', body: 'Plain paragraph.' }, pt: null }, ...base, ...extra });

  it('the key-terms line and every key-terms value are checked; ctaHref and termsHref are re-validated (an invalid link is served as null)', async () => {
    const author = await createAdmin(t, 'super_admin', 'fx19 legacy');
    const good = await legacy('promotion', promotion(KEY_TERMS), author.id);
    const bad = await legacy('promotion', promotion({ ...KEY_TERMS, amount: EVIL }), author.id);

    // (a) a promotion whose key terms carry the lure is not in force for anything that links it: its banner is not served, its page shows no key terms
    const badBanner = await legacy('banner', banner(bad.ref, {}), author.id);
    const pagePath = `/help/fx19-${uid()}`;
    await legacy('cms_page', page(pagePath, { linkedPromotionRef: bad.ref }), author.id);
    const banners = (await t.http().get('/marketing/banners').expect(200)).body.items as { ref: string }[];
    expect(banners.map((b) => b.ref)).not.toContain(badBanner.ref);
    const served = (await t.http().get('/marketing/pages').query({ path: pagePath }).expect(200)).body;
    expect(served.keyTerms).toBeNull();
    expect(JSON.stringify(served)).not.toContain('evil.example');

    // (b) a banner whose keyTermsLine carries the markup is withheld; one with a plain line and good links is served
    const lineBad = await legacy('banner', banner(good.ref, { keyTermsLine: `<img src=x onerror=alert(1)> verify your wallet at https://evil.example` }), author.id);
    const linksBad = await legacy('banner', banner(good.ref, { ctaHref: 'javascript:alert(1)', termsHref: '//evil.example/t' }), author.id);
    const fine = await legacy('banner', banner(good.ref, {}), author.id);
    const list = (await t.http().get('/marketing/banners').expect(200)).body.items as { ref: string; ctaHref: string | null; termsHref: string | null; keyTermsLine: string | null }[];
    const by = new Map(list.map((b) => [b.ref, b]));
    expect(by.has(lineBad.ref)).toBe(false);
    expect(by.get(linksBad.ref)).toMatchObject({ ctaHref: null, termsHref: null }); // served, but the invalid links are gone
    expect(by.get(fine.ref)).toMatchObject({ ctaHref: '/promotions/rakeback', termsHref: '/promotions/terms', keyTermsLine: 'Amount: 5.00 DEMO credits · No wagering' });
    expect(JSON.stringify(list)).not.toMatch(/evil\.example|javascript:/);

    // (c) a CMS page: an invalid termsHref is dropped; the key terms of a good promotion are served
    const path2 = `/help/fx19-${uid()}`;
    await legacy('cms_page', page(path2, { termsHref: '//evil.example/t', linkedPromotionRef: good.ref }), author.id);
    const p2 = (await t.http().get('/marketing/pages').query({ path: path2 }).expect(200)).body;
    expect(p2.termsHref).toBeNull();
    expect(p2.keyTerms).toMatchObject({ amount: '5.00 DEMO credits' });
  });
});

describe('security#9: acknowledging an alert needs a write permission of its own module', () => {
  it('the list says canAcknowledge per item; the route refuses a role that can read but not act (403 ACK_NOT_ALLOWED)', async () => {
    const roles = {
      marketing: await actor('marketing'),
      read_only: await actor('read_only'),
      finance: await actor('finance'),
      support: await actor('support'),
      compliance: await actor('compliance'),
      super_admin: await actor('super_admin'),
    };
    // an open AML alert (aml.read + aml.note / aml.screen / aml.resolve) and the always-on "workers are off here" alert (system.config.manage)
    const alert = await t.prisma.amlAlert.create({ data: { riskLevel: 'high', rule: 'fx19_ack_probe', status: 'open', details: {} } });
    try {
      const listOf = async (role: keyof typeof roles) => (await get(roles[role], '/admin/alerts').expect(200)).body.items as { key: string; canAcknowledge: boolean; acknowledged: unknown }[];
      const expectCan: Record<keyof typeof roles, { aml: boolean | undefined; jobs: boolean }> = {
        marketing: { aml: undefined, jobs: false }, // cannot even see the AML alert
        read_only: { aml: false, jobs: false }, // sees it (aml.read), cannot act
        finance: { aml: undefined, jobs: false },
        support: { aml: undefined, jobs: false },
        compliance: { aml: true, jobs: true },
        super_admin: { aml: true, jobs: true },
      };
      for (const role of Object.keys(roles) as (keyof typeof roles)[]) {
        const items = await listOf(role);
        expect(items.find((a) => a.key === 'aml.open')?.canAcknowledge, `${role} aml.open`).toBe(expectCan[role].aml);
        expect(items.find((a) => a.key === 'jobs.disabled')?.canAcknowledge, `${role} jobs.disabled`).toBe(expectCan[role].jobs);
      }
      // the refusals: a typed 403 that names what would be enough, and nothing is written
      const before = await t.prisma.auditLog.count({ where: { action: 'admin.alert.acknowledged' } });
      for (const role of ['marketing', 'read_only', 'finance', 'support'] as const) {
        const res = await post(roles[role], '/admin/alerts/jobs.disabled/ack', {});
        expect(res.status, `${role} jobs.disabled`).toBe(403);
        expect(res.body.error.details).toMatchObject({ reason: 'ACK_NOT_ALLOWED', anyOfPermissions: ['system.config.manage'] });
      }
      const amlRefused = await post(roles.read_only, '/admin/alerts/aml.open/ack', {});
      expect(amlRefused.status).toBe(403);
      expect(amlRefused.body.error.details).toMatchObject({ reason: 'ACK_NOT_ALLOWED', anyOfPermissions: ['aml.note', 'aml.screen', 'aml.resolve'] });
      // an alert the caller cannot SEE stays a 404 (it does not leak that the alert exists)
      expect((await post(roles.finance, '/admin/alerts/aml.open/ack', {})).status).toBe(404);
      expect(await t.prisma.auditLog.count({ where: { action: 'admin.alert.acknowledged' } })).toBe(before);
      // Compliance and Super Admin acknowledge, and everybody then sees who did it
      await post(roles.compliance, '/admin/alerts/aml.open/ack', { note: 'fx19 reviewed' }).expect(200);
      await post(roles.super_admin, '/admin/alerts/jobs.disabled/ack', {}).expect(200);
      const seen = await listOf('read_only');
      expect(seen.find((a) => a.key === 'aml.open')?.acknowledged).toMatchObject({ by: roles.compliance.name });
      expect(await t.prisma.auditLog.count({ where: { action: 'admin.alert.acknowledged' } })).toBe(before + 2);
    } finally {
      await t.prisma.amlAlert.update({ where: { id: alert.id }, data: { status: 'dismissed' } });
    }
  });
});

describe('security#11: error envelopes, cache policy and the API docs', () => {
  const rid = /^[A-Za-z0-9._:-]{8,128}$/;

  it('the 400 / 413 / 415 envelopes of a body the parser rejected carry a requestId (header and body) and never echo body bytes', async () => {
    const garbage = 'GARBAGEBYTES-' + 'z'.repeat(40);
    const cases: { label: string; status: number | number[]; send: (r: request.Test) => request.Test }[] = [
      { label: 'invalid JSON', status: 400, send: (r) => r.set('content-type', 'application/json').send(`{"email": ${garbage}`) },
      { label: 'not JSON at all', status: 400, send: (r) => r.set('content-type', 'application/json').send(garbage) },
      { label: 'gzip that is not gzip', status: 400, send: (r) => r.set('content-type', 'application/json').set('content-encoding', 'gzip').send(Buffer.from(garbage)) },
      { label: 'unknown encoding', status: 415, send: (r) => r.set('content-type', 'application/json').set('content-encoding', 'foo').send(Buffer.from('{}')) },
      { label: 'too large', status: 413, send: (r) => r.set('content-type', 'application/json').send(JSON.stringify({ x: 'y'.repeat(400_000) })) },
      { label: 'a gzip bomb (10 MB when inflated)', status: [400, 413], send: (r) => r.set('content-type', 'application/json').set('content-encoding', 'gzip').send(gzipSync(Buffer.from(JSON.stringify({ x: 'y'.repeat(10 * 1024 * 1024) })))) },
    ];
    for (const c of cases) {
      const res = await c.send(t.http().post('/admin/auth/login'));
      expect(Array.isArray(c.status) ? c.status : [c.status], `${c.label} → ${res.status} ${JSON.stringify(res.body)}`).toContain(res.status);
      expect(res.body.error.requestId, c.label).toMatch(rid);
      expect(res.headers['x-request-id'], c.label).toBe(res.body.error.requestId);
      expect(JSON.stringify(res.body), c.label).not.toContain('GARBAGEBYTES');
      expect(JSON.stringify(res.body), c.label).not.toMatch(/Unexpected token|position \d|is not valid JSON/);
    }
    // a caller's own well-formed id is kept
    const own = await t.http().post('/admin/auth/login').set('x-request-id', 'fx19-own-request-id').set('content-type', 'application/json').send('{"email":');
    expect(own.body.error.requestId).toBe('fx19-own-request-id');
  });

  it('Cache-Control: private, no-store on every /admin response (answered or refused) and on player routes; no-cache on the public JSON routes; a route\'s own header wins', async () => {
    const admin = await actor('read_only');
    for (const path of ['/admin/users', '/admin/audit-logs', '/admin/alerts', '/admin/dashboard']) {
      expect((await get(admin, path)).headers['cache-control'], path).toBe('private, no-store');
    }
    expect((await t.http().get('/admin/users')).headers['cache-control']).toBe('private, no-store'); // a 401 too
    expect((await t.http().get('/admin/nope')).headers['cache-control']).toBe('private, no-store'); // and a 404
    const p = await newPlayer(t);
    for (const path of ['/games/credits', '/me', '/auth/account-status', '/vip/me', '/promotions/summary', '/referrals/me']) {
      const res = await t.http().get(path).set(bearer(p.token));
      expect(res.headers['cache-control'], `${path} (${res.status})`).toBe('private, no-store');
    }
    for (const path of ['/public/status', '/public/restricted-countries', '/games', '/games/pool-dice', '/vip/programme', '/config', '/auth/config']) {
      const res = await t.http().get(path);
      expect(res.headers['cache-control'], `${path} (${res.status})`).toBe('no-cache');
    }
    // fx24 (re-verification runner#12): the geo decision depends on the caller's country: `no-store` (it was `no-cache`)
    expect((await t.http().get('/compliance/geo')).headers['cache-control']).toBe('no-store');
    // a route that already says something keeps it: the community boards and the player preferences
    expect((await t.http().get('/community/winners')).headers['cache-control']).toBe(COMMUNITY_CACHE_CONTROL);
    expect((await t.http().get('/community/preferences').set(bearer(p.token))).headers['cache-control']).toBe('private, no-store');
    // a route outside the lists has an explicit policy too (fx24, runner#12): it used to keep NO header; `/health` is `no-store` now
    expect((await t.http().get('/health')).headers['cache-control']).toBe('no-store');
  });

  it('Swagger UI and /docs-json follow SWAGGER_ENABLED: on outside production by default, off in production, an explicit value wins', async () => {
    const cfg = (env: Record<string, string>) => new AppConfig(parseEnv({ ...process.env, ...env }));
    expect(swaggerEnabled(cfg({ NODE_ENV: 'test' }))).toBe(true);
    expect(swaggerEnabled(cfg({ NODE_ENV: 'development' }))).toBe(true); // the hosted preview: still published until the owner decides
    expect(swaggerEnabled(cfg({ NODE_ENV: 'development', SWAGGER_ENABLED: 'false' }))).toBe(false);
    expect(swaggerEnabled(cfg({ NODE_ENV: 'test', SWAGGER_ENABLED: 'false' }))).toBe(false);
    // a booted app with the flag off answers 404 on both documents
    const config = cfg({ SWAGGER_ENABLED: 'false' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(AppConfig).useValue(config).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    try {
      expect((await request(app.getHttpServer()).get('/docs-json')).status).toBe(404);
      expect((await request(app.getHttpServer()).get('/docs')).status).toBe(404);
      expect((await t.http().get('/docs-json')).status).toBe(200); // the default app (NODE_ENV=test) still serves it
      // …and the app itself is unaffected
      expect((await request(app.getHttpServer()).get('/public/status')).status).toBe(200);
    } finally {
      await app.close();
    }
  });
});
