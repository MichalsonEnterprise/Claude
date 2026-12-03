/**
 * adm-growth › Marketing (ADM-M1…M6) against the real app + database. DEMO credits only.
 *
 *  · every item (banner, promotion, announcement, notification campaign, referral campaign, CMS page) is a draft → compliance
 *    review → approved, versioned; a version that left `draft` is immutable (database guard); the AUTHOR can never approve their
 *    own version (service AND database guard); approval needs a different admin with the review permission, a full checklist,
 *    a reason and a fresh 2FA code, and is refused while an automated check blocks;
 *  · promotion key terms (wagering, expiry, eligibility …) are never typed: the server stores the programme's published terms;
 *    an offer with missing / altered terms, a prohibited claim, a hidden 18+ badge or terms link, a looping countdown or an
 *    unapproved linked promotion cannot be approved;
 *  · what players see is the approved version in force on its REAL schedule: banners only while their promotion is in force, never
 *    in a restricted region and never for self-excluded players; announcements and CMS pages through public reads;
 *  · notification campaigns reach ONLY opted-in players who are not self-excluded / on a break; delivery is idempotent;
 *    announcements (service notices) reach every account;
 *  · no route edits a balance, wagering progress, ranking or prize, creates a bonus or sends marketing to a player who did not opt in.
 */
import { randomUUID } from 'node:crypto';

import { programmeKeyTerms, REVIEW_CHECKLIST, SERVICE_NOTICE_CHECK } from '@gp/shared/schemas';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AppConfig } from '../src/config/app-config';
import { parseEnv } from '../src/config/env';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { GrowthExportsService } from '../src/modules/admin-growth/growth-exports.service';
import { MarketingAudienceService } from '../src/modules/admin-growth/marketing-audience.service';
import { MarketingDispatchService } from '../src/modules/admin-growth/marketing-dispatch.service';
import { MarketingService } from '../src/modules/admin-growth/marketing.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { PrivyService } from '../src/modules/auth/privy.service';
import { GeoService } from '../src/modules/compliance/geo.service';
import {
  CONSENTS,
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  newPlayer,
  totp,
  uid,
  tamperGeoRules,
  type TestApp,
  type TestPlayer,
} from './helpers';

let t: TestApp;
let dispatch: MarketingDispatchService;
/** The same app behind a CDN that sets the country header (region checks). */
let cdn: TestApp;

beforeAll(async () => {
  t = await createTestApp();
  dispatch = t.app.get(MarketingDispatchService);
  const config = new AppConfig(parseEnv({ ...process.env, TRUST_PROXY: 'true', GEO_COUNTRY_HEADER: 'x-country' }));
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(AppConfig).useValue(config).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  cdn = { app, http: () => request(app.getHttpServer()), prisma: app.get(PrismaService), close: () => app.close() };
});
afterAll(async () => {
  await t?.close();
  await cdn?.close();
});

interface Actor {
  id: string;
  name: string;
  token: string;
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name?: string): Promise<Actor> {
  const label = name ?? `${role}-${uid()}`;
  const admin = await createAdmin(t, role, label);
  const token = await adminLogin(t, admin, 0);
  return { id: admin.id, name: label, token, code: () => totp(admin.secret, 1) };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object = {}) => t.http().post(path).set(bearer(a.token)).send(body);

const NOTE = 'First draft for the December campaign';
const base = {
  showAgeBadge: true,
  showTermsLink: true,
  termsHref: '/promotions/terms',
};
const promo = (over: Record<string, unknown> = {}) => ({
  programme: 'weekly_cashback',
  headline: 'Weekly cashback',
  body: '10% of your net DEMO losses of the week come back as DEMO credits.',
  ctaLabel: 'See how it works',
  ctaHref: '/promotions/rakeback',
  countdown: 'none',
  audience: 'members',
  schedule: { startsAt: null, endsAt: null },
  ...base,
  ...over,
});
const banner = (ref: string, over: Record<string, unknown> = {}) => ({
  name: `Cashback banner ${uid()}`,
  placement: 'lobby_side',
  slot: null,
  eyebrow: null,
  headline: '10% weekly cashback',
  body: null,
  ctaLabel: 'See details',
  ctaHref: '/promotions/rakeback',
  linkedPromotionRef: ref,
  countdown: 'none',
  audience: 'all_visitors',
  schedule: { startsAt: null, endsAt: null },
  ...base,
  ...over,
});
const announcement = (over: Record<string, unknown> = {}) => ({
  type: 'maintenance',
  title: `Scheduled maintenance ${uid()}`,
  message: 'Deposits and withdrawals are queued for up to 30 minutes. Balances are safe.',
  statusHref: '/status',
  schedule: { startsAt: null, endsAt: null },
  channels: { siteBanner: true, inApp: false },
  ...over,
});

interface Created {
  id: string;
  ref: string;
}
async function create(a: Actor, kind: string, content: object, reason = NOTE): Promise<Created> {
  const res = await post(a, '/admin/marketing/items', { kind, content, reason }).expect(201);
  return { id: res.body.id as string, ref: res.body.ref as string };
}
const submit = (a: Actor, id: string, version = 1, reason = 'Ready for review') =>
  post(a, `/admin/marketing/items/${id}/submit`, { version, reason });
/** A compliance reviewer (a NEW admin each time: each authenticator step is accepted once). */
async function approve(id: string, version = 1, reason = 'Terms, dates and audience checked') {
  const reviewer = await actor('compliance');
  return post(reviewer, `/admin/marketing/items/${id}/review`, {
    version,
    decision: 'approve',
    reason,
    // the five common items plus the announcement's service-notice item (extra ticks are harmless for the other kinds)
    checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
    mfaCode: await reviewer.code(),
  });
}
async function publish(a: Actor, kind: string, content: object): Promise<Created> {
  const item = await create(a, kind, content);
  await submit(a, item.id).expect(200);
  await approve(item.id).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(200));
  return item;
}
const detail = async (a: Actor, id: string) => (await get(a, `/admin/marketing/items/${id}`).expect(200)).body;

// ── access ───────────────────────────────────────────────────────────────────────────────────────────────

describe('access: who authors, who reviews', () => {
  it('anonymous callers and Support are refused; Read-only reads but cannot create; Compliance reviews but cannot author; Marketing cannot review', async () => {
    const marketing = await actor('marketing');
    const support = await actor('support');
    const auditor = await actor('read_only');
    const compliance = await actor('compliance');
    await t.http().get('/admin/marketing/summary').expect(401);
    await get(support, '/admin/marketing/summary').expect(403);
    await get(auditor, '/admin/marketing/summary').expect(200);
    const denied = await post(auditor, '/admin/marketing/items', { kind: 'promotion', content: promo(), reason: NOTE });
    expect(denied.status).toBe(403);
    expect(denied.body.error.details.missingPermissions).toEqual(['marketing.promotions.manage']);
    expect((await post(compliance, '/admin/marketing/items', { kind: 'promotion', content: promo(), reason: NOTE })).status).toBe(403);
    // each kind has its own authoring permission
    const notif = await post(compliance, '/admin/marketing/items', { kind: 'notification', content: {}, reason: NOTE });
    expect(notif.body.error.details.missingPermissions).toEqual(['notifications.send']);
    const cms = await post(auditor, '/admin/marketing/items', { kind: 'cms_page', content: {}, reason: NOTE });
    expect(cms.body.error.details.missingPermissions).toEqual(['marketing.cms.manage']);
    const item = await create(marketing, 'promotion', promo());
    await submit(marketing, item.id).expect(200);
    const res = await post(marketing, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'I would like to review my own work' });
    expect(res.status).toBe(403);
    expect(res.body.error.details.missingPermissions).toEqual(['marketing.promotions.review']);
    // a Read-only auditor sees what they can do: nothing
    const view = await detail(auditor, item.id);
    expect(view.you).toMatchObject({ canEdit: false, canSubmit: false, canReview: false, canRetire: false });
    expect(view.you.reviewBlockedReason).toMatch(/compliance review permission/);
  });
});

// ── promotions: structured terms + the full workflow ──────────────────────────────────────────────────────────

