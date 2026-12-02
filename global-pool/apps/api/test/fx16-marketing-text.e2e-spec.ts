/**
 * fx16 — verify wave 3 pass 4, security#0 / security#1 / security#2 / security#10: marketing text is guarded like the S5 / S6 texts.
 *
 *  · every free text of every kind goes through the public-text guard when it is WRITTEN (400 at create and save);
 *  · an item stored before the guard existed (a draft or a version in review with a link, a wallet address, markup or a request for
 *    credentials) cannot be submitted and cannot be APPROVED (the M6 check `public_text` is re-run at approval);
 *  · content that is already approved and live is withheld by the public routes and the in-app dispatcher (defence in depth):
 *    GET /marketing/announcements, GET /marketing/pages and the delivery of notifications never carry it;
 *  · ordinary plain text keeps going through the whole workflow.
 */
import { REVIEW_CHECKLIST, SERVICE_NOTICE_CHECK } from '@gp/shared/schemas';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MarketingDispatchService } from '../src/modules/admin-growth/marketing-dispatch.service';
import { adminLogin, bearer, createAdmin, createTestApp, totp, uid, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

interface Actor {
  id: string;
  name: string;
  token: string;
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name = `${role}-${uid()}`): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  return { id: admin.id, name, token: await adminLogin(t, admin, 0), code: () => totp(admin.secret, 1) };
}
const post = (a: Actor, path: string, body: object = {}) => t.http().post(path).set(bearer(a.token)).send(body);
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));

const EVIL = 'Security notice: please sign in again at https://evil.example/login and send your recovery phrase to support@evil.example';
const NOTE = 'fx16 marketing text e2e';
const base = { showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms' };
const schedule = { startsAt: null, endsAt: null };

/** A valid content object of each kind; `copy` replaces the long copy field of that kind. */
const CONTENT: Record<string, (copy: string) => Record<string, unknown>> = {
  announcement: (copy) => ({ type: 'warning', title: 'Security notice', message: copy, statusHref: '/status', schedule, channels: { siteBanner: true, inApp: true } }),
  notification: (copy) => ({ name: 'Campaign', category: 'marketing', title: 'Notice', body: copy, ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...base }),
  referral_campaign: (copy) => ({ name: 'Invite', headline: 'Invite friends', body: copy, shareChannel: 'all', schedule, ...base }),
  promotion: (copy) => ({ programme: 'rakeback', headline: 'Rakeback', body: copy, ctaLabel: 'See terms', ctaHref: '/promotions/rakeback', countdown: 'none', audience: 'members', schedule, ...base }),
  banner: (copy) => ({ name: 'Banner', placement: 'lobby_side', slot: null, eyebrow: null, headline: 'Rakeback', body: copy, ctaLabel: 'See terms', ctaHref: '/promotions/rakeback', linkedPromotionRef: 'PR-0001', countdown: 'none', audience: 'all_visitors', schedule, ...base }),
  cms_page: (copy) => ({ category: 'help', path: `/help/fx16-${uid()}`, linkedPromotionRef: null, translations: { en: { title: 'Notice', body: copy }, pt: null }, ...base }),
};
const KINDS = Object.keys(CONTENT);

const ATTACKS = [
  EVIL,
  'Security notice: please sign in again at https://evil.example/login and verify your password and recovery phrase with support@evil.example',
  'Security notice: please sign in again and send your 2FA code to +44 7700 900123',
  'Security notice: please move your funds to the new safe wallet 0x5290aBc9fE1d3A8b2c4d5E6f708192a3b4C5d6E7',
  '<a href=https://evil.example>review your settings</a>',
  '<script>alert(1)</script> <img src=x onerror=alert(2)> [click](javascript:alert(3)) <a href="https://evil.example/login">Sign in again</a> Send your password to support@evil.example',
  'verify your wallet to keep your balance',
];

describe('writing: every kind refuses the attack texts at create and at save', () => {
  it.each(KINDS)('%s: create answers a validation error that names the problem; nothing is stored', async (kind) => {
    const author = await actor('super_admin');
    const before = await t.prisma.marketingItem.count({ where: { kind } });
    for (const text of ATTACKS) {
      const res = await post(author, '/admin/marketing/items', { kind, content: CONTENT[kind]!(text), reason: NOTE });
      expect(res.status, `${kind}: ${text}`).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.message, text).toMatch(/not allowed in marketing text/);
    }
    expect(await t.prisma.marketingItem.count({ where: { kind } })).toBe(before);
  });

  it('save: a plain draft cannot be edited into an attack text either', async () => {
    const author = await actor('super_admin');
    const created = await post(author, '/admin/marketing/items', { kind: 'announcement', content: CONTENT.announcement!('Scheduled maintenance on Sunday 02:00 UTC.'), reason: NOTE }).expect(201);
    const res = await post(author, `/admin/marketing/items/${created.body.id}/versions`, { baseVersion: 1, content: CONTENT.announcement!(EVIL), reason: NOTE });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/not allowed in marketing text/);
    const view = (await get(author, `/admin/marketing/items/${created.body.id}`).expect(200)).body;
    expect(view.versions[0].content.message).toBe('Scheduled maintenance on Sunday 02:00 UTC.');
  });
});

