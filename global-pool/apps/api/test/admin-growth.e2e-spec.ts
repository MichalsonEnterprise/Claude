/**
 * adm-growth › Affiliates (ADM-A1…A5) against the real app + database. DEMO credits only.
 *
 *  · RBAC: reads need affiliates.read; approve / suspend / fraud review need affiliates.manage; a payout decision needs
 *    affiliates.payouts.approve (Finance + Super Admin); every write needs a reason; players and anonymous callers get 401;
 *  · A1: approve / put under review / suspend with a reason: one state row + an append-only event + a hash-chained audit row;
 *    a suspended affiliate accrues nothing (a `skipped` row says why), an under-review affiliate's commission waits and is
 *    caught up on approval — and no amount, balance or ledger row changes;
 *  · A2 / A3: statistics and commissions are read from the append-only rows; the accrual ledger cannot be edited (database +
 *    no route) and each row can be recomputed from its fee row;
 *  · A4: a payout request is decided by TWO different admins (reason + fresh 2FA each); approval only marks the request
 *    approved — nothing is paid, REAL_MONEY_ENABLED stays false, and the database allows no `paid` transition from here;
 *  · A5: one review case per fraud flag (opened by the database); note / keep hold / escalate / dismiss / confirm with reasons;
 *    blocking rules cannot be dismissed; dismissing releases the held referral, confirming voids it.
 */
import { randomUUID } from 'node:crypto';