describe('promotions: terms come from the programme; draft → review → approved → new version', () => {
  it('the author cannot type key terms: the server stores the published terms of the programme', async () => {
    const marketing = await actor('marketing');
    const fake = { amount: '1,000,000 DEMO credits', wagering: 'No wagering', expiry: 'Never', eligibility: 'Everyone', contribution: 'All', termsVersion: 'x' };
    const item = await create(marketing, 'promotion', promo({ programme: 'welcome_offer', keyTerms: fake }));
    const d = await detail(marketing, item.id);
    expect(d.versions[0].content.keyTerms).toEqual(programmeKeyTerms('welcome_offer'));
    expect(JSON.stringify(d.versions[0].content)).not.toContain('1,000,000');
    expect(d.state).toBe('draft');
    expect(d.report.ok).toBe(true);
    expect(d.ref).toMatch(/^PR-\d{4}$/);
    expect(d.summary).toContain('50.00 DEMO credits');
    expect(d.detail).toMatch(/wagering: 30×/);
    // unknown fields, an unknown programme and a money field are all refused (strict)
    for (const bad of [{ bonusAmount: '5000.00' }, { programme: 'black_friday_reload' }, { balance: '1.00' }, { ctaHref: 'https://evil.example/x' }]) {
      const res = await post(marketing, '/admin/marketing/items', { kind: 'promotion', content: promo(bad), reason: NOTE });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await post(marketing, '/admin/marketing/items', { kind: 'promotion', content: promo() })).status).toBe(400);
  });

  it('a version is immutable once submitted; the author cannot review; approval needs the checklist, a reason and a fresh 2FA code', async () => {
    const author = await actor('super_admin'); // holds BOTH permissions: the rule must still bite
    const item = await create(author, 'promotion', promo());
    await post(author, `/admin/marketing/items/${item.id}/submit`, { version: 1 }).expect(400);
    await submit(author, item.id, 2).expect(409);
    await submit(author, item.id).expect(200);
    await submit(author, item.id).expect(409);
    // in review: nothing can be edited
    const edit = await post(author, `/admin/marketing/items/${item.id}/versions`, { content: promo({ headline: 'Changed' }), baseVersion: 1, reason: 'Edit while in review' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.details.reason).toBe('IN_REVIEW');
    await expect(t.prisma.$executeRaw`UPDATE marketing_versions SET content = '{}'::jsonb WHERE item_id = ${item.id}::uuid`).rejects.toThrow(/immutable/);
    // four eyes, in the service …
    const mine = await post(author, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'I will review my own work' });
    expect(mine.status).toBe(403);
    expect(mine.body.error.details.reason).toBe('self_review');
    const view = await detail(author, item.id);
    expect(view.you).toMatchObject({ canReview: false });
    expect(view.you.reviewBlockedReason).toMatch(/You wrote this version/);
    // … and in the database
    await expect(
      t.prisma.$executeRaw`UPDATE marketing_versions SET status = 'approved', decided_by_admin_id = ${author.id}::uuid, decided_at = now() WHERE item_id = ${item.id}::uuid`,
    ).rejects.toThrow(/author cannot approve/);
    await expect(t.prisma.$executeRaw`UPDATE marketing_versions SET status = 'approved' WHERE item_id = ${item.id}::uuid`).rejects.toThrow(/author cannot approve/);
    await expect(t.prisma.$executeRaw`DELETE FROM marketing_versions WHERE item_id = ${item.id}::uuid`).rejects.toThrow(/cannot be deleted/);
    await expect(t.prisma.$executeRaw`DELETE FROM marketing_items WHERE id = ${item.id}::uuid`).rejects.toThrow(/GP_APPEND_ONLY|append-only/i);

    const reviewer = await actor('compliance');
    const review = (body: object) => post(reviewer, `/admin/marketing/items/${item.id}/review`, { version: 1, ...body });
    await review({ decision: 'approve', reason: 'ok' }).expect(400); // reason too short
    await review({ decision: 'approve', reason: 'Terms, dates and audience checked', checklist: REVIEW_CHECKLIST.map((c) => c.key) }).expect(400); // no code
    const partial = await review({ decision: 'approve', reason: 'Terms, dates and audience checked', checklist: [REVIEW_CHECKLIST[0]!.key], mfaCode: '123456' });
    expect(partial.status).toBe(400);
    expect(partial.body.error.details.field).toBe('checklist');
    await review({ decision: 'approve', reason: 'Terms, dates and audience checked', checklist: REVIEW_CHECKLIST.map((c) => c.key), mfaCode: '000000' }).expect(401);
    expect((await detail(reviewer, item.id)).state).toBe('in_review');
    const ok = await review({ decision: 'approve', reason: 'Terms, dates and audience checked', checklist: REVIEW_CHECKLIST.map((c) => c.key), mfaCode: await reviewer.code() }).expect(200);
    expect(ok.body).toMatchObject({ decision: 'approve', status: 'approved', state: 'live', version: 1 });
    const after = await detail(reviewer, item.id);
    expect(after).toMatchObject({ state: 'live', liveVersion: 1, latestVersion: 1 });
    expect(after.versions[0]).toMatchObject({ status: 'approved', decidedBy: { name: reviewer.name } });
    expect(after.versions[0].findings.ok).toBe(true);
    // a decided version is final
    await post(reviewer, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'Changed my mind later' }).expect(409);
    // the audit trail is complete and ordered
    expect(after.auditTrail.map((a: { action: string }) => a.action)).toEqual(['marketing.created', 'marketing.submitted', 'marketing.approved']);
  });

  it('editing an approved item creates version 2 while version 1 stays in force; approving 2 supersedes 1', async () => {
    const marketing = await actor('marketing');
    const item = await publish(marketing, 'promotion', promo());
    const save = (version: number, headline: string, who = marketing) =>
      post(who, `/admin/marketing/items/${item.id}/versions`, { content: promo({ headline }), baseVersion: version, reason: `Reworded to “${headline}”` });
    const v2 = await save(1, 'Weekly cashback — updated copy').expect(200);
    expect(v2.body).toMatchObject({ version: 2, newVersion: true, status: 'draft' });
    let d = await detail(marketing, item.id);
    expect(d).toMatchObject({ state: 'live', liveVersion: 1, latestVersion: 2 });
    expect(d.review.status).toBe('draft');
    expect(d.versions.map((v: { version: number; status: string }) => [v.version, v.status])).toEqual([[2, 'draft'], [1, 'approved']]);
    // a stale editor is refused; another admin cannot edit someone else's draft
    expect((await save(1, 'Stale edit')).status).toBe(409);
    const other = await actor('marketing');
    const foreign = await save(2, 'Hijacked draft', other);
    expect(foreign.status).toBe(409);
    expect(foreign.body.error.details.reason).toBe('NOT_AUTHOR');
    // the author keeps editing the draft in place (still version 2)
    const again = await save(2, 'Weekly cashback — final copy').expect(200);
    expect(again.body).toMatchObject({ version: 2, newVersion: false });
    await submit(marketing, item.id, 2).expect(200);
    await approve(item.id, 2).then((r) => expect(r.status).toBe(200));
    d = await detail(marketing, item.id);
    expect(d).toMatchObject({ state: 'live', liveVersion: 2, latestVersion: 2 });
    expect(d.versions.map((v: { status: string }) => v.status)).toEqual(['approved', 'superseded']);
    expect(d.versions[0].content.headline).toBe('Weekly cashback — final copy');
    expect(d.versions[1].content.headline).toBe('Weekly cashback');
  });

  it('prohibited copy cannot be approved: findings are listed, changes are requested, a NEW version fixes it', async () => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'promotion', promo({
      headline: 'Risk-free Black Friday: 50% back on every deposit!',
      body: 'Guaranteed wins on every deposit — reload now before it’s gone. Ends in 02:00:00 (restarts every 2 h)',
    }));
    const live = await detail(marketing, item.id);
    expect(live.report.ok).toBe(false);
    const titles = live.report.findings.map((f: { title: string }) => f.title).join(' | ');
    for (const re of [/risk-free/i, /guaranteed/i, /Fake urgency/]) expect(titles).toMatch(re);
    const submitted = await submit(marketing, item.id).expect(200);
    expect(submitted.body.blocking).toBeGreaterThanOrEqual(3);
    const blocked = await approve(item.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.reason).toBe('BLOCKING_FINDINGS');
    expect(blocked.body.error.details.findings.length).toBeGreaterThanOrEqual(3);
    const reviewer = await actor('compliance');
    const changes = await post(reviewer, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'Five blocking findings: remove the claims and the looping timer' }).expect(200);
    expect(changes.body).toMatchObject({ status: 'changes_requested', state: 'changes_requested' });
    await post(reviewer, `/admin/marketing/items/${item.id}/comments`, { version: 1, body: 'The terms must come from the programme record.' }).expect(201);
    // the author cannot resubmit version 1; they save version 2
    await submit(marketing, item.id, 1).expect(409);
    const fixed = await post(marketing, `/admin/marketing/items/${item.id}/versions`, { content: promo(), baseVersion: 1, reason: 'Removed every flagged claim' }).expect(200);
    expect(fixed.body).toMatchObject({ version: 2, newVersion: true });
    await submit(marketing, item.id, 2).expect(200);
    await approve(item.id, 2).then((r) => expect(r.status).toBe(200));
    const d = await detail(marketing, item.id);
    expect(d.versions.map((v: { status: string }) => v.status)).toEqual(['approved', 'changes_requested']);
    expect(d.comments).toHaveLength(1);
    expect(d.comments[0]).toMatchObject({ body: 'The terms must come from the programme record.', version: 1 });
    // the reviewer's comment is audited too (action `marketing.commented`, never its text)
    expect(d.auditTrail.map((a: { action: string }) => a.action)).toEqual(['marketing.created', 'marketing.submitted', 'marketing.changes_requested', 'marketing.commented', 'marketing.version_created', 'marketing.submitted', 'marketing.approved']);
    const commented = d.auditTrail.find((a: { action: string }) => a.action === 'marketing.commented');
    expect(JSON.stringify(commented)).not.toContain('The terms must come from the programme record');
    await expect(t.prisma.$executeRaw`UPDATE marketing_comments SET body = 'edited' WHERE item_id = ${item.id}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
  });

  it('18+, “Terms apply”, a real countdown end and real dates are enforced; the audience exclusions cannot be switched off', async () => {
    const marketing = await actor('marketing');
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['18+ badge hidden', { showAgeBadge: false }, /18\+ badge hidden/],
      ['terms link hidden', { showTermsLink: false }, /Terms apply/],
      ['countdown without an end', { countdown: 'schedule' }, /Countdown without a real end time/],
      ['ended', { schedule: { startsAt: null, endsAt: '2020-01-01T00:00:00Z' } }, /End time is in the past/],
    ];
    for (const [label, over, re] of cases) {
      const item = await create(marketing, 'promotion', promo(over));
      await submit(marketing, item.id).expect(200);
      const res = await approve(item.id);
      expect(res.status, label).toBe(409);
      expect(JSON.stringify(res.body.error.details.findings), label).toMatch(re);
    }
    // there is no field for the excluded groups: a content key that tries is refused
    expect((await post(marketing, '/admin/marketing/items', { kind: 'promotion', content: promo({ includeSelfExcluded: true }), reason: NOTE })).status).toBe(400);
    const programmes = (await get(marketing, '/admin/marketing/programmes').expect(200)).body.items;
    expect(programmes).toHaveLength(6);
    expect(JSON.stringify(programmes)).not.toMatch(/USDT/);
  });

  it('retiring takes the item down (reason, audited); a retired item cannot be edited', async () => {
    const marketing = await actor('marketing');
    const item = await publish(marketing, 'promotion', promo());
    await post(marketing, `/admin/marketing/items/${item.id}/retire`, {}).expect(400);
    const res = await post(marketing, `/admin/marketing/items/${item.id}/retire`, { reason: 'Programme paused for review' }).expect(200);
    expect(res.body).toMatchObject({ status: 'retired' });
    expect((await detail(marketing, item.id)).state).toBe('retired');
    await post(marketing, `/admin/marketing/items/${item.id}/retire`, { reason: 'Again please' }).expect(409);
    await post(marketing, `/admin/marketing/items/${item.id}/versions`, { content: promo(), baseVersion: 1, reason: 'Edit after retirement' }).expect(409);
    const list = (await get(marketing, '/admin/marketing/items?kind=promotion&state=retired').expect(200)).body;
    expect(list.some((r: { id: string }) => r.id === item.id)).toBe(true);
  });
});

// ── banners ───────────────────────────────────────────────────────────────────────────────────────────────

describe('banners: live only while their promotion is in force, and only for who may see promotions', () => {
  it('a banner linking an unapproved promotion cannot be approved; once the promotion is approved it can', async () => {
    const marketing = await actor('marketing');
    const p = await create(marketing, 'promotion', promo());
    const b = await create(marketing, 'banner', banner(p.ref));
    const d = await detail(marketing, b.id);
    expect(d.linkedPromotion).toMatchObject({ ref: p.ref, approved: false });
    expect(d.report.checks.find((c: { key: string }) => c.key === 'linked_promotion')).toMatchObject({ state: 'fail', result: 'not approved yet' });
    await submit(marketing, b.id).expect(200);
    const blocked = await approve(b.id);
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body.error.details.findings)).toMatch(/not approved/);
    // approve the promotion (a different admin), then the banner follows
    await submit(marketing, p.id).expect(200);
    await approve(p.id).then((r) => expect(r.status).toBe(200));
    // the banner (v1) is already submitted: the reviewer's checks run again at decision time and now pass
    await approve(b.id).then((r) => expect(r.status).toBe(200));
    // key terms of the linked promotion are snapshotted on the banner
    const live = await detail(marketing, b.id);
    expect(live.versions[0].content.keyTermsLine).toContain('10% of net DEMO losses');
    expect(live.state).toBe('live');
    // unknown / malformed links are refused at save
    expect((await post(marketing, '/admin/marketing/items', { kind: 'banner', content: banner('PR-9999999'), reason: NOTE })).status).toBe(201);
    expect((await post(marketing, '/admin/marketing/items', { kind: 'banner', content: banner('XX-1'), reason: NOTE })).status).toBe(400);
    // a lobby hero needs a slot
    expect((await post(marketing, '/admin/marketing/items', { kind: 'banner', content: banner(p.ref, { placement: 'lobby_hero' }), reason: NOTE })).status).toBe(400);
  });

  it('players see it by audience; self-excluded players, restricted regions and a retired promotion see nothing', async () => {
    const marketing = await actor('marketing');
    const p = await publish(marketing, 'promotion', promo());
    const guestBanner = await publish(marketing, 'banner', banner(p.ref, { audience: 'all_visitors' }));
    const memberBanner = await publish(marketing, 'banner', banner(p.ref, { audience: 'members' }));
    const optedBanner = await publish(marketing, 'banner', banner(p.ref, { audience: 'opted_in_members' }));
    const refs = (body: { items: { ref: string }[] }) => body.items.map((i) => i.ref);

    const guest = await t.http().get('/marketing/banners').expect(200);
    expect(refs(guest.body)).toContain(guestBanner.ref);
    expect(refs(guest.body)).not.toContain(memberBanner.ref);
    expect(guest.body.withheld).toBeNull();

    const member = await newPlayer(t);
    const seen = await t.http().get('/marketing/banners').set(bearer(member.token)).expect(200);
    expect(refs(seen.body)).toEqual(expect.arrayContaining([guestBanner.ref, memberBanner.ref]));
    expect(refs(seen.body)).not.toContain(optedBanner.ref); // no marketing opt-in recorded
    const item = seen.body.items.find((i: { ref: string }) => i.ref === guestBanner.ref);
    expect(item).toMatchObject({ showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms', promotionRef: p.ref });
    expect(item.keyTermsLine).toMatch(/wagering/);
    await t.http().put('/me/notification-preferences').set(bearer(member.token)).send({ categories: { offers_promotions: { inApp: true } } }).expect(200);
    expect(refs((await t.http().get('/marketing/banners').set(bearer(member.token)).expect(200)).body)).toContain(optedBanner.ref);

    // a self-excluded player is shown no promotion at all
    const excluded = await newPlayer(t);
    await t.prisma.rgSelfExclusion.create({ data: { userId: excluded.userId, duration: '30d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const none = await t.http().get('/marketing/banners').set(bearer(excluded.token)).expect(200);
    expect(none.body).toMatchObject({ items: [], withheld: 'account' });

    // a restricted region (the CDN country header) is shown no promotion either
    const geo = cdn.app.get(GeoService);
    geo.invalidate();
    const us = await cdn.http().get('/marketing/banners').set('x-country', 'US').expect(200);
    expect(us.body).toMatchObject({ items: [], withheld: 'region' });
    const pt = await cdn.http().get('/marketing/banners').set('x-country', 'PT').expect(200);
    expect(refs(pt.body)).toContain(guestBanner.ref);

    // the promotion behind a banner must stay in force: retire it and every banner of it disappears
    await post(marketing, `/admin/marketing/items/${p.id}/retire`, { reason: 'Programme paused for review' }).expect(200);
    const gone = await t.http().get('/marketing/banners').expect(200);
    expect(refs(gone.body)).not.toContain(guestBanner.ref);
    // the banner can also be retired on its own
    await post(marketing, `/admin/marketing/items/${memberBanner.id}/retire`, { reason: 'Replaced by a new creative' }).expect(200);
  });
});

// ── announcements ─────────────────────────────────────────────────────────────────────────────────────────

describe('announcements: service notices, plain and real', () => {
  it('an offer in a service notice cannot be approved; a plain one goes live on its real window and is shown to everyone', async () => {
    const marketing = await actor('marketing');
    const promoLike = await create(marketing, 'announcement', announcement({ message: 'Claim your bonus after the maintenance — deposit now!' }));
    await submit(marketing, promoLike.id).expect(200);
    const blocked = await approve(promoLike.id);
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body.error.details.findings)).toMatch(/service notice/);
    await create(marketing, 'announcement', announcement({ channels: { siteBanner: false, inApp: false } }));

    const now = Date.now();
    const live = await publish(marketing, 'announcement', announcement({ schedule: { startsAt: new Date(now - 3_600_000).toISOString(), endsAt: new Date(now + 3_600_000).toISOString() } }));
    const later = await publish(marketing, 'announcement', announcement({ schedule: { startsAt: new Date(now + 86_400_000).toISOString(), endsAt: new Date(now + 2 * 86_400_000).toISOString() } }));
    expect((await detail(marketing, live.id)).state).toBe('live');
    expect((await detail(marketing, later.id)).state).toBe('scheduled');
    const list = (await t.http().get('/marketing/announcements').expect(200)).body.items as { ref: string; dismissible: boolean; type: string }[];
    expect(list.map((a) => a.ref)).toContain(live.ref);
    expect(list.map((a) => a.ref)).not.toContain(later.ref);
    expect(list.find((a) => a.ref === live.ref)).toMatchObject({ type: 'maintenance', dismissible: false });
    // an ended window is not shown and cannot be published
    const past = await create(marketing, 'announcement', announcement({ schedule: { startsAt: null, endsAt: new Date(now - 60_000).toISOString() } }));
    await submit(marketing, past.id).expect(200);
    expect((await approve(past.id)).status).toBe(409);
  });
});

// ── CMS pages ─────────────────────────────────────────────────────────────────────────────────────────────

describe('CMS pages: key terms render from the promotion record', () => {
  const page = (path: string, ref: string | null, over: Record<string, unknown> = {}) => ({
    category: ref ? 'promotions' : 'legal',
    path,
    linkedPromotionRef: ref,
    translations: {
      en: { title: 'Weekly cashback', body: ref ? 'How the cashback works.\n{key_terms_block}\n{rg_link}' : 'Plain legal text.' },
      pt: null,
    },
    ...base,
    ...over,
  });
  it('a promotions page needs the token, the RG link and an approved promotion; the public read carries the programme terms', async () => {
    const marketing = await actor('marketing');
    const p = await create(marketing, 'promotion', promo());
    const slug = `/promotions/cashback-${uid()}`;
    const cms = await create(marketing, 'cms_page', page(slug, p.ref));
    expect(cms.ref).toMatch(/^CMS-\d{4}$/);
    await submit(marketing, cms.id).expect(200);
    expect((await approve(cms.id)).status).toBe(409); // its promotion is not approved
    await submit(marketing, p.id).expect(200);
    await approve(p.id).then((r) => expect(r.status).toBe(200));
    const ok = await approve(cms.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const d = await detail(marketing, cms.id);
    expect(d.report.warnings).toBe(1); // Português missing: a warning, not a block
    const read = await t.http().get('/marketing/pages').query({ path: slug }).expect(200);
    expect(read.body).toMatchObject({ ref: cms.ref, path: slug, category: 'promotions', language: 'en', showAgeBadge: true, showTermsLink: true });
    expect(read.body.keyTerms).toEqual(programmeKeyTerms('weekly_cashback'));
    expect((await t.http().get('/marketing/pages').query({ path: slug, lang: 'pt' }).expect(200)).body.language).toBe('en'); // falls back until translated
    await t.http().get('/marketing/pages').query({ path: '/promotions/does-not-exist' }).expect(404);
    // missing token / token without a promotion are refused
    const noToken = await create(marketing, 'cms_page', page(`/promotions/x-${uid()}`, p.ref, { translations: { en: { title: 'x', body: 'No terms {rg_link}' }, pt: null } }));
    await submit(marketing, noToken.id).expect(200);
    expect(JSON.stringify((await approve(noToken.id)).body.error.details.findings)).toMatch(/Key terms block missing/);
    const noLink = await create(marketing, 'cms_page', page(`/promotions/y-${uid()}`, null, { category: 'promotions', translations: { en: { title: 'y', body: '{key_terms_block} {rg_link}' }, pt: null } }));
    await submit(marketing, noLink.id).expect(200);
    expect(JSON.stringify((await approve(noLink.id)).body.error.details.findings)).toMatch(/No promotion linked/);
  });

  it('a legal page needs no promotion; Português is served once translated; retiring removes the page', async () => {
    const marketing = await actor('marketing');
    // fx12 (security#12): /legal and /responsible-gaming belong to the player app — a legal-category CMS page lives at a free path
    const slug = `/info/terms-${uid()}`;
    const item = await publish(marketing, 'cms_page', page(slug, null, { translations: { en: { title: 'Terms', body: 'Plain terms.' }, pt: { title: 'Termos', body: 'Termos simples.' } } }));
    expect((await t.http().get('/marketing/pages').query({ path: slug, lang: 'pt' }).expect(200)).body).toMatchObject({ language: 'pt', title: 'Termos' });
    expect((await t.http().get('/marketing/pages').query({ path: slug }).expect(200)).body.title).toBe('Terms');
    await post(marketing, `/admin/marketing/items/${item.id}/retire`, { reason: 'Replaced by the new legal text' }).expect(200);
    await t.http().get('/marketing/pages').query({ path: slug }).expect(404);
    // the path is a site path: no scheme, no uppercase, no query
    for (const path of ['https://evil.example/x', '/Legal/Terms', '/legal?x=1', 'legal/terms']) {
      expect((await post(marketing, '/admin/marketing/items', { kind: 'cms_page', content: page(path, null), reason: NOTE })).status, path).toBe(400);
    }
  });
});

// ── notification campaigns + delivery ───────────────────────────────────────────────────────────────────

describe('notification campaigns reach opted-in players only; service notices reach everyone; delivery is idempotent', () => {
  const notification = (over: Record<string, unknown> = {}) => ({
    name: `December reminder ${uid()}`,
    category: 'marketing',
    title: 'Hello {handle}',
    body: 'Entries for the round close soon. 18+ · Terms apply.',
    ctaLabel: 'Open the pool',
    ctaHref: '/pool',
    audience: 'members',
    sendAt: null,
    ...base,
    ...over,
  });
  async function player(optIn: boolean): Promise<TestPlayer> {
    const p = await newPlayer(t);
    if (optIn) await t.http().put('/me/notification-preferences').set(bearer(p.token)).send({ categories: { offers_promotions: { inApp: true } } }).expect(200);
    return p;
  }
  const inbox = (p: TestPlayer) => t.prisma.notification.findMany({ where: { userId: p.userId }, orderBy: { createdAt: 'asc' } });

  it('an account with the opt-in flag but no stored channel preference counts as "no consent" — never lost from the arithmetic, never a recipient', async () => {
    const flagOnly = await player(false);
    await t.prisma.userProfile.update({ where: { userId: flagOnly.userId }, data: { marketingOptIn: true } });
    const marketing = await actor('marketing');
    const b = (await get(marketing, '/admin/marketing/audience?segment=members&marketing=true').expect(200)).body;
    // Marketing does not see the self-exclusion number: the exclusion lines are ONE line it can still add up (security#8)
    expect(b.accounts).toBe(b.notOnboarded + b.excludedBySafeguards + b.outsideSegment + b.noConsent + b.recipients);
    expect(b.noConsent).toBeGreaterThanOrEqual(1);
    const consent = (await get(marketing, '/admin/marketing/consent').expect(200)).body;
    expect(consent.channels.inApp).toBeLessThanOrEqual(consent.optedIn);
  });

  it('only the opted-in player who is not excluded receives it; a second run delivers nothing; the numbers add up', async () => {
    const optedIn = await player(true);
    const quiet = await player(false); // never opted in
    const excluded = await player(true); // opted in, then self-excluded
    await t.prisma.rgSelfExclusion.create({ data: { userId: excluded.userId, duration: '30d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const onBreak = await player(true);
    await t.prisma.rgSelfExclusion.create({ data: { userId: onBreak.userId, duration: '24h', startsAt: new Date(Date.now() - 600_000), endsAt: new Date(Date.now() + 86_400_000) } });
    const suspended = await player(true);
    const [first] = await t.prisma.adminUser.findMany({ take: 1 });
    await t.prisma.userRestriction.create({ data: { userId: suspended.userId, type: 'account_suspended', reason: 'e2e', appliedByAdminId: first!.id } });

    const marketing = await actor('marketing');
    const campaign = await publish(marketing, 'notification', notification());
    expect((await detail(marketing, campaign.id)).state).toBe('live');

    // Marketing: ONE combined exclusion line, no self-exclusion count (and it cannot be recovered by subtraction either)
    const breakdown = (await get(marketing, '/admin/marketing/audience?segment=members&marketing=true').expect(200)).body;
    expect(breakdown.accounts).toBe(breakdown.notOnboarded + breakdown.excludedBySafeguards + breakdown.outsideSegment + breakdown.noConsent + breakdown.recipients);
    expect(breakdown).toMatchObject({ selfExcludedOrCoolingOff: null, restrictedRegion: null, suspendedOrBlocked: null });
    expect(breakdown.recipients).toBeGreaterThanOrEqual(1);
    expect(breakdown.excludedBySafeguards).toBeGreaterThanOrEqual(3);
    // Compliance (which may read the self-exclusion register) sees every exclusion counted separately, and it adds up line by line
    const compliance = await actor('compliance');
    const full = (await get(compliance, '/admin/marketing/audience?segment=members&marketing=true').expect(200)).body;
    expect(full.accounts).toBe(full.notOnboarded + full.selfExcludedOrCoolingOff + full.restrictedRegion + full.suspendedOrBlocked + full.outsideSegment + full.noConsent + full.recipients);
    expect(full.selfExcludedOrCoolingOff).toBeGreaterThanOrEqual(2);
    expect(full.excludedBySafeguards).toBe(full.selfExcludedOrCoolingOff + full.restrictedRegion + full.suspendedOrBlocked);

    const run = await dispatch.dispatchDue();
    expect(run.delivered).toBeGreaterThanOrEqual(1);
    const ofCampaign = async (p: TestPlayer) => (await inbox(p)).filter((n) => (n.data as { ref?: string }).ref === campaign.ref);
    const got = await ofCampaign(optedIn);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: 'promo.campaign', title: `Hello ${optedIn.handle}`, isDemo: false });
    expect(got[0]!.data).toMatchObject({ ref: campaign.ref, href: '/pool', marketing: true });
    for (const p of [quiet, excluded, onBreak, suspended]) {
      expect(await ofCampaign(p), p.handle).toHaveLength(0);
    }
    // idempotent: a second run (or a parallel worker) delivers nothing twice
    const again = await Promise.all([dispatch.dispatchDue(), dispatch.dispatchDue()]);
    expect(again.every((r) => r.delivered === 0)).toBe(true);
    expect(await ofCampaign(optedIn)).toHaveLength(1);
    expect(await t.prisma.marketingDispatch.count({ where: { itemId: campaign.id, userId: optedIn.userId } })).toBe(1);
    // a ONE-TIME send: a player who opts in (or signs up) afterwards never receives the old campaign
    const late = await player(true);
    await dispatch.dispatchDue();
    expect(await ofCampaign(late)).toHaveLength(0);
    expect(await t.prisma.marketingDispatch.count({ where: { itemId: campaign.id, channel: 'run_complete' } })).toBe(1);
    await expect(t.prisma.$executeRaw`DELETE FROM marketing_dispatches WHERE item_id = ${campaign.id}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
    // the delivery is in the audit log (system actor) and the player sees it in their own notifications
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'marketing.dispatched', targetId: campaign.id } });
    expect(audit?.metadata).toMatchObject({ ref: campaign.ref, channel: 'in_app', service: false });
    const mine = await t.http().get('/notifications').set(bearer(optedIn.token)).expect(200);
    expect(JSON.stringify(mine.body)).toContain(`Hello ${optedIn.handle}`);

    // the consent report is aggregates only
    const consent = (await get(marketing, '/admin/marketing/consent').expect(200)).body;
    expect(consent.optedIn).toBeGreaterThanOrEqual(3);
    expect(Object.keys(consent)).not.toContain('players');
    expect(JSON.stringify(consent)).not.toMatch(/@|did:privy/);
  });

  it('variables are filled from live data only; an unknown variable and loss-chasing copy cannot be approved', async () => {
    const marketing = await actor('marketing');
    for (const over of [{ body: 'You earned {amount} last week.' }, { body: 'One more round and you are due a win!' }, { showTermsLink: false }]) {
      const item = await create(marketing, 'notification', notification(over));
      await submit(marketing, item.id).expect(200);
      expect((await approve(item.id)).status, JSON.stringify(over)).toBe(409);
    }
    // a campaign with {round} waits until a round is open; nothing is sent meanwhile
    const waiting = await publish(marketing, 'notification', notification({ title: 'Round {round}', body: 'Closes at {close_time}. 18+ · Terms apply.' }));
    const hasOpen = (await t.prisma.round.count({ where: { status: 'open' } })) > 0;
    const run = await dispatch.dispatchDue();
    if (!hasOpen) expect(run.waiting).toContain(waiting.ref);
  });

  it('a REGULATORY announcement with the in-app channel reaches every active account, self-excluded players included (the only type that does)', async () => {
    const marketing = await actor('marketing');
    const quiet = await newPlayer(t); // no marketing opt-in
    const excluded = await newPlayer(t);
    await t.prisma.rgSelfExclusion.create({ data: { userId: excluded.userId, duration: '30d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const item = await publish(marketing, 'announcement', announcement({ type: 'regulatory', title: `Terms of service update ${uid()}`, message: 'We updated our terms of service. Read the legal notice.', statusHref: '/legal/terms', channels: { siteBanner: false, inApp: true } }));
    await dispatch.dispatchDue();
    for (const p of [quiet, excluded]) {
      const n = (await t.prisma.notification.findMany({ where: { userId: p.userId, type: 'account.announcement' } })).filter((x) => (x.data as { ref?: string }).ref === item.ref);
      expect(n, p.handle).toHaveLength(1);
      expect(n[0]!.data).toMatchObject({ ref: item.ref, href: '/legal/terms', marketing: false });
    }
  });
});

// ── referral campaigns ───────────────────────────────────────────────────────────────────────────────────

describe('referral campaigns: a tracked window and copy around the standard programme; results are real', () => {
  const REFERRER_IP = '198.51.100.9';
  async function signUp(code: string | undefined, channel: string | undefined, ip: string) {
    const suffix = uid();
    const { token, did } = await t.app.get(PrivyService).issueMockToken({ did: `did:privy:rc-${suffix}`, email: `rc${suffix}@example.com` });
    await t.http().post('/auth/session').set(bearer(token)).set('x-forwarded-for', ip).expect(200);
    await t.http().post('/auth/onboarding').set(bearer(token)).set('x-forwarded-for', ip).send({ handle: `rc_${suffix}`, country: 'PT', consents: CONSENTS, ...(code ? { referralCode: code } : {}), ...(channel ? { referralChannel: channel } : {}) }).expect(200);
    return t.prisma.user.findUniqueOrThrow({ where: { privyUserId: did } });
  }
  it('counts sign-ups of its channel inside its window and adds no reward', async () => {
    process.env.TRUST_PROXY = 'true';
    const marketing = await actor('marketing');
    const owner = await signUp(undefined, undefined, REFERRER_IP);
    const code = (await t.prisma.referralCode.findUnique({ where: { userId: owner.id } }))?.code ?? (await (async () => {
      const token = (await t.app.get(PrivyService).issueMockToken({ did: owner.privyUserId!, email: owner.email ?? 'x@example.com' })).token;
      return (await t.http().get('/referrals/me').set(bearer(token)).set('x-forwarded-for', REFERRER_IP).expect(200)).body.code.code as string;
    })());
    const startsAt = new Date(Date.now() - 3_600_000).toISOString();
    const rc = await publish(marketing, 'referral_campaign', {
      name: `Telegram creators ${uid()}`,
      headline: 'Invite friends and earn DEMO credits from their platform fees',
      body: '20% of the platform fee of their entries, for 12 months. DEMO credits, no cash value.',
      shareChannel: 'telegram',
      schedule: { startsAt, endsAt: null },
      ...base,
      termsHref: '/affiliates',
    });
    await signUp(code, 'telegram', '203.0.113.201');
    await signUp(code, 'telegram', '203.0.113.202');
    await signUp(code, 'x', '203.0.113.203');
    const stats = (await get(marketing, `/admin/marketing/referral-campaigns/${rc.id}/stats`).expect(200)).body;
    expect(stats).toMatchObject({ ref: rc.ref, shareChannel: 'telegram', currency: 'DEMO', window: { open: true, ended: false } });
    const f = Object.fromEntries(stats.funnel.map((s: { key: string; count: number }) => [s.key, s.count]));
    expect(f.signups).toBeGreaterThanOrEqual(2); // the two telegram sign-ups (the x one is another channel)
    expect(f.qualified).toBeLessThanOrEqual(f.signups);
    expect(stats.reward.rule).toMatch(/adds no extra reward/);
    expect(JSON.stringify(stats)).not.toMatch(/USDT/);
    expect(stats.top.length).toBeGreaterThanOrEqual(1);
    await get(marketing, `/admin/marketing/referral-campaigns/${randomUUID()}/stats`).expect(404);
    const promoItem = await create(marketing, 'promotion', promo());
    await get(marketing, `/admin/marketing/referral-campaigns/${promoItem.id}/stats`).expect(404);
    // income-promise wording is refused like any other prohibited claim
    const bad = await create(marketing, 'referral_campaign', { name: 'Easy money', headline: 'Guaranteed income — easy money', body: 'x', shareChannel: 'all', schedule: { startsAt: null, endsAt: null }, ...base, termsHref: '/affiliates' });
    await submit(marketing, bad.id).expect(200);
    expect((await approve(bad.id)).status).toBe(409);
  });
});

// ── lists, summary, no-mechanism ─────────────────────────────────────────────────────────────────────────

describe('lists, the review queue and what marketing can never do', () => {
  it('the summary counts per kind and queues submitted versions for compliance, oldest first', async () => {
    const marketing = await actor('marketing');
    const a = await create(marketing, 'announcement', announcement());
    await submit(marketing, a.id).expect(200);
    const reviewer = await actor('compliance');
    const sum = (await get(reviewer, '/admin/marketing/summary').expect(200)).body;
    expect(Object.keys(sum.counts).sort()).toEqual(['announcement', 'banner', 'cms_page', 'notification', 'promotion', 'referral_campaign']);
    expect(sum.counts.announcement.inReview).toBeGreaterThanOrEqual(1);
    expect(sum.reviewQueue.some((r: { id: string }) => r.id === a.id)).toBe(true);
    const times = sum.reviewQueue.map((r: { review: { submittedAt: string } }) => r.review.submittedAt);
    expect([...times].sort()).toEqual(times);
    const rows = (await get(reviewer, '/admin/marketing/items?kind=announcement&state=in_review').expect(200)).body;
    expect(rows.every((r: { state: string }) => r.state === 'in_review')).toBe(true);
    await get(reviewer, '/admin/marketing/items?kind=newsletter').expect(400);
    await get(reviewer, `/admin/marketing/items/${randomUUID()}`).expect(404);
    await get(reviewer, '/admin/marketing/items/not-a-uuid').expect(400);
  });

  it('no route edits a balance, wagering progress, ranking or prize, creates a bonus or targets a player', async () => {
    const marketing = await actor('marketing');
    for (const [method, path] of [
      ['post', '/admin/marketing/bonus'],
      ['post', '/admin/marketing/credits'],
      ['post', '/admin/marketing/grant'],
      ['post', '/admin/marketing/wagering'],
      ['post', '/admin/marketing/leaderboard'],
      ['put', '/admin/marketing/prizes'],
      ['post', '/admin/marketing/send'],
      ['post', '/admin/marketing/notifications/send'],
      ['post', `/admin/marketing/audience/${randomUUID()}`],
      ['post', '/admin/promotions'],
      ['patch', '/admin/promotions/PR-0001'],
    ] as const) {
      const r = await t.http()[method](path).set(bearer(marketing.token)).send({ amount: '100.00', userId: randomUUID(), reason: NOTE });
      expect([404, 405], `${method.toUpperCase()} ${path} → ${r.status}`).toContain(r.status);
    }
    // a notification campaign cannot name a recipient: the content schema has no such field
    const res = await post(marketing, '/admin/marketing/items', { kind: 'notification', content: { name: 'x', category: 'marketing', title: 't', body: 'b', ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...base, recipients: [randomUUID()] }, reason: NOTE });
    expect(res.status).toBe(400);
    // …and the category is fixed: it can never be a transactional / security message
    expect((await post(marketing, '/admin/marketing/items', { kind: 'notification', content: { name: 'x', category: 'security', title: 't', body: 'b', ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...base }, reason: NOTE })).status).toBe(400);
  });

  it('every step is in the hash-chained audit log, and the chain still verifies', async () => {
    const superAdmin = await actor('super_admin');
    const res = await get(superAdmin, '/admin/audit-logs/verify').expect(200);
    expect(res.body).toMatchObject({ ok: true, problem: null });
    const marketing = await actor('marketing');
    const item = await publish(marketing, 'announcement', announcement());
    const rows = await t.prisma.auditLog.findMany({ where: { targetType: 'marketing_item', targetId: item.id }, orderBy: { seq: 'asc' } });
    expect(rows.map((r) => r.action)).toEqual(['marketing.created', 'marketing.submitted', 'marketing.approved']);
    expect(rows[0]).toMatchObject({ actorId: marketing.id, reason: NOTE });
    expect(rows[2]!.metadata).toMatchObject({ fourEyes: true, kind: 'announcement' });
    expect(rows[2]!.actorId).not.toBe(marketing.id);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash))).toBe(true);
  });
});