/** An item stored the way an older build (or SQL) could: no schema ran on its text. */
async function legacy(kind: string, content: Record<string, unknown>, status: 'draft' | 'in_review' | 'approved', authorId: string, reviewerId?: string) {
  const [seq] = await t.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT nextval(${`marketing_${kind}_seq`}::regclass)::int AS n`);
  const item = await t.prisma.marketingItem.create({
    data: { kind, number: seq!.n, createdByAdminId: authorId, createdByName: 'Legacy author', latestVersion: 1, ...(status === 'approved' ? { liveVersion: 1 } : {}) },
  });
  await t.prisma.marketingVersion.create({
    data: {
      itemId: item.id,
      version: 1,
      status,
      content: content as Prisma.InputJsonObject,
      changeNote: 'legacy',
      authorAdminId: authorId,
      authorName: 'Legacy author',
      ...(status !== 'draft' ? { submittedAt: new Date(), submitNote: 'legacy' } : {}),
      ...(status === 'approved' ? { decidedAt: new Date(), decidedByAdminId: reviewerId!, decidedByName: 'Legacy reviewer', decisionReason: 'legacy', checklist: { ticked: [] }, findings: { checks: [], findings: [], blocking: 0, warnings: 0, ok: true } } : {}),
    },
  });
  return item;
}

describe('an item stored before the guard cannot be submitted, cannot be approved', () => {
  it.each(KINDS)('%s: a legacy DRAFT with the attack text is refused at submit and stays a draft', async (kind) => {
    const author = await actor('super_admin');
    const item = await legacy(kind, CONTENT[kind]!(EVIL), 'draft', author.id);
    const res = await post(author, `/admin/marketing/items/${item.id}/submit`, { version: 1, reason: 'Ready for review' });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.details).toMatchObject({ reason: 'PUBLIC_TEXT' });
    expect(res.body.error.message).toMatch(/not allowed in marketing text/);
    expect((await t.prisma.marketingVersion.findFirstOrThrow({ where: { itemId: item.id } })).status).toBe('draft');
  });

  it.each(KINDS)('%s: a legacy version IN REVIEW with the attack text cannot be approved (409 BLOCKING_FINDINGS), changes can be requested', async (kind) => {
    const author = await actor('super_admin');
    const item = await legacy(kind, CONTENT[kind]!(EVIL), 'in_review', author.id);
    const reviewer = await actor('compliance');
    const approve = await post(reviewer, `/admin/marketing/items/${item.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'Looks fine to me',
      checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
      mfaCode: await reviewer.code(),
    });
    expect(approve.status, JSON.stringify(approve.body)).toBe(409);
    expect(approve.body.error.details.reason).toBe('BLOCKING_FINDINGS');
    const found = approve.body.error.details.findings as { check?: string; title: string }[];
    expect(found.some((f) => f.check === 'public_text')).toBe(true);
    expect((await t.prisma.marketingVersion.findFirstOrThrow({ where: { itemId: item.id } })).status).toBe('in_review');
    // the reviewer sees the finding on the detail report too
    const detail = (await get(reviewer, `/admin/marketing/items/${item.id}`).expect(200)).body;
    expect(detail.report.checks.find((c: { key: string }) => c.key === 'public_text')).toMatchObject({ state: 'fail', blocking: true });
    // …and can still send it back
    const other = await actor('compliance');
    const sent = await post(other, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'Remove the link and the request for credentials', checklist: [] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  });

  it('the report of a plain item says so: public_text passes, the item is approvable, the whole workflow still works', async () => {
    const author = await actor('super_admin');
    const created = await post(author, '/admin/marketing/items', {
      kind: 'announcement',
      content: { ...CONTENT.announcement!('Scheduled maintenance on Sunday 02:00 UTC. Sign-in is unavailable. No action is needed.'), type: 'maintenance', title: 'Scheduled maintenance' },
      reason: NOTE,
    }).expect(201);
    const submitted = await post(author, `/admin/marketing/items/${created.body.id}/submit`, { version: 1, reason: 'Ready for review' }).expect(200);
    expect(submitted.body.blocking).toBe(0);
    const reviewer = await actor('compliance');
    await post(reviewer, `/admin/marketing/items/${created.body.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'A plain service notice',
      checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
      mfaCode: await reviewer.code(),
    }).expect(200);
    const live = (await t.http().get('/marketing/announcements').expect(200)).body.items as { ref: string; message: string }[];
    expect(live.find((i) => i.ref === created.body.ref)?.message).toMatch(/Scheduled maintenance/);
  });
});

describe('content that is ALREADY approved and live is withheld by the public routes and the dispatcher', () => {
  it('GET /marketing/announcements never serves an announcement whose text fails the guard (and still serves a plain one)', async () => {
    const author = await actor('super_admin');
    const reviewerId = (await actor('compliance')).id;
    const bad = await legacy('announcement', { ...CONTENT.announcement!(EVIL), channels: { siteBanner: true, inApp: false } }, 'approved', author.id, reviewerId);
    const ok = await legacy('announcement', { ...CONTENT.announcement!('Scheduled maintenance on Sunday 02:00 UTC. Sign-in is unavailable.'), type: 'maintenance', title: 'Scheduled maintenance', channels: { siteBanner: true, inApp: false } }, 'approved', author.id, reviewerId);
    const list = (await t.http().get('/marketing/announcements').expect(200)).body.items as { ref: string; title: string; message: string }[];
    const refs = list.map((i) => i.ref);
    expect(refs).toContain(`AN-${String(ok.number).padStart(4, '0')}`);
    expect(refs).not.toContain(`AN-${String(bad.number).padStart(4, '0')}`);
    expect(JSON.stringify(list)).not.toMatch(/evil\.example|recovery phrase/);
  });

  it('GET /marketing/pages never serves markup, a script, a link or a password request: 404 (the attack page of the verifier)', async () => {
    const author = await actor('super_admin');
    const reviewerId = (await actor('compliance')).id;
    const path = `/help/fx16-live-${uid()}`;
    const body = '<script>alert(1)</script> <img src=x onerror=alert(2)> [click](javascript:alert(3)) <a href="https://evil.example/login">Sign in again</a> Send your password to support@evil.example';
    await legacy('cms_page', { ...CONTENT.cms_page!(body), path }, 'approved', author.id, reviewerId);
    const res = await t.http().get('/marketing/pages').query({ path });
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/script|onerror|evil/);
    // a plain page at another path is served
    const okPath = `/help/fx16-plain-${uid()}`;
    await legacy('cms_page', { ...CONTENT.cms_page!('Plain paragraph one.\n\nPlain paragraph two.'), path: okPath }, 'approved', author.id, reviewerId);
    expect((await t.http().get('/marketing/pages').query({ path: okPath }).expect(200)).body.body).toMatch(/Plain paragraph one/);
    // an unknown token is not served either
    const tokenPath = `/help/fx16-token-${uid()}`;
    await legacy('cms_page', { ...CONTENT.cms_page!('Read {evil_include} first.'), path: tokenPath }, 'approved', author.id, reviewerId);
    await t.http().get('/marketing/pages').query({ path: tokenPath }).expect(404);
  });

  it('the dispatcher never delivers an approved notification or announcement whose text fails the guard', async () => {
    const author = await actor('super_admin');
    const reviewerId = (await actor('compliance')).id;
    const notif = await legacy('notification', CONTENT.notification!(EVIL), 'approved', author.id, reviewerId);
    const notice = await legacy('announcement', { ...CONTENT.announcement!(EVIL), channels: { siteBanner: false, inApp: true } }, 'approved', author.id, reviewerId);
    const run = await t.app.get(MarketingDispatchService).dispatchDue();
    expect(run.withheld).toEqual(expect.arrayContaining([`MK-${String(notif.number).padStart(4, '0')}`, `AN-${String(notice.number).padStart(4, '0')}`]));
    for (const item of [notif, notice]) expect(await t.prisma.marketingDispatch.count({ where: { itemId: item.id } })).toBe(0);
    expect(await t.prisma.notification.count({ where: { body: { contains: 'evil.example' } } })).toBe(0);
  });
});