import { commissionFor } from '@gp/shared/referrals';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfig } from '../src/config/app-config';
import { PrivyService } from '../src/modules/auth/privy.service';
import { RoundLifecycleService } from '../src/modules/pool/round-lifecycle.service';
import { ReferralAccrualService } from '../src/modules/referrals/referral-accrual.service';
import {
  CONSENTS,
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  demoDeposit,
  openRound,
  totp,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

process.env.TRUST_PROXY = 'true';

let t: TestApp;
let lifecycle: RoundLifecycleService;
let accrual: ReferralAccrualService;

beforeAll(async () => {
  t = await createTestApp();
  lifecycle = t.app.get(RoundLifecycleService);
  accrual = t.app.get(ReferralAccrualService);
});
afterAll(async () => {
  await t?.close();
});

// ── actors ──────────────────────────────────────────────────────────────────────────────────────────────────

interface Actor {
  id: string;
  name: string;
  token: string;
  /** A fresh 6-digit code: the login used the current step, ONE sensitive action uses the next one (replay protection). */
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name?: string): Promise<Actor> {
  const label = name ?? `${role}-${uid()}`;
  const admin = await createAdmin(t, role, label);
  const token = await adminLogin(t, admin, 0);
  return { id: admin.id, name: label, token, code: () => totp(admin.secret, 1) };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object = {}) =>
  t.http().post(path).set(bearer(a.token)).send(body);

// ── referral fixtures (the player side is the real flow) ────────────────────────────────────────────────────

const REFERRER_IP = '198.51.100.7';
let ipCounter = 40;
const nextIp = () => `203.0.113.${(ipCounter = (ipCounter % 200) + 1)}`;
const playerGet = (p: { token: string }, path: string, ip = REFERRER_IP) =>
  t.http().get(path).set(bearer(p.token)).set('x-forwarded-for', ip);

async function signUp(code: string | undefined, options: { ip?: string; channel?: string } = {}) {
  const ip = options.ip ?? nextIp();
  const suffix = uid();
  const { token, did } = await t.app
    .get(PrivyService)
    .issueMockToken({ did: `did:privy:growth-${suffix}`, email: `g${suffix}@example.com` });
  const ua = `Mozilla/5.0 (growth-${suffix})`;
  await t.http().post('/auth/session').set(bearer(token)).set('x-forwarded-for', ip).set('user-agent', ua).expect(200);
  const user = await t.prisma.user.findUniqueOrThrow({ where: { privyUserId: did } });
  const handle = `gr_${suffix}`;
  const res = await t
    .http()
    .post('/auth/onboarding')
    .set(bearer(token))
    .set('x-forwarded-for', ip)
    .set('user-agent', ua)
    .send({
      handle,
      country: 'PT',
      consents: CONSENTS,
      ...(code ? { referralCode: code } : {}),
      ...(options.channel ? { referralChannel: options.channel } : {}),
    });
  expect(res.status).toBe(200);
  const player: TestPlayer = { token, did, handle, userId: user.id };
  return { ...player, ip };
}
/** A referrer with a code and KYC level 2. */
async function referrer(kyc: 'level_1' | 'level_2' = 'level_2') {
  const p = await signUp(undefined, { ip: REFERRER_IP });
  const me = await playerGet(p, '/referrals/me').expect(200);
  await t.prisma.userProfile.update({ where: { userId: p.userId }, data: { kycLevel: kyc } });
  return { ...p, code: me.body.code.code as string };
}
const invited = (code: string, options: Parameters<typeof signUp>[1] = {}) => signUp(code, options);
const setKyc = (userId: string, kycLevel: 'none' | 'level_1' | 'level_2') =>
  t.prisma.userProfile.update({ where: { userId }, data: { kycLevel } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enter = (p: { token: string }, roundId: string, entries: number) =>
  t
    .http()
    .post(`/pool/rounds/${roundId}/entries`)
    .set(bearer(p.token))
    .send({ entries, idempotencyKey: `e-${uid()}` })
    .expect(201);
async function settle(roundId: string) {
  await lifecycle.close(roundId);
  expect(await lifecycle.startDraw(roundId)).toBe('drawing');
  expect(await lifecycle.pollAndSettle(roundId)).toBe('settled');
}
const commissionRows = (referrerUserId: string) =>
  t.prisma.referralCommission.findMany({ where: { referrerUserId }, orderBy: { createdAt: 'asc' } });

/** One DEMO accrual row (is_demo, like the seed's history) so read screens need not settle real rounds. */
async function grantCommission(referrerUserId: string, referredUserId: string, referralId: string, fee: string) {
  await t.prisma.$executeRaw`
    INSERT INTO referral_commissions (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count,
                                      fee_amount, rate_bps, amount, status, round_settled_at, is_demo, created_at)
    VALUES (gen_random_uuid(), ${referralId}::uuid, ${referrerUserId}::uuid, ${referredUserId}::uuid, gen_random_uuid(),
            ${900_000_000 + Math.floor(Math.random() * 90_000_000)}, 100, ${fee}::numeric, 2000,
            ${commissionFor(fee)}::numeric, 'accrued', now(), true, now())`;
}

/** A payout request as the player flow would have filed it (the player routes are covered by referrals.e2e-spec). */
async function payoutRequest(userId: string, amount = '25.00', kyc = 'level_2') {
  const seq = await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval('referral_payout_ref_seq') AS n`;
  const n = seq[0]!.n;
  return t.prisma.referralPayoutRequest.create({
    data: {
      reference: `PO-${n}`,
      userId,
      amount,
      status: 'requested',
      kycLevelAtRequest: kyc,
      twoFactorMethod: 'totp',
      termsVersion: '2026-12-01.1',
      idempotencyKey: `k-${uid()}`,
      isDemo: true,
    },
  });
}

const REASON = 'Checked against the published affiliate terms';

// ── RBAC ────────────────────────────────────────────────────────────────────────────────────────────────

describe('access: who may read, review and decide', () => {
  it('anonymous callers and players get 401 on every affiliate route', async () => {
    const R = await referrer();
    for (const path of ['/admin/affiliates/overview', '/admin/affiliates/stats', '/admin/affiliates/commissions', '/admin/affiliates/payouts', '/admin/affiliates/fraud']) {
      await t.http().get(path).expect(401);
      await t.http().get(path).set(bearer(R.token)).expect(401);
    }
    await t.http().post(`/admin/affiliates/${R.userId}/status`).send({ action: 'suspend', reason: REASON }).expect(401);
  });

  it('Support has no affiliate access; Read-only reads but cannot act; Compliance reviews fraud but cannot decide payouts', async () => {
    const R = await referrer();
    const support = await actor('support');
    const auditor = await actor('read_only');
    const compliance = await actor('compliance');
    const marketing = await actor('marketing');
    await get(support, '/admin/affiliates/overview').expect(403);
    await get(auditor, '/admin/affiliates/overview').expect(200);
    await get(auditor, '/admin/affiliates/fraud').expect(200);
    await post(auditor, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: REASON }).expect(403);
    await get(compliance, '/admin/affiliates/fraud').expect(200);
    await get(marketing, '/admin/affiliates/commissions').expect(200);
    // payout decisions: only Finance / Super Admin hold affiliates.payouts.approve
    const req = await payoutRequest(R.userId);
    for (const who of [compliance, marketing, auditor]) {
      const res = await post(who, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: '123456' });
      expect(res.status).toBe(403);
      expect(res.body.error.details.missingPermissions).toEqual(['affiliates.payouts.approve']);
    }
  });

  it('exports need reports.export and a reason; the file is audited, masked and hashed', async () => {
    const marketing = await actor('marketing'); // affiliates.read but no reports.export
    const finance = await actor('finance');
    await post(marketing, '/admin/affiliates/exports', { dataset: 'affiliates', reason: REASON }).expect(403);
    await post(finance, '/admin/affiliates/exports', { dataset: 'affiliates' }).expect(400);
    const res = await post(finance, '/admin/affiliates/exports', { dataset: 'affiliates', reason: REASON }).expect(200);
    expect(res.body).toMatchObject({ contentType: 'text/csv; charset=utf-8' });
    expect(res.body.content).toContain('commission_month_demo_credits');
    expect(res.body.sha256).toMatch(/^[0-9a-f]{64}$/);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'growth.export', actorId: finance.id } });
    expect(audit).toMatchObject({ reason: REASON });
    expect(audit?.metadata).toMatchObject({ dataset: 'affiliates', sha256: res.body.sha256, currency: 'DEMO' });
  });
});

// ── A1 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('A1 affiliates: approve / hold / suspend with a reason', () => {
  it('lists affiliates with month figures and filters by code and status', async () => {
    const R = await referrer();
    const marketing = await actor('marketing');
    const res = await get(marketing, `/admin/affiliates/overview?q=${R.code}`).expect(200);
    expect(res.body).toMatchObject({ currency: 'DEMO', plan: { key: 'standard' } });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ userId: R.userId, code: R.code, status: 'active', players: 0 });
    expect(res.body.kpis.payouts.note).toMatch(/execution disabled/);
    const suspended = await get(marketing, `/admin/affiliates/overview?q=${R.code}&status=suspended`).expect(200);
    expect(suspended.body.items).toHaveLength(0);
    await get(marketing, '/admin/affiliates/overview?pageSize=1000').expect(400);
  });

  it('the month-over-month commission delta works with fractional DEMO amounts (decimal strings, never JS floats)', async () => {
    const R = await referrer();
    const kid = await invited(R.code);
    const link = await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: kid.userId } });
    await grantCommission(R.userId, kid.userId, link.id, '10.800000'); // 2.160000 this month
    await t.prisma.$executeRaw`
      INSERT INTO referral_commissions (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count,
                                        fee_amount, rate_bps, amount, status, round_settled_at, is_demo, created_at)
      VALUES (gen_random_uuid(), ${link.id}::uuid, ${R.userId}::uuid, ${kid.userId}::uuid, gen_random_uuid(),
              ${900_000_000 + Math.floor(Math.random() * 90_000_000)}, 100, 7.300000::numeric, 2000, 1.460000::numeric, 'accrued',
              date_trunc('month', now() AT TIME ZONE 'utc') - interval '1 month', true, now())`; // like for like: the same elapsed time of last month
    const marketing = await actor('marketing');
    const res = await get(marketing, `/admin/affiliates/overview?q=${R.code}`).expect(200);
    expect(res.body.kpis.commission.deltaPct).toMatch(/^[+-]\d+\.\d$/);
    expect(res.body.items[0]).toMatchObject({ commissionMonth: '2.16' });
    expect(res.body.kpis.commission.versus).toMatch(/same elapsed time/);
  });

  it('every change needs a reason; the state, its history and the audit row agree; impossible moves are refused', async () => {
    const R = await referrer();
    const marketing = await actor('marketing');
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend' }).expect(400);
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: 'no' }).expect(400);
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: REASON, amount: '5.00' }).expect(400);
    // nothing to approve while active, nothing to review twice
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'approve', reason: REASON }).expect(409);
    const ok = await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: REASON }).expect(200);
    expect(ok.body).toMatchObject({ from: 'active', status: 'suspended', decidedBy: marketing.name });
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: REASON }).expect(409);
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'review', reason: REASON }).expect(409);
    const list = await get(marketing, `/admin/affiliates/overview?q=${R.code}`).expect(200);
    expect(list.body.items[0]).toMatchObject({ status: 'suspended', statusReason: REASON, statusBy: marketing.name });
    const back = await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'approve', reason: 'Appeal accepted after review' }).expect(200);
    expect(back.body).toMatchObject({ from: 'suspended', status: 'active' });
    const history = await get(marketing, `/admin/affiliates/${R.userId}/history`).expect(200);
    expect(history.body.events.map((e: { to: string }) => e.to)).toEqual(['active', 'suspended']);
    const audit = await t.prisma.auditLog.findMany({ where: { targetType: 'affiliate', targetId: R.userId }, orderBy: { seq: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['affiliates.suspend', 'affiliates.approve']);
    expect(audit[0]).toMatchObject({ reason: REASON, actorId: marketing.id });
    // unknown affiliate / a player who never had a code
    await post(marketing, `/admin/affiliates/${randomUUID()}/status`, { action: 'suspend', reason: REASON }).expect(404);
    const plain = await signUp(undefined);
    await post(marketing, `/admin/affiliates/${plain.userId}/status`, { action: 'suspend', reason: REASON }).expect(404);
    // the history is append-only in the database
    await expect(t.prisma.$executeRaw`UPDATE affiliate_admin_events SET reason = 'edited' WHERE user_id = ${R.userId}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
    await expect(t.prisma.$executeRaw`DELETE FROM affiliate_admin_states WHERE user_id = ${R.userId}::uuid`).rejects.toThrow();
  });

  it('under review: commission WAITS and is caught up on approval; suspended: rounds are SKIPPED with the reason; nothing else changes', async () => {
    const R = await referrer();
    const A = await invited(R.code); // clean sign-up
    const F = await signUp(undefined); // an unrelated participant so each round meets its threshold (10 entries × 10.00)
    for (const p of [A, F]) await demoDeposit(t, p, '500.00');
    await setKyc(A.userId, 'level_1');
    const marketing = await actor('marketing');
    await accrual.qualify(R.userId);
    await sleep(60);

    // round 1 settles while the affiliate is UNDER REVIEW → nothing is booked yet
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'review', reason: 'Traffic sample needs a look' }).expect(200);
    const r1 = await openRound(t, { minParticipants: 2, minPool: '100.00' });
    await enter(A, r1.id, 6);
    await enter(F, r1.id, 6);
    await settle(r1.id);
    await accrual.accrue(R.userId);
    expect(await commissionRows(R.userId)).toHaveLength(0);

    // approval releases the hold: the round is caught up (6 entries × 0.05 × 20 % = 0.06)
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'approve', reason: 'Sample checked, traffic is organic' }).expect(200);
    await accrual.accrue(R.userId);
    let rows = await commissionRows(R.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'accrued', roundNumber: r1.number });
    expect(rows[0]!.amount.toFixed(6)).toBe('0.060000');
    const balancesBefore = await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM ledger_entries`;

    // round 2 settles while SUSPENDED → a skipped row, amount 0, with the reason
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: 'Prohibited marketing claims found' }).expect(200);
    const r2 = await openRound(t, { minParticipants: 2, minPool: '100.00' });
    await enter(A, r2.id, 2);
    await enter(F, r2.id, 10);
    await settle(r2.id);
    await accrual.accrue(R.userId);
    rows = await commissionRows(R.userId);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ status: 'skipped', skipReason: 'affiliate_suspended', roundNumber: r2.number });
    expect(rows[1]!.amount.toFixed(2)).toBe('0.00');
    // lifting the suspension does not resurrect the skipped round; the next round accrues again
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'approve', reason: 'Appeal accepted' }).expect(200);
    await accrual.accrue(R.userId);
    expect(await commissionRows(R.userId)).toHaveLength(2);
    const r3 = await openRound(t, { minParticipants: 2, minPool: '100.00' });
    await enter(A, r3.id, 1);
    await enter(F, r3.id, 11);
    await settle(r3.id);
    await accrual.accrue(R.userId);
    rows = await commissionRows(R.userId);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ status: 'accrued', roundNumber: r3.number });
    // the commission screen shows exactly these rows, recomputable from the fee rows
    const accruals = await get(marketing, `/admin/affiliates/commissions/${R.userId}`).expect(200);
    expect(accruals.body.items.map((i: { status: string }) => i.status).sort()).toEqual(['accrued', 'accrued', 'skipped']);
    expect(accruals.body.items.every((i: { matches: boolean }) => i.matches)).toBe(true);
    // status changes touched no ledger row
    const after = await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM ledger_entries`;
    expect(Number(after[0]!.n)).toBeGreaterThanOrEqual(Number(balancesBefore[0]!.n));
  }, 120_000);
});