// ── verify wave 3 (fx10) ─────────────────────────────────────────────────────────────────────────────────

describe('M6 prohibited-copy check: the server runs the same normalised scan (truth#4)', () => {
  const BYPASSES = [
    'Risk\u00a0free Black Friday', // no-break space
    'Risk\u2011free spins', // non-breaking hyphen
    'Risk\u2014free fun', // em dash
    'Ri\u200bsk-free', // zero-width space
    'R\u0456sk-free', // Cyrillic і
    'No risk, all reward',
    'Zero-risk spins',
    'You can not lose',
    'There is no way to lose',
    'Win back your losses today',
    'Limited time only - ends tonight',
    'Use a mirror site to get in',
  ];
  it.each(BYPASSES)('a promotion saying %j is flagged and cannot be approved', async (body) => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'promotion', promo({ body }));
    const view = await detail(marketing, item.id);
    expect(view.report.ok, body).toBe(false);
    expect(view.report.checks.find((c: { key: string }) => c.key === 'prohibited_terms')).toMatchObject({ state: 'fail' });
    await submit(marketing, item.id).expect(200);
    const blocked = await approve(item.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.reason).toBe('BLOCKING_FINDINGS');
  });

  it('ordinary copy stays clean and the scan is labelled advisory ("no match", never "verified")', async () => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'promotion', promo({ body: 'Risk assessment and responsible gaming tools are one tap away.' }));
    const view = await detail(marketing, item.id);
    expect(view.report.ok).toBe(true);
    const check = view.report.checks.find((c: { key: string }) => c.key === 'prohibited_terms');
    expect(check).toMatchObject({ state: 'pass', result: 'no match' });
    expect(check.label).toMatch(/advisory/i);
  });

  it('urgency copy reads "urgency wording" (not "looping timer") unless a countdown is set; the consent row is a policy, not a verified check', async () => {
    const marketing = await actor('marketing');
    const hurry = await create(marketing, 'promotion', promo({ body: 'Hurry — last chance for the weekly cashback.' }));
    const v = await detail(marketing, hurry.id);
    expect(v.report.checks.find((c: { key: string }) => c.key === 'countdown')).toMatchObject({ state: 'fail', result: 'urgency wording' });
    const n = await create(marketing, 'notification', {
      name: `Reminder ${uid()}`, category: 'marketing', title: 'Round {round}', body: 'Closes at {close_time}. 18+ · Terms apply.', ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...base,
    });
    const nv = await detail(marketing, n.id);
    for (const key of ['consent', 'audience']) {
      expect(nv.report.checks.find((c: { key: string }) => c.key === key), key).toMatchObject({ policy: true, blocking: false });
    }
    const consent = nv.report.checks.find((c: { key: string }) => c.key === 'consent');
    expect(consent.detail).toContain('can switch Promotions off any time in Account > Notifications');
    expect(JSON.stringify(nv.report)).not.toMatch(/unsubscribe/i);
  });

  it('a link that sells is scanned like copy', async () => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'promotion', promo({ ctaHref: '/promotions/free-money' }));
    expect((await detail(marketing, item.id)).report.findings.map((f: { title: string }) => f.title).join('|')).toMatch(/Money-making claim/);
  });
});