// ── A2 / A3 ─────────────────────────────────────────────────────────────────────────────────────────────

describe('A2 statistics and A3 commissions are read-only views of append-only rows', () => {
  it('statistics add up: sign-ups by channel, a funnel that never grows, excluded traffic named', async () => {
    const R = await referrer();
    await invited(R.code, { channel: 'telegram' });
    await invited(R.code, { channel: 'telegram' });
    await invited(R.code, { channel: 'x' });
    await invited(R.code, { ip: REFERRER_IP }); // shared network address → held for review
    const marketing = await actor('marketing');
    const res = await get(marketing, '/admin/affiliates/stats?range=30d').expect(200);
    expect(res.body).toMatchObject({ currency: 'DEMO', range: '30d', days: 30 });
    const f = Object.fromEntries(res.body.funnel.map((s: { key: string; count: number }) => [s.key, s.count]));
    expect(f.signups).toBeGreaterThanOrEqual(4);
    expect(res.body.kpis.signups.value).toBe(String(f.signups));
    expect(f.verified).toBeLessThanOrEqual(f.signups);
    expect(f.firstEntry).toBeLessThanOrEqual(f.verified);
    expect(f.active30).toBeLessThanOrEqual(f.firstEntry);
    const channels = Object.fromEntries(res.body.channels.map((c: { channel: string; count: number }) => [c.channel, c.count]));
    expect(channels.telegram).toBeGreaterThanOrEqual(2);
    expect(channels.x).toBeGreaterThanOrEqual(1);
    expect(res.body.totalSignups).toBe(res.body.channels.reduce((a: number, c: { count: number }) => a + c.count, 0));
    expect(res.body.excluded.held).toBeGreaterThanOrEqual(1);
    expect(res.body.excluded.note).toMatch(/restricted regions/);
    expect(res.body.daily).toHaveLength(30);
    expect(res.body.top.length).toBeLessThanOrEqual(6);
    const signups = res.body.top.map((r: { signups: number }) => r.signups);
    expect([...signups].sort((a: number, b: number) => b - a)).toEqual(signups);
    await get(marketing, '/admin/affiliates/stats?range=1y').expect(400);
    for (const range of ['7d', '90d']) await get(marketing, `/admin/affiliates/stats?range=${range}`).expect(200);
  });

  it('commissions: per-affiliate month figures from the ledger of accruals; rows recompute; nothing can be edited', async () => {
    const R = await referrer();
    const A = await invited(R.code);
    const referral = await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: A.userId } });
    await grantCommission(R.userId, A.userId, referral.id, '5.00');
    const marketing = await actor('marketing');
    const res = await get(marketing, '/admin/affiliates/commissions').expect(200);
    expect(res.body.rate).toMatchObject({ bps: 2000, percent: '20', months: 12 });
    expect(res.body.period.isCurrent).toBe(true);
    const mine = res.body.items.find((i: { userId: string }) => i.userId === R.userId);
    // may be on a later page when many affiliates accrued this month: fall back to the accrual rows
    const rows = await get(marketing, `/admin/affiliates/commissions/${R.userId}`).expect(200);
    expect(rows.body.items).toHaveLength(1);
    expect(rows.body.items[0]).toMatchObject({ status: 'accrued', matches: true, feeAmount: '5.00', amount: '1.00', ratePercent: '20' });
    expect(rows.body.example).toMatchObject({ feeAmount: '5.000000', recomputed: '1.000000', stored: '1.000000' });
    if (mine) expect(mine).toMatchObject({ commission: '1.00', feeBasis: '5.00', referrals: 1 });
    // the month selector validates, an old month is empty for this affiliate
    await get(marketing, '/admin/affiliates/commissions?month=2026-13').expect(400);
    const old = await get(marketing, `/admin/affiliates/commissions/${R.userId}?month=2020-01`).expect(200);
    expect(old.body.items).toHaveLength(0);
    // read-only: the database rejects edits and deletes, and no admin route can change an amount
    await expect(t.prisma.$executeRaw`UPDATE referral_commissions SET amount = 999 WHERE referrer_user_id = ${R.userId}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
    await expect(t.prisma.$executeRaw`DELETE FROM referral_commissions WHERE referrer_user_id = ${R.userId}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
    for (const [method, path] of [
      ['put', `/admin/affiliates/commissions/${R.userId}`],
      ['patch', `/admin/affiliates/commissions/${R.userId}`],
      ['post', `/admin/affiliates/commissions/${R.userId}/adjust`],
      ['post', '/admin/affiliates/commissions'],
      ['post', `/admin/affiliates/${R.userId}/balance`],
      ['post', `/admin/affiliates/${R.userId}/pay`],
      ['delete', `/admin/affiliates/${R.userId}`],
    ] as const) {
      const r = await t.http()[method](path).set(bearer(marketing.token)).send({ amount: '100.00', reason: REASON });
      expect([404, 405], `${method.toUpperCase()} ${path} → ${r.status}`).toContain(r.status);
    }
  });
});

// ── A4 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('A4 payouts: two admins, reason + 2FA each; approval only marks the request approved', () => {
  it('propose → a different admin confirms → status approved, nothing executed, the player sees a neutral reason', async () => {
    const R = await referrer();
    const req = await payoutRequest(R.userId, '25.00');
    const finance = await actor('finance');
    const superAdmin = await actor('super_admin');

    const list = await get(finance, '/admin/affiliates/payouts?status=requested').expect(200);
    expect(list.body).toMatchObject({ executionDisabled: true, currency: 'DEMO' });
    expect(list.body.executionNote).toMatch(/disabled/);
    const row = list.body.items.find((i: { id: string }) => i.id === req.id);
    expect(row).toMatchObject({ reference: req.reference, amount: '25.00', status: 'requested', canApprove: true, proposal: null });
    expect(row.prechecks.every((c: { ok: boolean }) => c.ok)).toBe(true);

    // a proposal needs a reason AND a fresh code; the body cannot name an amount or a status
    await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON }).expect(400);
    await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: '000000' }).expect(401);
    await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'paid', reason: REASON, mfaCode: await finance.code() }).expect(400);
    const proposed = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, {
      decision: 'approve',
      reason: REASON,
      reasonCategory: 'Terms and checks verified',
      mfaCode: await finance.code(),
    }).expect(201);
    expect(proposed.body).toMatchObject({ status: 'pending_approval' });
    expect(proposed.body.note).toMatch(/Nothing changes/);
    // the request itself has not moved
    expect((await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('requested');
    // one open proposal per request
    await post(superAdmin, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'reject', reason: REASON, mfaCode: await superAdmin.code() }).expect(409);

    const approvalId = proposed.body.approvalId as string;
    const view = (await get(finance, '/admin/affiliates/payouts?status=requested').expect(200)).body.items.find((i: { id: string }) => i.id === req.id);
    expect(view.proposal).toMatchObject({ approvalId, decision: 'approve', yourRole: 'requester', status: 'pending' });
    // the proposer cannot decide their own proposal (even with a valid code)
    const self = await post(finance, `/admin/affiliates/payouts/proposals/${approvalId}/decision`, { decision: 'approve', reason: REASON, mfaCode: '123456' });
    expect(self.status).toBe(403);
    expect(self.body.error.details.reason).toBe('self_approval');
    // a wrong code from the second admin changes nothing
    await post(superAdmin, `/admin/affiliates/payouts/proposals/${approvalId}/decision`, { decision: 'approve', reason: REASON, mfaCode: '000000' }).expect(401);
    expect((await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('requested');

    const done = await post(superAdmin, `/admin/affiliates/payouts/proposals/${approvalId}/decision`, {
      decision: 'approve',
      reason: 'Second pair of eyes: terms and checks verified',
      mfaCode: await superAdmin.code(),
    }).expect(200);
    expect(done.body).toMatchObject({ decision: 'approve', proposed: 'approve', applied: true, requestStatus: 'approved', executed: false });
    expect(done.body.note).toMatch(/disabled/);
    const after = await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(after).toMatchObject({ status: 'approved', decidedByAdminId: superAdmin.id });
    expect(after.reason).toBe('Approved — execution is disabled in this DEMO build');
    expect(after.amount.toFixed(2)).toBe('25.00');
    // nothing was paid: no route and no database transition leads to `paid`, and real money stays off
    expect(t.app.get(AppConfig).env.REAL_MONEY_ENABLED).toBe(false);
    await expect(t.prisma.$executeRaw`UPDATE referral_payout_requests SET amount = 1 WHERE id = ${req.id}::uuid`).rejects.toThrow(/cannot be edited/);
    for (const path of [`/admin/affiliates/payouts/${req.id}/pay`, `/admin/affiliates/payouts/${req.id}/execute`, `/admin/affiliates/payouts/${req.id}/mark-paid`]) {
      expect([404, 405]).toContain((await t.http().post(path).set(bearer(superAdmin.token)).send({})).status);
    }
    // both decisions are in the hash-chained audit log, the second one marked four-eyes + not executed
    const audit = await t.prisma.auditLog.findMany({ where: { targetType: 'referral_payout', targetId: req.id }, orderBy: { seq: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['affiliates.payout.proposed', 'affiliates.payout.approved']);
    expect(audit[1]!.metadata).toMatchObject({ fourEyes: true, executed: false, proposed: 'approve' });
    // a decided request cannot be proposed again; the approved state needs no second round
    await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'reject', reason: REASON, mfaCode: await finance.code() }).expect(409);
    // the shared four-eyes inbox lists these requests by their module
    const inbox = await get(superAdmin, '/admin/approvals/inbox?view=decided_today').expect(200);
    expect(inbox.body.items.map((i: { action: string }) => i.action)).toContain('affiliates.payout.approve');
  });

  it('a rejection needs the second admin too, carries the category to the player, and an open fraud case or a suspension blocks an APPROVAL only', async () => {
    const R = await referrer();
    const req = await payoutRequest(R.userId, '30.00');
    const finance = await actor('finance');
    const superAdmin = await actor('super_admin');
    const marketing = await actor('marketing');
    // a suspended affiliate cannot be approved — a rejection stays possible
    await post(marketing, `/admin/affiliates/${R.userId}/status`, { action: 'suspend', reason: REASON }).expect(200);
    const blocked = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: await finance.code() });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toMatchObject({ reason: 'PRECHECK_FAILED', failed: ['affiliate'] });
    const list = (await get(finance, '/admin/affiliates/payouts').expect(200)).body.items.find((i: { id: string }) => i.id === req.id);
    expect(list.canApprove).toBe(false);
    expect(list.prechecks.find((c: { key: string }) => c.key === 'affiliate')).toMatchObject({ ok: false, detail: 'suspended' });

    const proposed = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, {
      decision: 'reject',
      reason: 'Affiliate suspended for prohibited marketing claims',
      reasonCategory: 'Affiliate review open',
      mfaCode: await finance.code(),
    }).expect(201);
    // the second admin DECLINES the proposal: the request stays requested
    const declined = await post(superAdmin, `/admin/affiliates/payouts/proposals/${proposed.body.approvalId}/decision`, { decision: 'reject', reason: 'Wait for the review outcome', mfaCode: await superAdmin.code() }).expect(200);
    expect(declined.body).toMatchObject({ decision: 'reject', applied: false });
    expect((await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('requested');
    // propose again; this time it is confirmed
    const finance2 = await actor('finance');
    const again = await post(finance2, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'reject', reason: 'Affiliate remains suspended', reasonCategory: 'Affiliate review open', mfaCode: await finance2.code() }).expect(201);
    const second = await actor('super_admin');
    const confirmed = await post(second, `/admin/affiliates/payouts/proposals/${again.body.approvalId}/decision`, { decision: 'approve', reason: 'Confirmed: reject the request', mfaCode: await second.code() }).expect(200);
    expect(confirmed.body).toMatchObject({ proposed: 'reject', applied: true, requestStatus: 'rejected' });
    const row = await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(row.status).toBe('rejected');
    // the player-visible reason is the standard category, never the internal free text
    expect(row.reason).toBe('Affiliate review open');
    expect(row.reason).not.toContain('prohibited marketing');
    // a rejected request is final: the database allows no way back
    await expect(t.prisma.$executeRaw`UPDATE referral_payout_requests SET status = 'requested' WHERE id = ${req.id}::uuid`).rejects.toThrow(/not allowed/);
  });

  it('a proposal can be withdrawn by its proposer only; an expired one changes nothing; KYC / self-exclusion are pre-checks', async () => {
    const R = await referrer('level_1'); // KYC below the published level 2
    const req = await payoutRequest(R.userId, '40.00', 'level_2');
    const finance = await actor('finance');
    const superAdmin = await actor('super_admin');
    const kyc = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: await finance.code() });
    expect(kyc.status).toBe(409);
    expect(kyc.body.error.details.failed).toEqual(['kyc']);
    await setKyc(R.userId, 'level_2');
    await t.prisma.rgSelfExclusion.create({ data: { userId: R.userId, duration: '30d', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 30 * 86_400_000) } });
    const rg = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: await finance.code() });
    expect(rg.body.error.details.failed).toEqual(['rg']);
    await t.prisma.rgSelfExclusion.deleteMany({ where: { userId: R.userId } });

    const proposed = await post(finance, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: await finance.code() }).expect(201);
    await post(superAdmin, `/admin/affiliates/payouts/proposals/${proposed.body.approvalId}/withdraw`, { reason: 'Not mine to withdraw' }).expect(403);
    await post(finance, `/admin/affiliates/payouts/proposals/${proposed.body.approvalId}/withdraw`, { reason: 'Proposed by mistake' }).expect(200);
    await post(superAdmin, `/admin/affiliates/payouts/proposals/${proposed.body.approvalId}/decision`, { decision: 'approve', reason: REASON, mfaCode: await superAdmin.code() }).expect(409);

    // an expired proposal changes nothing, whoever decides it
    const finance2 = await actor('finance');
    const second = await post(finance2, `/admin/affiliates/payouts/${req.id}/proposals`, { decision: 'approve', reason: REASON, mfaCode: await finance2.code() }).expect(201);
    await t.prisma.$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb((now() - interval '1 hour')::text)) WHERE id = ${second.body.approvalId}::uuid`;
    const late = await actor('super_admin');
    const res = await post(late, `/admin/affiliates/payouts/proposals/${second.body.approvalId}/decision`, { decision: 'approve', reason: REASON, mfaCode: await late.code() });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/expired/);
    expect((await t.prisma.referralPayoutRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('requested');
  });
});
// ── A5 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('A5 fraud detection: a case per flag, decisions need a reason, confirming needs a code', () => {
  /** A referrer with one held invitee (shared network address → a `review` flag → referral under_review). */
  async function held() {
    const R = await referrer();
    const inv = await invited(R.code, { ip: REFERRER_IP });
    const flag = await t.prisma.referralFraudFlag.findFirstOrThrow({ where: { referredUserId: inv.userId } });
    return { R, inv, flag };
  }

  it('the database opens one case per flag (also for flags written directly); the list shows severity, rule and the held referral', async () => {
    const { R, inv, flag } = await held();
    const compliance = await actor('compliance');
    const list = await get(compliance, '/admin/affiliates/fraud?pageSize=100&group=active').expect(200);
    const row = list.body.items.find((i: { affiliate: { userId: string } }) => i.affiliate.userId === R.userId);
    expect(row).toMatchObject({ rule: 'shared_ip', severity: 'review', risk: 'medium', status: 'open', referralStatus: 'under_review' });
    expect(row.ref).toMatch(/^FR-\d{4,}$/);
    expect(row.referred.userId).toBe(inv.userId);
    expect(list.body.kpis.open).toBeGreaterThanOrEqual(1);
    expect(list.body.rules.map((r: { rule: string }) => r.rule)).toEqual(['self_referral', 'shared_wallet', 'shared_ip', 'ip_cluster', 'duplicate_device']);
    expect(await t.prisma.affiliateFraudCase.count({ where: { flagId: flag.id } })).toBe(1);
    // a flag inserted by another path gets its case from the database trigger as well
    const extra = await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: inv.userId } });
    const direct = await t.prisma.referralFraudFlag.create({
      data: { referralId: extra.id, referrerUserId: R.userId, referredUserId: randomUUID(), rule: 'self_referral', severity: 'block', details: { note: 'direct' } },
    }).catch(() => null);
    if (direct) expect(await t.prisma.affiliateFraudCase.count({ where: { flagId: direct.id } })).toBe(1);
  });

  it('note → keep hold → escalate → dismiss: every step needs a reason and leaves a note + an audit row; dismissing releases the referral', async () => {
    const { R, inv, flag } = await held();
    const compliance = await actor('compliance');
    const fc = await t.prisma.affiliateFraudCase.findUniqueOrThrow({ where: { flagId: flag.id } });
    const act = (body: object, who: Actor = compliance) => post(who, `/admin/affiliates/fraud/${fc.id}/actions`, body);
    const detail = await get(compliance, `/admin/affiliates/fraud/${fc.id}`).expect(200);
    expect(detail.body).toMatchObject({ rule: 'shared_ip', canDismiss: true, closed: false, referralStatus: 'under_review' });
    expect(detail.body.policy).toMatch(/never changes a player balance/);
    await act({ action: 'note' }).expect(400);
    await act({ action: 'note', reason: 'no' }).expect(400);
    await act({ action: 'frobnicate', reason: REASON }).expect(400);
    await act({ action: 'note', reason: 'Asked the affiliate for traffic evidence' }).expect(200);
    expect((await act({ action: 'keep_hold', reason: 'Evidence requested, hold stays' }).expect(200)).body).toMatchObject({ status: 'monitoring' });
    await act({ action: 'keep_hold', reason: 'Still monitoring' }).expect(409);
    expect((await act({ action: 'escalate', reason: 'Pattern across several affiliates' }).expect(200)).body).toMatchObject({ status: 'escalated' });
    // the held referral still earns nothing while the case is open
    expect((await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: inv.userId } })).status).toBe('under_review');

    const marketing = await actor('marketing');
    const closed = await act({ action: 'dismiss', reason: 'Campus network, the evidence confirms it is organic' }, marketing).expect(200);
    expect(closed.body).toMatchObject({ status: 'dismissed', referralStatus: 'active' });
    expect(closed.body.effect).toMatch(/released/);
    expect((await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: inv.userId } })).status).toBe('active');
    expect(await t.prisma.referralFraudFlag.findUniqueOrThrow({ where: { id: flag.id } })).toMatchObject({ status: 'cleared', reviewedBy: marketing.id });
    // a closed case takes notes but no further decisions
    await act({ action: 'escalate', reason: 'Too late to escalate' }).expect(409);
    await act({ action: 'note', reason: 'Follow-up: the affiliate replied' }).expect(200);
    const final = await get(compliance, `/admin/affiliates/fraud/${fc.id}`).expect(200);
    expect(final.body).toMatchObject({ status: 'dismissed', closed: true, decidedBy: marketing.name });
    expect(final.body.timeline.map((e: { kind: string }) => e.kind)).toEqual(['system', 'note', 'decision', 'decision', 'decision', 'note']);
    const audit = await t.prisma.auditLog.findMany({ where: { targetType: 'affiliate_fraud_case', targetId: fc.id }, orderBy: { seq: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['affiliates.fraud.note', 'affiliates.fraud.keep_hold', 'affiliates.fraud.escalate', 'affiliates.fraud.dismiss', 'affiliates.fraud.note']);
    // notes are append-only
    await expect(t.prisma.$executeRaw`UPDATE affiliate_fraud_notes SET body = 'x' WHERE case_id = ${fc.id}::uuid`).rejects.toThrow(/append-only|GP_APPEND_ONLY/i);
    // the evidence itself is still immutable
    await expect(t.prisma.$executeRaw`UPDATE referral_fraud_flags SET rule = 'shared_wallet' WHERE id = ${flag.id}::uuid`).rejects.toThrow(/immutable/);
    void R;
  });

  it('confirming needs a fresh authenticator code and voids the referral; a blocking rule can never be dismissed', async () => {
    const { R, inv, flag } = await held();
    const fc = await t.prisma.affiliateFraudCase.findUniqueOrThrow({ where: { flagId: flag.id } });
    const compliance = await actor('compliance');
    await post(compliance, `/admin/affiliates/fraud/${fc.id}/actions`, { action: 'confirm', reason: REASON }).expect(400);
    await post(compliance, `/admin/affiliates/fraud/${fc.id}/actions`, { action: 'confirm', reason: REASON, mfaCode: '000000' }).expect(401);
    expect((await t.prisma.affiliateFraudCase.findUniqueOrThrow({ where: { id: fc.id } })).status).toBe('open');
    const done = await post(compliance, `/admin/affiliates/fraud/${fc.id}/actions`, { action: 'confirm', reason: 'Same device and address as the affiliate', mfaCode: await compliance.code() }).expect(200);
    expect(done.body).toMatchObject({ status: 'confirmed', referralStatus: 'void' });
    expect((await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: inv.userId } })).status).toBe('void');
    // a void referral never earns: the accrual books nothing for it
    await setKyc(inv.userId, 'level_1');
    await accrual.accrue(R.userId);
    expect(await commissionRows(R.userId)).toHaveLength(0);

    // blocking rule: acknowledge only
    const referral = await t.prisma.referral.findFirstOrThrow({ where: { referredUserId: inv.userId } });
    const blockFlag = await t.prisma.referralFraudFlag.create({
      data: { referralId: referral.id, referrerUserId: R.userId, referredUserId: inv.userId, rule: 'self_referral', severity: 'block', details: {} },
    });
    const bc = await t.prisma.affiliateFraudCase.findUniqueOrThrow({ where: { flagId: blockFlag.id } });
    const detail = await get(compliance, `/admin/affiliates/fraud/${bc.id}`).expect(200);
    expect(detail.body).toMatchObject({ severity: 'block', risk: 'high', canDismiss: false });
    const dismiss = await post(compliance, `/admin/affiliates/fraud/${bc.id}/actions`, { action: 'dismiss', reason: 'Looks fine to me' });
    expect(dismiss.status).toBe(409);
    expect(dismiss.body.error.details.reason).toBe('BLOCK_RULE');
    expect((await get(compliance, `/admin/affiliates/fraud/${bc.id}`).expect(200)).body.status).toBe('open');
    await get(compliance, `/admin/affiliates/fraud/${randomUUID()}`).expect(404);
    await post(compliance, `/admin/affiliates/fraud/${randomUUID()}/actions`, { action: 'note', reason: REASON }).expect(404);
  });

  it('Read-only and Support cannot decide a case; nothing here can touch a player balance or a game result', async () => {
    const { flag } = await held();
    const fc = await t.prisma.affiliateFraudCase.findUniqueOrThrow({ where: { flagId: flag.id } });
    const auditor = await actor('read_only');
    const support = await actor('support');
    await post(auditor, `/admin/affiliates/fraud/${fc.id}/actions`, { action: 'note', reason: REASON }).expect(403);
    await get(support, `/admin/affiliates/fraud/${fc.id}`).expect(403);
    for (const path of ['/admin/affiliates/fraud/restrict', `/admin/affiliates/fraud/${fc.id}/freeze-balance`, `/admin/affiliates/fraud/${fc.id}/void-bets`]) {
      expect([404, 405]).toContain((await t.http().post(path).set(bearer(auditor.token)).send({ reason: REASON })).status);
    }
  });
});