describe('service notices: informational links only; who receives which type (security#1)', () => {
  it('a link to a game, the pool, deposits or a promotion — or an outside address — is refused when the notice is saved', async () => {
    const marketing = await actor('marketing');
    for (const statusHref of ['/games/orbit-rush', '/pool', '/wallet/deposit', '/deposit', '/promotions', '/promotions/welcome', 'https://evil.example/x']) {
      const res = await post(marketing, '/admin/marketing/items', { kind: 'announcement', content: announcement({ statusHref }), reason: NOTE });
      expect(res.status, statusHref).toBe(400);
    }
    for (const statusHref of ['/status', '/maintenance', '/legal/terms', '/responsible-gaming', '/support', '/security', '/account/notifications', null]) {
      const res = await post(marketing, '/admin/marketing/items', { kind: 'announcement', content: announcement({ statusHref }), reason: NOTE });
      expect(res.status, String(statusHref)).toBe(201);
    }
  });

  it('promotional wording (also through look-alike tricks) cannot be approved in a notice, whatever its link', async () => {
    const marketing = await actor('marketing');
    for (const [title, message] of [
      ['A new table is open for you', 'Orbit Rush has a fresh round starting. Jump in and play now.'],
      ['Balance low?', 'Top up and play.'],
      ['A gift for you', 'Something new is waiting.'],
      ['B0nus time', 'See the details.'],
    ] as const) {
      const item = await create(marketing, 'announcement', announcement({ type: 'info', title, message }));
      expect((await detail(marketing, item.id)).report.ok, title).toBe(false);
      await submit(marketing, item.id).expect(200);
      expect((await approve(item.id)).status, title).toBe(409);
    }
  });

  it('each announcement TYPE reaches its own audience: regulatory every active account, maintenance and warning active players, info the opted-in (verify3 security#0)', async () => {
    const mk = async (optIn: boolean, selfExcluded: boolean) => {
      const p = await newPlayer(t);
      if (optIn) await t.http().put('/me/notification-preferences').set(bearer(p.token)).send({ categories: { offers_promotions: { inApp: true } } }).expect(200);
      if (selfExcluded) await t.prisma.rgSelfExclusion.create({ data: { userId: p.userId, duration: '30d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
      return p;
    };
    const optedIn = await mk(true, false);
    const quiet = await mk(false, false);
    const excludedOptedIn = await mk(true, true);
    const excludedQuiet = await mk(false, true);
    const onBreak = await mk(true, false);
    await t.prisma.rgSelfExclusion.create({ data: { userId: onBreak.userId, duration: '24h', startsAt: new Date(Date.now() - 600_000), endsAt: new Date(Date.now() + 86_400_000) } });
    const [admin] = await t.prisma.adminUser.findMany({ take: 1 });
    const suspended = await mk(false, false);
    await t.prisma.userRestriction.create({ data: { userId: suspended.userId, type: 'account_suspended', reason: 'e2e', appliedByAdminId: admin!.id } });
    const gamingBlocked = await mk(false, false);
    await t.prisma.userRestriction.create({ data: { userId: gamingBlocked.userId, type: 'gaming_blocked', reason: 'e2e', appliedByAdminId: admin!.id } });
    const notOnboarded = await newPlayer(t, { onboard: false });
    const restrictedRegion = await mk(false, false);
    await t.prisma.userProfile.update({ where: { userId: restrictedRegion.userId }, data: { country: 'KP' } }); // default-restricted list
    const marketing = await actor('marketing');
    const inApp = { channels: { siteBanner: false, inApp: true } };
    const info = await publish(marketing, 'announcement', announcement({ type: 'info', title: `A new help page ${uid()}`, message: 'The help centre has a new page about account security.', statusHref: '/support', ...inApp }));
    const maintenance = await publish(marketing, 'announcement', announcement({ type: 'maintenance', ...inApp }));
    const warning = await publish(marketing, 'announcement', announcement({ type: 'warning', title: `Security notice ${uid()}`, message: 'Please review your security settings and never share your authenticator code.', ...inApp }));
    const regulatory = await publish(marketing, 'announcement', announcement({ type: 'regulatory', title: `Privacy policy update ${uid()}`, message: 'We updated our privacy policy and the legal notice.', statusHref: '/legal/privacy', ...inApp }));
    await dispatch.dispatchDue();
    const got = async (p: TestPlayer, item: Created) =>
      (await t.prisma.notification.findMany({ where: { userId: p.userId, type: 'account.announcement' } })).filter((x) => (x.data as { ref?: string }).ref === item.ref);
    const reached = async (item: Created) => {
      const out: string[] = [];
      for (const [name, p] of Object.entries({ optedIn, quiet, excludedOptedIn, excludedQuiet, onBreak, suspended, gamingBlocked, notOnboarded, restrictedRegion })) {
        if ((await got(p, item)).length > 0) out.push(name);
      }
      return out.sort();
    };
    // info: the notification preference is respected, excluded and cooling-off players are skipped
    expect(await reached(info)).toEqual(['optedIn']);
    // maintenance and warning: active, onboarded players — NEVER self-excluded, cooling-off, suspended, gaming-blocked or not-onboarded accounts
    const activePlayers = ['optedIn', 'quiet', 'restrictedRegion'].sort();
    expect(await reached(maintenance)).toEqual(activePlayers);
    expect(await reached(warning)).toEqual(activePlayers);
    // regulatory: every active account (the not-onboarded one included; self-excluded and cooling-off players included)
    expect(await reached(regulatory)).toEqual(['excludedOptedIn', 'excludedQuiet', 'gamingBlocked', 'notOnboarded', 'onBreak', 'optedIn', 'quiet', 'restrictedRegion', 'suspended']);
    // the audience preview says exactly who gets which type
    const rows = (await get(marketing, '/admin/marketing/items?kind=announcement').expect(200)).body as { id: string; audience: string }[];
    expect(rows.find((r) => r.id === info.id)?.audience).toMatch(/Opted-in players only/);
    expect(rows.find((r) => r.id === maintenance.id)?.audience).toMatch(/Active players/);
    expect(rows.find((r) => r.id === warning.id)?.audience).toMatch(/Active players/);
    expect(rows.find((r) => r.id === regulatory.id)?.audience).toMatch(/Every active account/);
    const view = await detail(marketing, info.id);
    expect(view.report.checks.find((c: { key: string }) => c.key === 'service_audience')).toMatchObject({ policy: true, result: 'opted-in players only' });
    expect((await detail(marketing, maintenance.id)).report.checks.find((c: { key: string }) => c.key === 'service_audience').detail).toContain('Self-excluded and cooling-off players never receive it');
    expect((await detail(marketing, regulatory.id)).report.checks.find((c: { key: string }) => c.key === 'service_audience')).toMatchObject({ result: 'every active account' });
    // the delivery is audited per batch with the tier it used
    const audit = async (item: Created) => (await t.prisma.auditLog.findMany({ where: { action: 'marketing.dispatched', targetId: item.id } }))[0]!.metadata;
    expect(await audit(info)).toMatchObject({ ref: info.ref, notice: 'info', audience: 'opted_in_not_excluded', service: false });
    expect(await audit(maintenance)).toMatchObject({ notice: 'maintenance', audience: 'active_players_not_excluded', service: true });
    expect(await audit(warning)).toMatchObject({ notice: 'warning', audience: 'active_players_not_excluded', service: true });
    expect(await audit(regulatory)).toMatchObject({ notice: 'regulatory', audience: 'all_active_accounts', service: true });
  });

  it('the audience endpoint lists who gets which announcement type; counts only for roles that may read the self-exclusion register', async () => {
    const marketing = await actor('marketing');
    const compliance = await actor('compliance');
    const ofMarketing = (await get(marketing, '/admin/marketing/audience?segment=members&marketing=true').expect(200)).body;
    expect(ofMarketing.announcements.map((a: { type: string; tier: string }) => [a.type, a.tier])).toEqual([
      ['regulatory', 'every_account'],
      ['maintenance', 'active_players'],
      ['warning', 'active_players'],
      ['info', 'opted_in'],
    ]);
    // no counts for Marketing: regulatory minus maintenance would give the number of excluded accounts by subtraction
    expect(ofMarketing.announcements.every((a: { recipients: number | null }) => a.recipients === null)).toBe(true);
    const ofCompliance = (await get(compliance, '/admin/marketing/audience?segment=members&marketing=true').expect(200)).body;
    const n = (type: string) => ofCompliance.announcements.find((a: { type: string }) => a.type === type).recipients as number;
    expect(n('regulatory')).toBeGreaterThanOrEqual(n('maintenance'));
    expect(n('maintenance')).toBeGreaterThanOrEqual(n('info'));
    expect(ofCompliance.announcements[0].note).toContain('self-excluded and cooling-off players included');
  });

  it('a link outside the allow-list that was approved earlier is never rendered or delivered', async () => {
    const marketing = await actor('marketing');
    const item = await publish(marketing, 'announcement', announcement({ statusHref: '/status', channels: { siteBanner: true, inApp: false } }));
    // simulate old content: the approved version is immutable, so the stored link is changed with the guard off (test-only, one transaction)
    await t.prisma.$transaction(async (db) => {
      await db.$executeRawUnsafe('ALTER TABLE marketing_versions DISABLE TRIGGER marketing_versions_guard');
      await db.$executeRawUnsafe(`UPDATE marketing_versions SET content = jsonb_set(content, '{statusHref}', '"/games/orbit-rush"') WHERE item_id = $1::uuid`, item.id);
      await db.$executeRawUnsafe('ALTER TABLE marketing_versions ENABLE TRIGGER marketing_versions_guard');
    });
    const list = (await t.http().get('/marketing/announcements').expect(200)).body.items as { ref: string; statusHref: string | null }[];
    expect(list.find((a) => a.ref === item.ref)).toMatchObject({ statusHref: null });
  });
});

describe('loyalty-tier targeting is gone (security#8)', () => {
  it('"VIP members" cannot be chosen, previewed or delivered to; an old draft that names it cannot be approved', async () => {
    const marketing = await actor('marketing');
    expect((await post(marketing, '/admin/marketing/items', { kind: 'promotion', content: promo({ audience: 'vip_members' }), reason: NOTE })).status).toBe(400);
    expect((await post(marketing, '/admin/marketing/items', { kind: 'banner', content: banner('PR-0001', { audience: 'vip_members' }), reason: NOTE })).status).toBe(400);
    await get(marketing, '/admin/marketing/audience?segment=vip_members&marketing=true').expect(400);
    const segments = new Set(['all_visitors', 'members', 'new_players', 'opted_in_members']);
    expect(segments.has('vip_members')).toBe(false);
    // the SQL of a retired / unknown segment reaches nobody
    const audience = t.app.get(MarketingAudienceService);
    for (const seg of ['vip_members', 'platinum', '']) {
      const [row] = await t.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE ${audience.eligibleWhere(seg, { marketing: false })}`);
      expect(row!.n, seg).toBe(0);
    }
    // an old DRAFT that still names it (only a draft can be edited) is flagged and cannot be approved
    const item = await create(marketing, 'promotion', promo());
    await t.prisma.$executeRaw`UPDATE marketing_versions SET content = jsonb_set(content, '{audience}', '"vip_members"') WHERE item_id = ${item.id}::uuid`;
    const view = await detail(marketing, item.id);
    expect(view.report.ok).toBe(false);
    expect(view.report.findings.map((f: { title: string }) => f.title)).toContain('Audience segment not available');
    await submit(marketing, item.id).expect(200);
    expect((await approve(item.id)).status).toBe(409);
    expect(view.audience).toMatch(/retired/);
  });
});

describe('self-exclusion numbers are RG data: Marketing sees one combined exclusion line (security#8)', () => {
  it('the consent report and its export hide them from roles that may not read the register', async () => {
    const marketing = await actor('marketing');
    const compliance = await actor('compliance');
    const m = (await get(marketing, '/admin/marketing/consent').expect(200)).body;
    expect(m).toMatchObject({ selfExcludedOrCoolingOff: null, selfExcludedButOptedIn: null });
    const c = (await get(compliance, '/admin/marketing/consent').expect(200)).body;
    expect(typeof c.selfExcludedOrCoolingOff).toBe('number');
    expect(typeof c.selfExcludedButOptedIn).toBe('number');
    // the export (Super Admin holds both permissions and may read the register; a role with reports.export but without rg.read gets no such rows)
    const exports = t.app.get(GrowthExportsService);
    const meta = { ip: '127.0.0.1', userAgent: 'vitest', requestId: uid() } as never;
    const without = await exports.export({ id: marketing.id, name: 'Test', permissions: ['marketing.promotions.read', 'reports.export'] } as never, { dataset: 'consent', reason: NOTE }, meta);
    expect(without.content).not.toMatch(/self_excluded/);
    const withRg = await exports.export({ id: compliance.id, name: 'Test', permissions: ['marketing.promotions.read', 'reports.export', 'rg.read', 'aml.read'] } as never, { dataset: 'consent', reason: NOTE }, meta);
    expect(withRg.content).toMatch(/self_excluded_or_cooling_off/);
  });
});

describe('audit in the same transaction (security#12 / power#10)', () => {
  const tx = (fn: (db: Parameters<Parameters<typeof t.prisma.$transaction>[0]>[0]) => Promise<unknown>) => t.prisma.$transaction(async (db) => { await fn(db); });

  it('a comment writes a `marketing.commented` audit row — never the text — and cannot be committed without it', async () => {
    const marketing = await actor('marketing');
    const reviewer = await actor('compliance');
    const item = await create(marketing, 'promotion', promo());
    const body = 'The wagering line needs a second look before approval.';
    const res = await post(reviewer, `/admin/marketing/items/${item.id}/comments`, { version: 1, body }).expect(201);
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'marketing.commented', targetId: item.id } });
    expect(row).toMatchObject({ actorId: reviewer.id, targetType: 'marketing_item' });
    expect(row.metadata).toMatchObject({ commentId: res.body.id, version: 1, length: body.length });
    expect(JSON.stringify({ ...row, seq: String(row.seq) })).not.toContain('wagering line');
    // the database refuses a comment without its audit row
    await expect(
      tx((db) => db.$executeRawUnsafe(`INSERT INTO marketing_comments (id, item_id, version, body, admin_id, admin_name) VALUES (gen_random_uuid(), $1::uuid, 1, 'forged', $2::uuid, 'Forger')`, item.id, reviewer.id)),
    ).rejects.toThrow(/without a matching audit row/);
  });

  it('a delivery batch and its `marketing.dispatched` audit row are ONE transaction: a failing audit row leaves no notification behind', async () => {
    const optedIn = await newPlayer(t);
    await t.http().put('/me/notification-preferences').set(bearer(optedIn.token)).send({ categories: { offers_promotions: { inApp: true } } }).expect(200);
    const marketing = await actor('marketing');
    const item = await publish(marketing, 'notification', {
      name: `Atomic ${uid()}`, category: 'marketing', title: 'Atomic hello', body: 'Entries close soon. 18+ · Terms apply.', ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...base,
    });
    const audit = t.app.get(AuditService);
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit chain unavailable'));
    await expect(dispatch.dispatchDue()).rejects.toThrow(/audit chain unavailable/);
    spy.mockRestore();
    // nothing of the batch survived: no delivery row, no notification, no completion marker
    expect(await t.prisma.marketingDispatch.count({ where: { itemId: item.id } })).toBe(0);
    expect(await t.prisma.notification.count({ where: { userId: optedIn.userId, type: 'promo.campaign' } })).toBe(0);
    // the next run delivers, and the audit row exists with the delivery
    const run = await dispatch.dispatchDue();
    expect(run.delivered).toBeGreaterThanOrEqual(1);
    expect(await t.prisma.notification.count({ where: { userId: optedIn.userId, type: 'promo.campaign' } })).toBe(1);
    const rows = await t.prisma.auditLog.findMany({ where: { action: 'marketing.dispatched', targetId: item.id } });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.reduce((n, r) => n + Number((r.metadata as { delivered: number }).delivered), 0)).toBe(await t.prisma.marketingDispatch.count({ where: { itemId: item.id, channel: 'in_app' } }));
    // …and a delivery row cannot be committed without a batch audit row
    await expect(
      tx((db) => db.$executeRawUnsafe(`INSERT INTO marketing_dispatches (id, item_id, version, user_id, channel, notification_id) VALUES (gen_random_uuid(), $1::uuid, 1, $2::uuid, 'in_app', gen_random_uuid())`, item.id, optedIn.userId)),
    ).rejects.toThrow();
  });
});

describe('the summary and the lists are computed in SQL and bounded (security#10)', () => {
  it('the counts equal what the lists show, an item retired while in review leaves the queue, and rows carry no version content', async () => {
    const marketing = await actor('marketing');
    const reviewer = await actor('compliance');
    // fx12 (runner#6): independent of earlier rows. The reviewer queue is capped (QUEUE_LIMIT = 50, oldest submission first), so
    // items other specs left "in review" in a reused database would push the new one out of it. They are retired first (test data
    // only; the same columns the retire route writes).
    await t.prisma.$executeRaw`
      UPDATE marketing_items SET retired_at = now(), retired_reason = 'e2e: cleared before the summary test', updated_at = now()
       WHERE retired_at IS NULL AND id IN (
         SELECT i.id FROM marketing_items i JOIN marketing_versions v ON v.item_id = i.id AND v.version = i.latest_version
          WHERE v.status = 'in_review')`;
    const queued = await create(marketing, 'announcement', announcement());
    await submit(marketing, queued.id).expect(200);
    const retired = await create(marketing, 'announcement', announcement());
    await submit(marketing, retired.id).expect(200);
    await post(marketing, `/admin/marketing/items/${retired.id}/retire`, { reason: 'Replaced by a newer notice' }).expect(200);
    const live = await publish(marketing, 'announcement', announcement());
    await post(marketing, `/admin/marketing/items/${live.id}/versions`, { content: announcement({ title: 'Edited notice' }), baseVersion: 1, reason: 'Wording update' }).expect(200);

    const sum = (await get(reviewer, '/admin/marketing/summary').expect(200)).body;
    const list = (await get(reviewer, '/admin/marketing/items?kind=announcement').expect(200)).body as { id: string; state: string; review: { status: string }; versions?: unknown }[];
    expect(list.length).toBeLessThanOrEqual(200);
    const c = sum.counts.announcement;
    if (list.length < 200) {
      expect(c.total).toBe(list.length);
      expect(c.live).toBe(list.filter((r) => r.state === 'live').length);
      expect(c.inReview).toBe(list.filter((r) => r.review.status === 'in_review' && r.state !== 'retired').length);
      expect(c.changesRequested).toBe(list.filter((r) => r.review.status === 'changes_requested' && r.state !== 'retired').length);
    }
    expect(sum.reviewQueue.some((r: { id: string }) => r.id === queued.id)).toBe(true);
    expect(sum.reviewQueue.some((r: { id: string }) => r.id === retired.id)).toBe(false);
    expect(sum.reviewQueue.length).toBeLessThanOrEqual(50);
    // fx12 (runner#6): the capped queue says how many wait in all, so the web can print "showing 50 of N"
    expect(sum).toMatchObject({ reviewQueueLimit: 50, reviewQueueTotal: sum.reviewQueue.length, reviewQueueTruncated: false });
    // a second item waits for review, so a queue capped at ONE row is truncated
    const second = await create(marketing, 'announcement', announcement());
    await submit(marketing, second.id).expect(200);
    const small = await t.app.get(MarketingService).summary(new Date(), 1);
    expect(small.reviewQueue).toHaveLength(1);
    expect(small).toMatchObject({ reviewQueueLimit: 1, reviewQueueTruncated: true });
    expect(small.reviewQueueTotal).toBeGreaterThan(1);
    // a row is one line of facts: no versions, no stored content
    for (const row of [...list, ...sum.reviewQueue]) {
      expect(Object.keys(row)).not.toContain('versions');
      expect(Object.keys(row)).not.toContain('content');
    }
    // the newest version (a draft over a live one) is shown with the live content
    expect(list.find((r) => r.id === live.id)).toMatchObject({ state: 'live', latestVersion: 2, liveVersion: 1 });
  });
});

// ── fx12: verify wave 3 pass 2 ────────────────────────────────────────────────────────────────────────────────────

describe('fx12 (runner#2): "blocking" blocks APPROVAL, not SUBMISSION', () => {
  it('an item with a blocking finding can be submitted (it sits in review with its findings) but cannot be approved; the report says so', async () => {
    const marketing = await actor('marketing');
    const reviewer = await actor('compliance');
    const item = await create(marketing, 'announcement', announcement({ type: 'info', message: 'Claim your bonus now and jump in.' }));
    const submitted = await submit(marketing, item.id).expect(200);
    expect(submitted.body).toMatchObject({ status: 'in_review' });
    expect(submitted.body.blocking).toBeGreaterThanOrEqual(1);
    const d = await detail(reviewer, item.id);
    expect(d.report.blocking).toBeGreaterThanOrEqual(1);
    expect(d.report.blockingMeaning).toBe('A blocking finding blocks approval, not submission: the item can be submitted for review, but cannot be approved while one is open.');
    const refused = await post(reviewer, `/admin/marketing/items/${item.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'Trying to approve a blocked item',
      checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
      mfaCode: await reviewer.code(),
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.reason).toBe('BLOCKING_FINDINGS');
    expect((await detail(reviewer, item.id)).versions[0].status).toBe('in_review');
    // changes can still be requested, and the author fixes it in a new version
    const reviewer2 = await actor('compliance');
    await post(reviewer2, `/admin/marketing/items/${item.id}/review`, { version: 1, decision: 'request_changes', reason: 'Plain service wording only' , checklist: [], mfaCode: await reviewer2.code() }).expect(200);
  });

  it('ordinary service copy ("Limited time maintenance window 02:00-04:00 UTC") is not blocked in a service notice; "Ends soon" alone is (no service topic); "Hurry up and check your inbox" and a "limited time" without a time are (fx18, verify4 runner#11)', async () => {
    const marketing = await actor('marketing');
    const alone = await create(marketing, 'announcement', announcement({ type: 'info', title: 'A short notice', message: 'Ends soon' }));
    expect((await submit(marketing, alone.id).expect(200)).body.blocking).toBeGreaterThan(0);
    for (const message of ['Ends soon: scheduled maintenance window', 'Limited time maintenance window 02:00-04:00 UTC', 'Today only the status page is closed for scheduled maintenance']) {
      const item = await create(marketing, 'announcement', announcement({ message }));
      const res = await submit(marketing, item.id).expect(200);
      expect(res.body.blocking, message).toBe(0);
    }
    // scarcity and pressure are not excused by a service word any more (a "limited time" needs a maintenance window that names a time)
    for (const message of ['Hurry up and check your inbox', 'Limited time maintenance window', 'Act now - security upgrade', 'Few places left - maintenance']) {
      const item = await create(marketing, 'announcement', announcement({ message }));
      const res = await submit(marketing, item.id).expect(200);
      expect(res.body.blocking, message).toBeGreaterThan(0);
    }
  });
});

describe('fx12 (security#1): a service-notice link is judged on its resolved path', () => {
  it('"/legal/../games/pool-dice" and its spellings are refused when the notice is written (400), and never reach a player', async () => {
    const marketing = await actor('marketing');
    for (const statusHref of ['/legal/../games/pool-dice', '/legal/%2e%2e/pool', '/responsible-gaming/../promotions', '/legal/../wallet/deposit', '/legal/%252e%252e/pool']) {
      const res = await post(marketing, '/admin/marketing/items', { kind: 'announcement', content: announcement({ type: 'warning', statusHref }), reason: NOTE });
      expect(res.status, statusHref).toBe(400);
    }
    // the allowed pages still pass
    for (const statusHref of ['/status', '/legal/terms', '/responsible-gaming/deposit-limits']) {
      await create(marketing, 'announcement', announcement({ statusHref }));
    }
  });
});

describe('fx12 (security#12): CMS pages never take a path the player app owns, and one live page per path', () => {
  const page = (path: string) => ({
    category: 'help',
    path,
    linkedPromotionRef: null,
    translations: { en: { title: 'Title', body: 'Body text of the page.' }, pt: null },
    ...base,
  });
  it('reserved paths are refused (400); two pages for one path cannot both be approved (409 PATH_IN_USE) until the first is retired', async () => {
    const cms = await actor('marketing');
    for (const path of ['/legal/terms', '/responsible-gaming', '/games/orbit-rush', '/wallet/deposit', '/promotions/welcome']) {
      expect((await post(cms, '/admin/marketing/items', { kind: 'cms_page', content: page(path), reason: NOTE })).status, path).toBe(400);
    }
    const path = `/info/fx12-${uid()}`;
    const first = await publish(cms, 'cms_page', page(path));
    const second = await create(cms, 'cms_page', page(path));
    await submit(cms, second.id).expect(200);
    const refused = await approve(second.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'PATH_IN_USE', path });
    // two approvals in parallel for one path: exactly one wins
    const third = await create(cms, 'cms_page', page(`/info/fx12-${uid()}`));
    const fourth = await create(cms, 'cms_page', page((await detail(cms, third.id)).versions[0].content.path));
    await Promise.all([submit(cms, third.id), submit(cms, fourth.id)]);
    const results = await Promise.all([approve(third.id), approve(fourth.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    // retire the first page and the second one can take the path
    await post(cms, `/admin/marketing/items/${first.id}/retire`, { reason: 'Replaced by a newer page' }).expect(200);
    await approve(second.id).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(200));
    expect(first.id).not.toBe(second.id);
  });
});

describe('fx12 (security#8): the audience excludes players of a default-restricted country even without a geo_rules row', () => {
  it('KP (default list, no row) is excluded, an explicit `allowed` row re-admits it, an explicit `blocked` row excludes a country outside the default list', async () => {
    const audience = t.app.get(MarketingAudienceService);
    const mk = async (country: string) => {
      const pl = await newPlayer(t);
      await t.prisma.user.update({ where: { id: pl.userId }, data: { status: 'active', onboardedAt: new Date() } });
      await t.prisma.userProfile.update({ where: { userId: pl.userId }, data: { country, ageConfirmedAt: new Date() } });
      return pl;
    };
    const included = async (userId: string) => {
      const rows = await t.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT u.id::text AS id FROM users u JOIN user_profiles p ON p.user_id = u.id
         WHERE u.id = ${userId}::uuid AND ${audience.eligibleWhere('members', { marketing: false })}`);
      return rows.length === 1;
    };
    const [pt, kp, nz] = await Promise.all([mk('PT'), mk('KP'), mk('NZ')]);
    await tamperGeoRules(t.prisma, (db) => db.geoRule.deleteMany({ where: { countryCode: { in: ['KP', 'NZ', 'PT'] } } })); // a database WITHOUT explicit rows (geo_rules refuses DELETE: migration 20261204090000)
    t.app.get(GeoService).invalidate();
    expect(await included(pt.userId)).toBe(true);
    expect(await included(kp.userId)).toBe(false); // the finding: this used to stay in every audience
    expect(await included(nz.userId)).toBe(true);
    const rule = (countryCode: string, status: 'allowed' | 'blocked') =>
      tamperGeoRules(t.prisma, (db) => db.geoRule.create({ data: { countryCode, status, reason: 'e2e fx12 audience test' } }));
    try {
      const allowed = await rule('KP', 'allowed');
      expect(await included(kp.userId)).toBe(true); // an explicit permit beats the default list (same logic as GeoService)
      await tamperGeoRules(t.prisma, (db) => db.geoRule.delete({ where: { id: allowed.id } }));
      const blocked = await rule('NZ', 'blocked');
      expect(await included(nz.userId)).toBe(false);
      await tamperGeoRules(t.prisma, (db) => db.geoRule.delete({ where: { id: blocked.id } }));
    } finally {
      await tamperGeoRules(t.prisma, (db) => db.geoRule.deleteMany({ where: { countryCode: { in: ['KP', 'NZ'] } } }));
    }
    // and the breakdown counts the KP player as "restricted region"
    const b = await audience.breakdown('members', false, { seeSelfExclusion: true });
    expect(b.restrictedRegion).toBeGreaterThanOrEqual(1);
  });
});

// ── fx14 (verify3 security#0): the verifier's inducement notice, the checklist item ──────────────────────────────────────────

describe('fx14 (security#0): an essential notice cannot invite anyone to play, and the reviewer confirms it is a service notice', () => {
  const INDUCEMENT = 'Round closes tonight. Your seat is waiting - return to the tables today and take your place.';

  it('the verifier\'s "warning" notice is now blocking (it delivered to 9 excluded players with 0 findings) for every essential type', async () => {
    const marketing = await actor('marketing');
    for (const type of ['warning', 'maintenance', 'regulatory']) {
      const item = await create(marketing, 'announcement', announcement({ type, title: `Service update ${uid()}`, message: INDUCEMENT }));
      const d = await detail(marketing, item.id);
      expect(d.report.ok, type).toBe(false);
      expect(d.report.blocking, type).toBeGreaterThan(0);
      expect(d.report.checks.find((c: { key: string }) => c.key === 'essential_notice'), type).toMatchObject({ state: 'fail', result: 'play or offer wording' });
      await submit(marketing, item.id).expect(200);
      const refused = await approve(item.id);
      expect(refused.status, type).toBe(409);
      expect(refused.body.error.details.reason).toBe('BLOCKING_FINDINGS');
    }
    // the same inducement as an INFO notice is blocked by the offer scan too ("claim your seat", "return to the tables")
    const info = await create(marketing, 'announcement', announcement({ type: 'info', title: `Service update ${uid()}`, message: INDUCEMENT }));
    expect((await detail(marketing, info.id)).report.ok).toBe(false);
  });

  it('an essential notice must name a service topic', async () => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'announcement', announcement({ type: 'warning', title: 'Important', message: 'Please read this notice carefully.' }));
    const d = await detail(marketing, item.id);
    expect(d.report.ok).toBe(false);
    expect(d.report.findings.map((f: { title: string }) => f.title)).toContain('Essential notice names no service topic');
  });

  it('approving an announcement needs the sixth checklist item "this really is a service notice"; the detail serves the list the reviewer must tick', async () => {
    const marketing = await actor('marketing');
    const item = await create(marketing, 'announcement', announcement({ type: 'maintenance' }));
    await submit(marketing, item.id).expect(200);
    const reviewer = await actor('compliance');
    const d = await detail(reviewer, item.id);
    expect(d.reviewChecklist.map((c: { key: string }) => c.key)).toEqual([...REVIEW_CHECKLIST.map((c) => c.key), 'service_notice']);
    expect(d.reviewChecklist.at(-1).label).toMatch(/service notice/);
    const without = await post(reviewer, `/admin/marketing/items/${item.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'Everything but the service-notice confirmation ticked',
      checklist: REVIEW_CHECKLIST.map((c) => c.key),
      mfaCode: await reviewer.code(),
    });
    expect(without.status).toBe(400);
    expect(without.body.error.details).toMatchObject({ field: 'checklist', missing: ['service_notice'] });
    expect((await detail(reviewer, item.id)).versions[0].status).toBe('in_review'); // nothing was decided
    const reviewer2 = await actor('compliance');
    const ok = await post(reviewer2, `/admin/marketing/items/${item.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'A plain maintenance notice, confirmed as a service notice',
      checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
      mfaCode: await reviewer2.code(),
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // every other kind keeps the five items: no sixth tick is asked for
    const promotion = await create(marketing, 'promotion', promo());
    expect((await detail(reviewer, promotion.id)).reviewChecklist).toEqual(REVIEW_CHECKLIST);
    await submit(marketing, promotion.id).expect(200);
    const reviewer3 = await actor('compliance');
    const approved = await post(reviewer3, `/admin/marketing/items/${promotion.id}/review`, {
      version: 1,
      decision: 'approve',
      reason: 'Terms, dates and audience checked',
      checklist: REVIEW_CHECKLIST.map((c) => c.key),
      mfaCode: await reviewer3.code(),
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  });

  it('a banner or promotion with one service word and urgency wording is blocking (verify3 truth#0), through the API too', async () => {
    const marketing = await actor('marketing');
    const promotion = await publish(marketing, 'promotion', promo());
    const item = await create(marketing, 'banner', banner(promotion.ref, { headline: 'Hurry! Only 5 seats left at the live table, now with a security upgrade' }));
    const d = await detail(marketing, item.id);
    expect(d.report.checks.find((c: { key: string }) => c.key === 'prohibited_terms').state).toBe('fail');
    expect(d.report.findings.some((f: { title: string; blocking: boolean }) => f.title.startsWith('Fake urgency') && f.blocking)).toBe(true);
  });
});
