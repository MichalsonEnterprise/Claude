/**
 * Referrals / affiliate programme (PUB-11, USR-R1…R5) — DEMO credits only. Proves against the real app + database:
 * a code per player, public check that only returns a masked handle, click de-duplication, ONE-TIME attribution at
 * onboarding (explicit code, unknown code refused, never re-assigned — the database rejects it), rule-based fraud
 * flags (self-referral, shared wallet / network address, sign-up cluster, duplicate device) visible to admin review,
 * commission accrual from REAL fee-ledger rows (settled rounds only, after the invitee's KYC, inside the 12-month
 * window, never for cancelled rounds, nothing during a break, idempotent and race-safe), and payout REQUESTS
 * (published minimum, KYC level 2, 2FA step-up, one open request, idempotency, cancel, no execution path, USDT
 * ledger untouched).
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfig } from '../src/config/app-config';
import { PrivyService } from '../src/modules/auth/privy.service';
import { ReferralClicksService } from '../src/modules/referrals/referral-clicks.service';
import { Hasher } from '../src/modules/referrals/referrals-common';
import { RoundLifecycleService } from '../src/modules/pool/round-lifecycle.service';
import { ReferralAccrualService } from '../src/modules/referrals/referral-accrual.service';
import {
  CONSENTS,
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  demoDeposit,
  enrol2fa,
  newPlayer,
  openRound,
  totp,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

// Sign-up addresses must be distinguishable (the fraud rules compare them): trust the forwarded address.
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

// distinct documentation-range addresses per scenario, so tests never collide on the fraud rules
let ipCounter = 10;
const nextIp = () => `203.0.113.${(ipCounter = (ipCounter % 240) + 1)}`;
const REFERRER_IP = '198.51.100.7';

const get = (p: { token: string }, path: string, ip = REFERRER_IP) =>
  t.http().get(path).set(bearer(p.token)).set('x-forwarded-for', ip);
const post = (p: { token: string }, path: string, body: object = {}, ip = REFERRER_IP) =>
  t.http().post(path).set(bearer(p.token)).set('x-forwarded-for', ip).send(body);

/** A new onboarded player whose sessions come from REFERRER_IP (their own network address). */
async function referrer(
  kyc: 'none' | 'level_1' | 'level_2' = 'level_2',
): Promise<TestPlayer & { code: string }> {
  const { player, res } = await signUp(undefined, { ip: REFERRER_IP });
  expect(res.status).toBe(200);
  const me = await get(player, '/referrals/me').expect(200);
  if (kyc !== 'none')
    await t.prisma.userProfile.update({
      where: { userId: player.userId },
      data: { kycLevel: kyc },
    });
  return { ...player, code: me.body.code.code as string };
}

/** Sign up through Privy (DEV MOCK) and onboard with a referral code, from `ip`. */
async function signUp(
  code: string | undefined,
  options: {
    ip?: string;
    ua?: string;
    channel?: string;
    before?: (userId: string) => Promise<void>;
  } = {},
) {
  const ip = options.ip ?? nextIp();
  const suffix = uid();
  const { token, did } = await t.app.get(PrivyService).issueMockToken({
    did: `did:privy:ref-${suffix}`,
    email: `r${suffix}@example.com`,
  });
  const ua = options.ua ?? `Mozilla/5.0 (test-${suffix})`;
  await t
    .http()
    .post('/auth/session')
    .set(bearer(token))
    .set('x-forwarded-for', ip)
    .set('user-agent', ua)
    .expect(200);
  const user = await t.prisma.user.findUniqueOrThrow({ where: { privyUserId: did } });
  await options.before?.(user.id);
  const handle = `inv_${suffix}`;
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
  const player: TestPlayer = { token, did, handle, userId: user.id };
  return { player, res, ip };
}
async function invited(code: string, options: Parameters<typeof signUp>[1] = {}) {
  const { player, res, ip } = await signUp(code, options);
  expect(res.status).toBe(200);
  return { ...player, ip };
}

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
async function fund(p: TestPlayer, amount = '500.00') {
  await demoDeposit(t, p, amount);
}
async function settle(roundId: string) {
  await lifecycle.close(roundId);
  expect(await lifecycle.startDraw(roundId)).toBe('drawing');
  expect(await lifecycle.pollAndSettle(roundId)).toBe('settled');
}

/** Commission rows as the accrual wrote them for a referrer. */
const commissions = (referrerUserId: string) =>
  t.prisma.referralCommission.findMany({
    where: { referrerUserId },
    orderBy: { createdAt: 'asc' },
  });

/** DEMO accrual rows (is_demo, like the seed's history) so payout tests do not need thousands of real entries. */
async function grantCommission(referrerUserId: string, amount: string) {
  const ref = await t.prisma.referral.findFirstOrThrow({ where: { referrerUserId } });
  await t.prisma.$executeRaw`
    INSERT INTO referral_commissions (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count,
                                      fee_amount, rate_bps, amount, status, round_settled_at, is_demo, created_at)
    VALUES (gen_random_uuid(), ${ref.id}::uuid, ${referrerUserId}::uuid, ${ref.referredUserId}::uuid, gen_random_uuid(),
            ${900_000_000 + Math.floor(Math.random() * 90_000_000)}, 100, ${(Number(amount) * 5).toFixed(2)}::numeric, 2000,
            ${amount}::numeric, 'accrued', now(), true, now())`;
}

// ── codes, public check, clicks ───────────────────────────────────────────────────────────────────────

describe('codes, public check and clicks', () => {
  it('every player gets ONE code on first view: stable, well-formed, unique, with an absolute link', async () => {
    const a = await referrer();
    const b = await referrer();
    const first = await get(a, '/referrals/me').expect(200);
    const again = await get(a, '/referrals/me').expect(200);
    expect(first.body.code.code).toMatch(/^[A-Z0-9]{4,16}$/);
    expect(again.body.code.code).toBe(first.body.code.code);
    expect(first.body.code.code).not.toBe((await get(b, '/referrals/me')).body.code.code);
    expect(first.body.code.link).toBe(
      `${t.app.get(AppConfig).env.APP_URL}/r/${first.body.code.code}`,
    );
    expect(first.body).toMatchObject({ currency: 'DEMO', cashValue: false, isDemo: true });
    expect(await t.prisma.referralCode.count({ where: { userId: a.userId } })).toBe(1);
    // the code is assigned once: there is no route to change or re-issue it
    await t.http().put('/referrals/code').set(bearer(a.token)).send({ code: 'MYCODE' }).expect(404);
    await t.http().post('/referrals/code').set(bearer(a.token)).send({}).expect(404);
  });

  it('concurrent first views create exactly one code', async () => {
    const p = await newPlayer(t);
    const rs = await Promise.all(Array.from({ length: 6 }, () => get(p, '/referrals/me')));
    expect(new Set(rs.map((r) => r.body.code.code)).size).toBe(1);
    expect(await t.prisma.referralCode.count({ where: { userId: p.userId } })).toBe(1);
  });

  it('the public check needs no sign-in and only returns a MASKED inviter handle', async () => {
    const a = await referrer();
    const res = await t.http().get(`/referrals/code/${a.code.toLowerCase()}`).expect(200);
    expect(res.body).toMatchObject({ valid: true, code: a.code });
    expect(res.body.inviterMasked).toMatch(/^@.+•••/);
    expect(JSON.stringify(res.body)).not.toContain(a.handle);
    const none = await t.http().get('/referrals/code/ZZZZ9999').expect(200);
    expect(none.body).toMatchObject({ valid: false, inviterMasked: null });
    await t.http().get('/referrals/code/%21%21').expect(400);
  });

  it('a click counts once per network address per code per UTC day (a different User-Agent is the same visitor), the rest are ignored; stats come from the rows', async () => {
    const a = await referrer();
    const click = (ip: string, ua = 'Mozilla/5.0 test', channel = 'link') =>
      t
        .http()
        .post('/referrals/clicks')
        .set('x-forwarded-for', ip)
        .set('user-agent', ua)
        .send({ code: a.code, channel })
        .expect(200);
    expect((await click('192.0.2.10')).body).toEqual({ counted: true });
    expect((await click('192.0.2.10')).body).toEqual({ counted: false });
    // privacy#2: the User-Agent is chosen by the caller, so it is NOT part of the de-duplication key — same address, same visitor
    expect((await click('192.0.2.10', 'Other UA', 'telegram')).body).toEqual({ counted: false });
    expect((await click('192.0.2.11', 'Mozilla/5.0 test', 'telegram')).body).toEqual({
      counted: true,
    });
    const unknown = await t.http().post('/referrals/clicks').send({ code: 'NOSUCH99' }).expect(200);
    expect(unknown.body).toEqual({ counted: false });
    await t
      .http()
      .post('/referrals/clicks')
      .send({ code: 'NOSUCH99', channel: 'tiktok' })
      .expect(400);

    const me = await get(a, '/referrals/me').expect(200);
    expect(me.body.kpis.clicks).toEqual({ total: 2, last30: 2 });
    const stats = await get(a, '/referrals/stats?range=30d').expect(200);
    expect(stats.body.kpis.clicks.value).toBe('2');
    expect(stats.body.channels).toEqual([
      expect.objectContaining({ channel: 'link', clicks: 1 }),
      expect.objectContaining({ channel: 'telegram', clicks: 1 }),
    ]);
    // clicks are append-only
    await expect(
      t.prisma.$executeRaw`DELETE FROM referral_clicks WHERE code = ${a.code}`,
    ).rejects.toThrow(/append-only/);
  });
});

describe('click hashes cannot be linked across days or codes (privacy#4)', () => {
  it('the click hash is salted with the UTC day AND the code; "once per device per code per day" still holds; nothing raw is stored', async () => {
    const a = await referrer();
    const b = await referrer();
    const clicks = t.app.get(ReferralClicksService);
    const meta = { ip: '192.0.2.77', userAgent: 'Mozilla/5.0 salted', requestId: 'r-1' };
    const day1 = new Date('2026-12-01T10:00:00Z');
    const day2 = new Date('2026-12-02T10:00:00Z');
    // the same device on the same code: counted once a day, again the next day
    expect(await clicks.record(a.code, 'link', meta, day1)).toEqual({ counted: true });
    expect(await clicks.record(a.code, 'link', meta, new Date('2026-12-01T23:59:59Z'))).toEqual({
      counted: false,
    });
    expect(await clicks.record(a.code, 'link', meta, day2)).toEqual({ counted: true });
    // the same device on ANOTHER code the same day: its own row
    expect(await clicks.record(b.code, 'link', meta, day1)).toEqual({ counted: true });
    const rows = await t.prisma.$queryRaw<{ code: string; day_key: string; device_hash: string }[]>`
      SELECT code, day_key, device_hash FROM referral_clicks WHERE code IN (${a.code}, ${b.code}) ORDER BY created_at`;
    expect(rows).toHaveLength(3);
    // three rows of ONE visitor → three UNRELATED hashes (a day or a code change gives a different value)
    expect(new Set(rows.map((r) => r.device_hash)).size).toBe(3);
    for (const r of rows) {
      expect(r.device_hash).toMatch(/^[0-9a-f]{32}$/);
      // not the stable sign-up device hash of the fraud rules either
      const stable = new Hasher(t.app.get(AppConfig).env.JWT_ACCESS_SECRET).device(
        meta.ip,
        meta.userAgent,
      );
      expect(r.device_hash).not.toBe(stable);
      expect(JSON.stringify(r)).not.toContain('192.0.2.77');
      expect(JSON.stringify(r)).not.toContain('salted');
    }
    // the salt is deterministic inside one day and one code (that is what makes the de-duplication work)
    const h = new Hasher(t.app.get(AppConfig).env.JWT_ACCESS_SECRET);
    expect(h.clickVisitor(meta.ip, a.code, '2026-12-01')).toBe(rows[0]!.device_hash);
    expect(h.clickVisitor(meta.ip, a.code, '2026-12-01')).toBe(
      h.clickVisitor(meta.ip, a.code, '2026-12-01'),
    );
    expect(h.clickVisitor(meta.ip, a.code, '2026-12-02')).not.toBe(
      h.clickVisitor(meta.ip, a.code, '2026-12-01'),
    );
    expect(h.clickVisitor(meta.ip, b.code, '2026-12-01')).not.toBe(
      h.clickVisitor(meta.ip, a.code, '2026-12-01'),
    );
    // the User-Agent is not an input of the key at all (privacy#2: a script must not mint a counted row per User-Agent)
    expect(h.clickVisitor.length).toBe(3);
    // sign-up hashes stay minimal and stable for the documented fraud rules (unchanged): one hash of the address, one of the device
    expect(h.ip(meta.ip)).toBe(h.ip(meta.ip));
    expect(h.device(meta.ip, meta.userAgent)).toBe(h.device(meta.ip, meta.userAgent));
  });
});

describe('click inflation and restricted locations (verify3 privacy#2)', () => {
  const clickFrom = (code: string, ip: string, ua: string, extra: Record<string, string> = {}) => {
    let r = t.http().post('/referrals/clicks').set('x-forwarded-for', ip).set('user-agent', ua);
    for (const [k, v] of Object.entries(extra)) r = r.set(k, v);
    return r.send({ code, channel: 'link' });
  };
  const rowsOf = async (code: string) =>
    Number(
      (
        await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM referral_clicks WHERE code = ${code}`
      )[0]!.n,
    );

  it('one address with 30 different User-Agent values makes ONE counted row, not 30; another address counts', async () => {
    const a = await referrer();
    const first = await clickFrom(a.code, '192.0.2.201', 'UA-0').expect(200);
    expect(first.body).toEqual({ counted: true });
    for (let i = 1; i < 30; i++) {
      const res = await clickFrom(a.code, '192.0.2.201', `Mozilla/5.0 (script ${i}; ${uid()})`).expect(200);
      expect(res.body, `user agent ${i}`).toEqual({ counted: false });
    }
    expect(await rowsOf(a.code)).toBe(1);
    expect((await clickFrom(a.code, '192.0.2.202', 'UA-0').expect(200)).body).toEqual({ counted: true });
    expect(await rowsOf(a.code)).toBe(2);
    // a request without any address (or user agent) shares ONE key per code and day
    const none1 = await t.http().post('/referrals/clicks').set('x-forwarded-for', '').send({ code: a.code, channel: 'link' });
    const none2 = await t.http().post('/referrals/clicks').set('x-forwarded-for', '').send({ code: a.code, channel: 'link' });
    expect(none1.status).toBe(200);
    expect(none2.body).toEqual({ counted: false });
  });

  it('nothing is recorded for a request GeoService treats as restricted (the answer is the same { counted: false })', async () => {
    const a = await referrer();
    const header = { [t.app.get(AppConfig).env.GEO_COUNTRY_HEADER]: 'US' }; // US is in RESTRICTED_COUNTRIES
    const blocked = await clickFrom(a.code, '192.0.2.211', 'UA-geo', header).expect(200);
    expect(blocked.body).toEqual({ counted: false });
    expect(await rowsOf(a.code)).toBe(0);
    // the same visitor from a permitted location IS counted — the blocked request did not use up the daily key
    const ok = await clickFrom(a.code, '192.0.2.211', 'UA-geo', {
      [t.app.get(AppConfig).env.GEO_COUNTRY_HEADER]: 'PT',
    }).expect(200);
    expect(ok.body).toEqual({ counted: true });
    expect(await rowsOf(a.code)).toBe(1);
  });
});

// ── attribution ───────────────────────────────────────────────────────────────────────────────────────

describe('attribution happens once, at onboarding, from a code the player kept', () => {
  it('a valid code attributes the new player; the inviter sees a MASKED row, the player sees who invited them', async () => {
    const a = await referrer();
    const inv = await invited(a.code, { channel: 'telegram' });

    const mine = await get(inv, '/referrals/me', inv.ip).expect(200);
    expect(mine.body.attribution).toMatchObject({ code: a.code, channel: 'telegram' });
    expect(mine.body.attribution.inviterMasked).toMatch(/^@.+•••/);
    expect(JSON.stringify(mine.body.attribution)).not.toContain(a.handle);

    const list = await get(a, '/referrals/invited').expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({
      status: 'unverified',
      startsAfterKyc: true,
      earningUntil: null,
      entries: 0,
      commission: '0.00',
    });
    expect(list.body.items[0].handleMasked).toMatch(/^@.+•••/);
    // privacy: neither the real handle nor ids of the invited player are exposed
    const raw = JSON.stringify(list.body);
    expect(raw).not.toContain(inv.handle);
    expect(raw).not.toContain(inv.userId);
    expect(raw).not.toContain(inv.did);
    expect(list.body.counts).toEqual({ all: 1, active: 0, inactive: 0, unverified: 1 });

    const row = await t.prisma.referral.findUniqueOrThrow({
      where: { referredUserId: inv.userId },
    });
    expect(row).toMatchObject({
      referrerUserId: a.userId,
      code: a.code,
      status: 'active',
      channel: 'telegram',
      source: 'link',
    });
    // hashes only — never the raw address
    expect(row.signupIpHash).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(row)).not.toContain(inv.ip);
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'user.referral.attributed', actorId: inv.userId },
    });
    expect(audit).not.toBeNull();
    const stats = await get(a, '/referrals/stats?range=30d').expect(200);
    expect(stats.body.kpis.signUps.value).toBe('1');
    expect(
      stats.body.channels.find((c: { channel: string }) => c.channel === 'telegram').signUps,
    ).toBe(1);
  });

  it('a code typed by hand is attributed too (source = code)', async () => {
    const a = await referrer();
    const inv = await invited(a.code.toLowerCase());
    expect(
      (await t.prisma.referral.findUniqueOrThrow({ where: { referredUserId: inv.userId } })).source,
    ).toBe('code');
  });

  it('an UNKNOWN code refuses the onboarding with a field error; nothing is attributed silently afterwards', async () => {
    const { player, res } = await signUp('NOSUCH99');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'referralCode' },
    });
    expect(await t.prisma.referral.count({ where: { referredUserId: player.userId } })).toBe(0);
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: player.userId } })).onboardedAt,
    ).toBeNull();
    // onboarding again WITHOUT a code succeeds and still attributes nobody
    await t
      .http()
      .post('/auth/onboarding')
      .set(bearer(player.token))
      .send({ handle: player.handle, country: 'PT', consents: CONSENTS })
      .expect(200);
    expect(await t.prisma.referral.count({ where: { referredUserId: player.userId } })).toBe(0);
    const me = await get(player, '/referrals/me').expect(200);
    expect(me.body.attribution).toBeNull();
  });

  it('there is no way to attribute later or to re-assign: onboarding is once, and the database rejects any change', async () => {
    const a = await referrer();
    const b = await referrer();
    const inv = await invited(a.code);
    // a second onboarding with another code is refused
    await post(
      inv,
      '/auth/onboarding',
      { handle: `x_${uid()}`, country: 'PT', consents: CONSENTS, referralCode: b.code },
      inv.ip,
    ).expect(409);
    // no endpoint re-assigns
    for (const path of ['/referrals/attribution', '/referrals/reassign', '/referrals/code']) {
      await post(inv, path, { code: b.code }, inv.ip).expect(404);
    }
    await expect(
      t.prisma
        .$executeRaw`UPDATE referrals SET referrer_user_id = ${b.userId}::uuid WHERE referred_user_id = ${inv.userId}::uuid`,
    ).rejects.toThrow(/re-assigned/);
    await expect(
      t.prisma
        .$executeRaw`UPDATE referrals SET code = ${b.code} WHERE referred_user_id = ${inv.userId}::uuid`,
    ).rejects.toThrow(/re-assigned/);
    await expect(
      t.prisma.$executeRaw`DELETE FROM referrals WHERE referred_user_id = ${inv.userId}::uuid`,
    ).rejects.toThrow(/cannot be deleted/);
    const row = await t.prisma.referral.findUniqueOrThrow({
      where: { referredUserId: inv.userId },
    });
    expect(row.referrerUserId).toBe(a.userId);
  });
});

// ── fraud rules ───────────────────────────────────────────────────────────────────────────────────────

describe('fraud rules are recorded as flags and visible to admin review', () => {
  it('shared wallet voids the referral (never earns); self-referral is refused by construction', async () => {
    const a = await referrer();
    const address = `0x${'ab'.repeat(20)}`;
    await t.prisma.userWallet.create({
      data: { userId: a.userId, network: 'arbitrum', address, source: 'manual' },
    });
    const { player } = await signUp(a.code, {
      before: async (userId) => {
        await t.prisma.userWallet.create({
          data: {
            userId,
            network: 'arbitrum',
            address: address.toUpperCase().replace('0X', '0x'),
            source: 'manual',
          },
        });
      },
    });
    const ref = await t.prisma.referral.findUniqueOrThrow({
      where: { referredUserId: player.userId },
    });
    expect(ref.status).toBe('void');
    const flags = await t.prisma.referralFraudFlag.findMany({
      where: { referredUserId: player.userId },
    });
    expect(flags.map((f) => [f.rule, f.severity, f.status])).toEqual([
      ['shared_wallet', 'block', 'open'],
    ]);
    expect(JSON.stringify(flags)).not.toContain(address);
    // a void referral is not listed for the referrer and earns nothing
    expect((await get(a, '/referrals/invited').expect(200)).body.total).toBe(0);
    expect((await get(a, '/referrals/me').expect(200)).body.kpis.signUps.total).toBe(0);
  });

  it('a sign-up from the code owner’s own network address is held for review (shared_ip)', async () => {
    const a = await referrer();
    const inv = await invited(a.code, { ip: REFERRER_IP });
    const ref = await t.prisma.referral.findUniqueOrThrow({
      where: { referredUserId: inv.userId },
    });
    expect(ref.status).toBe('under_review');
    const list = await get(a, '/referrals/invited').expect(200);
    expect(list.body.items[0].status).toBe('under_review');
    expect(
      (await t.prisma.referralFraudFlag.findMany({ where: { referredUserId: inv.userId } })).map(
        (f) => f.rule,
      ),
    ).toContain('shared_ip');
  });

  it('three sign-ups from one address are a cluster: all of them are held, not just the newest', async () => {
    const a = await referrer();
    const ip = nextIp();
    const one = await invited(a.code, { ip });
    const two = await invited(a.code, { ip });
    expect(
      (await t.prisma.referral.findUniqueOrThrow({ where: { referredUserId: two.userId } })).status,
    ).toBe('active');
    const three = await invited(a.code, { ip });
    for (const p of [one, two, three]) {
      const ref = await t.prisma.referral.findUniqueOrThrow({
        where: { referredUserId: p.userId },
      });
      expect(ref.status).toBe('under_review');
      const rules = (
        await t.prisma.referralFraudFlag.findMany({ where: { referredUserId: p.userId } })
      ).map((f) => f.rule);
      expect(rules).toContain('ip_cluster');
    }
  });

  it('the same device (address + browser) as another invited account is a duplicate device', async () => {
    const a = await referrer();
    const ip = nextIp();
    const ua = 'Mozilla/5.0 (shared browser)';
    const one = await invited(a.code, { ip, ua });
    const two = await invited(a.code, { ip, ua });
    const rules = (
      await t.prisma.referralFraudFlag.findMany({ where: { referredUserId: two.userId } })
    ).map((f) => f.rule);
    expect(rules).toContain('duplicate_device');
    expect(one.userId).not.toBe(two.userId);
  });

  it('admins with affiliates.read see the flags; players and other roles do not', async () => {
    const a = await referrer();
    const inv = await invited(a.code, { ip: REFERRER_IP });
    const finance = await createAdmin(t, 'finance');
    const token = await adminLogin(t, finance);
    const res = await t
      .http()
      .get('/admin/referrals/fraud-flags?pageSize=50')
      .set(bearer(token))
      .expect(200);
    const mine = res.body.items.filter(
      (f: { referred: { id: string } }) => f.referred.id === inv.userId,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      rule: 'shared_ip',
      severity: 'review',
      status: 'open',
      referralStatus: 'under_review',
    });
    expect(mine[0].referrer.id).toBe(a.userId);
    expect(res.body.open).toBeGreaterThan(0);
    await t.http().get('/admin/referrals/fraud-flags').set(bearer(a.token)).expect(401);
    await t.http().get('/admin/referrals/fraud-flags').expect(401);
    // read-only: there is no route to clear / confirm / edit a flag yet
    await t
      .http()
      .post(`/admin/referrals/fraud-flags/${mine[0].id}/clear`)
      .set(bearer(token))
      .send({})
      .expect(404);
    // the evidence cannot be edited or deleted in the database either
    await expect(
      t.prisma
        .$executeRaw`UPDATE referral_fraud_flags SET rule = 'shared_wallet' WHERE id = ${mine[0].id}::uuid`,
    ).rejects.toThrow(/immutable/);
    await expect(
      t.prisma.$executeRaw`DELETE FROM referral_fraud_flags WHERE id = ${mine[0].id}::uuid`,
    ).rejects.toThrow(/cannot be deleted/);
  });
});

// ── accrual from real fee rows ────────────────────────────────────────────────────────────────────────

describe('commission accrues from REAL fee-ledger rows, once, and only where the terms say', () => {
  it('settled rounds only · after KYC · inside 12 months · not for review holds · cancelled earn nothing · break skips', async () => {
    const R = await referrer();
    const A = await invited(R.code); // clean, verifies later
    const B = await invited(R.code, { ip: REFERRER_IP }); // shared address → under review → earns nothing
    const D = await invited(R.code); // outside the 12-month window (backdated below)
    // D's attribution is 13 months old: only possible with a direct insert of the row's dates
    await t.prisma.$executeRaw`ALTER TABLE referrals DISABLE TRIGGER referrals_guard`;
    await t.prisma
      .$executeRaw`UPDATE referrals SET created_at = now() - interval '13 months', qualified_at = now() - interval '12 months 20 days' WHERE referred_user_id = ${D.userId}::uuid`;
    await t.prisma.$executeRaw`ALTER TABLE referrals ENABLE TRIGGER referrals_guard`;
    for (const p of [A, B, D]) await fund(p);
    await setKyc(B.userId, 'level_1');
    await setKyc(D.userId, 'level_1');

    const round = await openRound(t, { minParticipants: 2, minPool: '100.00' });
    // A buys BEFORE completing KYC: those fees earn nothing
    await enter(A, round.id, 2);
    await setKyc(A.userId, 'level_1');
    await accrual.qualify(R.userId); // what any page read of the referrer does
    await sleep(60);
    await enter(A, round.id, 3);
    await enter(B, round.id, 5);
    await enter(D, round.id, 5);

    // while the round is open the commission is only PENDING: 3 entries × 0.05 × 20 % = 0.03 (A only)
    let me = (await get(R, '/referrals/me').expect(200)).body;
    expect(me.earnings).toMatchObject({
      pending: '0.03',
      available: '0.00',
      lifetime: '0.03',
      paidOut: '0.00',
      inReview: '0.00',
    });
    expect(me.earnings.pendingRounds).toEqual([
      { number: round.number, status: 'open', commission: '0.03' },
    ]);
    expect(await commissions(R.userId)).toHaveLength(0);
    // D was verified long ago (backdated) but is outside its 12-month window → verified, not active
    expect(me.kpis).toMatchObject({
      signUps: { total: 3 },
      verified: { total: 2 },
      active: { total: 1 },
    });

    await settle(round.id);
    me = (await get(R, '/referrals/me').expect(200)).body;
    expect(me.earnings).toMatchObject({ pending: '0.00', available: '0.03', lifetime: '0.03' });
    const rows = await commissions(R.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      referredUserId: A.userId,
      roundId: round.id,
      entryCount: 3,
      rateBps: 2000,
      status: 'accrued',
      isDemo: false,
    });
    expect(rows[0]!.feeAmount.toFixed()).toBe('0.15');
    expect(rows[0]!.amount.toFixed()).toBe('0.03');

    // idempotent and race-safe: running it again, in parallel, from page reads changes nothing
    await Promise.all([
      accrual.accrue(R.userId),
      accrual.accrue(),
      get(R, '/referrals/earnings'),
      get(R, '/referrals/invited'),
      accrual.accrue(R.userId),
    ]);
    expect(await commissions(R.userId)).toHaveLength(1);

    // by-round table + invited totals + worked example come from the same rows
    const earnings = (await get(R, '/referrals/earnings').expect(200)).body;
    expect(earnings.rounds.items[0]).toMatchObject({
      roundNumber: round.number,
      state: 'available',
      entries: 3,
      fees: '0.15',
      commission: '0.03',
    });
    const inviteds = (await get(R, '/referrals/invited').expect(200)).body;
    const rowA = inviteds.items.find((r: { commission: string }) => r.commission === '0.03');
    expect(rowA).toMatchObject({
      status: 'active',
      entries: 3,
      fees: '0.15',
      kyc: 'level_1',
      startsAfterKyc: false,
    });
    expect(
      inviteds.items.find((r: { status: string }) => r.status === 'under_review'),
    ).toBeTruthy();
    expect(inviteds.totals).toMatchObject({
      players: 3,
      entries: 3,
      fees: '0.15',
      commission: '0.03',
    });
    expect(earnings.worked).toMatchObject({
      entries: 3,
      feePerEntry: '0.05',
      fees: '0.15',
      ratePercent: '20',
      commission: '0.03',
    });

    // a CANCELLED round (threshold not met) refunds the stakes, KEEPS the platform fee and earns no commission
    const cancelled = await openRound(t);
    await enter(A, cancelled.id, 3);
    const pend = (await get(R, '/referrals/me')).body.earnings.pending;
    expect(pend).toBe('0.03');
    await lifecycle.close(cancelled.id);
    expect(await lifecycle.startDraw(cancelled.id)).toBe('cancelled');
    me = (await get(R, '/referrals/me').expect(200)).body;
    expect(me.earnings).toMatchObject({ pending: '0.00', available: '0.03' });
    const afterCancel = (await get(R, '/referrals/earnings').expect(200)).body;
    expect(
      afterCancel.rounds.items.find(
        (r: { roundNumber: number }) => r.roundNumber === cancelled.number,
      ),
    ).toMatchObject({
      state: 'cancelled',
      commission: '0.00',
      entries: 3,
      fees: '0.15',
      // fx24 (re-verification runner#1): the ledger refunds the STAKES of a cancelled round and KEEPS the 0.05 USDT platform fee per
      // entry; the note says exactly that (it used to say "its 0.15 fees were refunded")
      note: 'No commission — the round was cancelled: stakes were refunded and its platform fees (0.15) were kept',
    });
    const cancelNotes = (await get(R, '/referrals/stats?range=30d').expect(200)).body.notes.filter(
      (n: { kind: string }) => n.kind === 'cancelled',
    );
    expect(cancelNotes.map((n: { text: string }) => n.text)).toContain(
      `Round #${cancelled.number} was cancelled — stakes refunded, platform fee kept, so no commission`,
    );
    for (const n of cancelNotes as { text: string }[]) expect(n.text).not.toMatch(/fees? (was |were )?refunded/i);
    expect(await commissions(R.userId)).toHaveLength(1);

    // the referrer is on a break when the next round settles → nothing accrues for it (a skipped row says why)
    await post(R, '/responsible-gaming/cooling-off', { duration: '24h', confirm: true }).expect(
      200,
    );
    const during = await openRound(t, { minParticipants: 2, minPool: '100.00' });
    const other = await newPlayer(t);
    await fund(other);
    await enter(A, during.id, 5);
    await enter(other, during.id, 5);
    await settle(during.id);
    await accrual.accrue(R.userId);
    const all = await commissions(R.userId);
    expect(all).toHaveLength(2);
    expect(all.find((c) => c.roundId === during.id)).toMatchObject({
      status: 'skipped',
      skipReason: 'referrer_on_break',
    });
    expect(all.find((c) => c.roundId === during.id)!.amount.toFixed()).toBe('0');
    me = (await get(R, '/referrals/me').expect(200)).body;
    expect(me.earnings.available).toBe('0.03');
    expect(me.eligibility).toMatchObject({ canRequest: false, blocked: { reason: 'cooling_off' } });
    const e2 = (await get(R, '/referrals/earnings').expect(200)).body;
    expect(
      e2.rounds.items.find((r: { roundNumber: number }) => r.roundNumber === during.number).state,
    ).toBe('skipped');

    // accruals are append-only; the fee ledger is only READ (its rows are unchanged)
    await expect(
      t.prisma
        .$executeRaw`UPDATE referral_commissions SET amount = 99 WHERE referrer_user_id = ${R.userId}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      t.prisma
        .$executeRaw`DELETE FROM referral_commissions WHERE referrer_user_id = ${R.userId}::uuid`,
    ).rejects.toThrow(/append-only/);
    const fee = await t.prisma.feeLedger.aggregate({
      where: { userId: A.userId },
      _sum: { amount: true },
    });
    expect(fee._sum.amount!.toFixed()).toBe('0.65'); // (2 + 3 + 3 + 5) entries × 0.05, untouched by the accrual
  });
});

// ── payout requests ───────────────────────────────────────────────────────────────────────────────────

describe('payout REQUESTS: published rules, 2FA, idempotency, one open request, cancel — and no execution', () => {
  async function setup(kyc: 'level_1' | 'level_2' = 'level_2') {
    const R = await referrer(kyc);
    const inv = await invited(R.code);
    const secret = await enrol2fa(t, R);
    /** A fresh authenticator code (the test resets the replay guard instead of waiting 30 s). */
    const code = async () => {
      await t.prisma.totpSecret.updateMany({
        where: { userId: R.userId },
        data: { lastUsedStep: null },
      });
      return totp(secret);
    };
    const body = (amount: string, extra: object = {}) => ({
      amount,
      confirmTerms: true,
      idempotencyKey: `po-${uid()}`,
      ...extra,
    });
    return { R, inv, code, body };
  }

  it('refuses below the minimum, above the available commission, without KYC level 2 and without 2FA', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '12.00');
    expect(
      (await get(R, '/referrals/payouts')).body.requirements.find(
        (r: { key: string }) => r.key === 'minimum',
      ),
    ).toMatchObject({ met: false, detail: 'You have 12.00 (8.00 to go)' });
    const low = await post(
      R,
      '/referrals/payouts',
      body('12.00', { totpCode: await code() }),
    ).expect(400);
    expect(low.body.error.details).toMatchObject({ reason: 'BELOW_MINIMUM', minimum: '20.00' });
    await grantCommission(R.userId, '36.60');
    const high = await post(
      R,
      '/referrals/payouts',
      body('48.61', { totpCode: await code() }),
    ).expect(400);
    expect(high.body.error.details).toMatchObject({
      reason: 'ABOVE_AVAILABLE',
      available: '48.60',
    });
    await post(R, '/referrals/payouts', body('48.605', { totpCode: await code() })).expect(400); // 3 decimals: schema
    // unticked confirmation is refused (never pre-ticked)
    await post(R, '/referrals/payouts', {
      amount: '30.00',
      idempotencyKey: `po-${uid()}`,
      totpCode: await code(),
    }).expect(400);
    await post(R, '/referrals/payouts', {
      ...body('30.00'),
      confirmTerms: false,
      totpCode: await code(),
    }).expect(400);
    // wrong terms version
    const stale = await post(
      R,
      '/referrals/payouts',
      body('30.00', { termsVersion: '1999-01-01.1', totpCode: await code() }),
    ).expect(409);
    expect(stale.body.error.details.reason).toBe('TERMS_CHANGED');
    // no 2FA proof at all
    const noProof = await post(R, '/referrals/payouts', body('30.00')).expect(401);
    expect(noProof.body.error.code).toBe('STEP_UP_REQUIRED');
    await post(R, '/referrals/payouts', body('30.00', { totpCode: '000000' })).expect(401);
    expect(await t.prisma.referralPayoutRequest.count({ where: { userId: R.userId } })).toBe(0);

    // KYC level 1 is not enough
    await setKyc(R.userId, 'level_1');
    const kyc = await post(
      R,
      '/referrals/payouts',
      body('30.00', { totpCode: await code() }),
    ).expect(403);
    expect(kyc.body.error).toMatchObject({
      code: 'KYC_REQUIRED',
      details: { required: 'level_2', kycLevel: 'level_1' },
    });
    const view = (await get(R, '/referrals/payouts')).body;
    expect(view.requirements.find((r: { key: string }) => r.key === 'kyc')).toMatchObject({
      met: false,
    });
    expect(view.openRequest).toBeNull();
  });

  it('refuses an unexpected key — a currency or a destination never rides along silently (runner#11)', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '40.00');
    for (const extra of [{ currency: 'USDT' }, { currency: 'DEMO' }, { address: '0xabc' }]) {
      const res = await post(
        R,
        '/referrals/payouts',
        body('25.00', { totpCode: await code(), ...extra }),
      ).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await t.prisma.referralPayoutRequest.count({ where: { userId: R.userId } })).toBe(0);
    // the same request without the unknown key is accepted — then cancelling with one is refused too
    const ok = await post(
      R,
      '/referrals/payouts',
      body('25.00', { totpCode: await code() }),
    ).expect(200);
    const id = ok.body.payout.id as string;
    expect(id).toBeTruthy();
    await post(R, `/referrals/payouts/${id}/cancel`, {
      idempotencyKey: `po-${uid()}`,
      currency: 'USDT',
    }).expect(400);
    await post(R, `/referrals/payouts/${id}/cancel`, { idempotencyKey: `po-${uid()}` }).expect(200);
  });

  it('a player without 2FA is told to set it up first', async () => {
    const R = await referrer();
    await invited(R.code);
    await grantCommission(R.userId, '30.00');
    const res = await post(R, '/referrals/payouts', {
      amount: '25.00',
      confirmTerms: true,
      idempotencyKey: `po-${uid()}`,
    }).expect(401);
    expect(res.body.error).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      details: { reason: 'enroll_2fa', purpose: 'referral_payout' },
    });
    const view = (await get(R, '/referrals/payouts')).body;
    expect(view.requirements.find((r: { key: string }) => r.key === 'two_factor')).toMatchObject({
      met: false,
      detail: 'Set up two-step sign-in first',
    });
  });

  it('files an idempotent REQUEST, reserves the amount, allows one open request, and can be cancelled', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '48.60');
    const before = {
      postings: await t.prisma.ledgerPosting.count(),
      fees: await t.prisma.feeLedger.count(),
      wallet: (await get(R, '/wallet/balances').expect(200)).body,
    };

    const key = `po-${uid()}`;
    const first = await post(R, '/referrals/payouts', {
      ...body('25.00'),
      idempotencyKey: key,
      totpCode: await code(),
    }).expect(200);
    expect(first.body).toMatchObject({
      replayed: false,
      payout: { status: 'requested', amount: '25.00', isDemo: false },
      summary: { available: '23.60', inReview: '25.00', paidOut: '0.00', lifetime: '48.60' },
    });
    expect(first.body.payout.reference).toMatch(/^PO-\d{4,}$/);
    // the same key replays the stored answer (a retry after a lost response books nothing twice)
    const replay = await post(R, '/referrals/payouts', {
      ...body('25.00'),
      idempotencyKey: key,
    }).expect(200);
    expect(replay.body).toMatchObject({ replayed: true, payout: { id: first.body.payout.id } });
    expect(await t.prisma.referralPayoutRequest.count({ where: { userId: R.userId } })).toBe(1);
    // …but not with a different amount
    await post(R, '/referrals/payouts', { ...body('26.00'), idempotencyKey: key }).expect(409);
    // one open request at a time (the DB has a partial unique index too)
    const second = await post(
      R,
      '/referrals/payouts',
      body('20.00', { totpCode: await code() }),
    ).expect(409);
    expect(second.body.error.details.reason).toBe('OPEN_REQUEST');
    await expect(
      t.prisma
        .$executeRaw`INSERT INTO referral_payout_requests (id, reference, user_id, amount, status, kyc_level_at_request, two_factor_method, terms_version, idempotency_key, updated_at)
        VALUES (gen_random_uuid(), 'PO-X-' || ${uid()}, ${R.userId}::uuid, 20, 'requested', 'level_2', 'totp', 'v', ${uid()}, now())`,
    ).rejects.toThrow();

    const view = (await get(R, '/referrals/payouts').expect(200)).body;
    expect(view).toMatchObject({
      executionDisabled: true,
      maxRequest: '23.60',
      openRequest: { id: first.body.payout.id, status: 'requested' },
      summary: { available: '23.60', inReview: '25.00' },
    });
    expect(view.notice).toMatch(/Payout execution is disabled in this DEMO build/);
    // the notice describes the review that exists (verify wave 3, claim d) and nothing that does not
    expect(view.notice).toMatch(/reviewed by two admins in the DEMO admin console, who can approve or reject it with a written reason/);
    expect(view.notice).toMatch(/An approval only marks the request approved/);
    expect(view.notice).toMatch(/cancel a request only while it is still Requested/);
    expect(view.notice).not.toMatch(/no review queue|only recorded|Cancel the request any time/i);
    expect(view.requirements.find((r: { key: string }) => r.key === 'open_request')).toMatchObject({
      met: false,
    });
    expect(view.items[0].reference).toBe(first.body.payout.reference);
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'user.referrals.payout_requested', targetId: first.body.payout.id },
    });
    expect(audit?.metadata).toMatchObject({
      amount: '25.00',
      currency: 'DEMO',
      executionDisabled: true,
    });

    // cancel: the amount is available again; cancelling twice is harmless; someone else's request is invisible
    const stranger = await newPlayer(t);
    await post(stranger, `/referrals/payouts/${first.body.payout.id}/cancel`, {
      idempotencyKey: `c-${uid()}`,
    }).expect(404);
    const cancelled = await post(R, `/referrals/payouts/${first.body.payout.id}/cancel`, {
      idempotencyKey: `c-${uid()}`,
    }).expect(200);
    expect(cancelled.body).toMatchObject({
      payout: { status: 'cancelled' },
      summary: { available: '48.60', inReview: '0.00' },
    });
    await post(R, `/referrals/payouts/${first.body.payout.id}/cancel`, {
      idempotencyKey: `c-${uid()}`,
    }).expect(200);
    const again = await post(
      R,
      '/referrals/payouts',
      body('48.60', { totpCode: await code() }),
    ).expect(200);
    expect(again.body.summary).toMatchObject({ available: '0.00', inReview: '48.60' });

    // nothing touched the USDT ledger, the fee ledger or the wallet balances
    expect(await t.prisma.ledgerPosting.count()).toBe(before.postings);
    expect(await t.prisma.feeLedger.count()).toBe(before.fees);
    expect((await get(R, '/wallet/balances').expect(200)).body).toEqual(before.wallet);
  });

  it('two parallel requests with different keys book exactly one', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '90.00');
    // two single-use confirmations (step-up tokens), so the race is on the business rule, not on the 2FA replay guard
    const token = async () =>
      (
        await post(R, '/auth/2fa/challenge', {
          purpose: 'referral_payout',
          code: await code(),
        }).expect(200)
      ).body.stepUpToken as string;
    const [t1, t2] = [await token(), await token()];
    const send = (stepUp: string) =>
      t
        .http()
        .post('/referrals/payouts')
        .set(bearer(R.token))
        .set('x-forwarded-for', REFERRER_IP)
        .set('x-step-up-token', stepUp)
        .send(body('40.00'));
    const rs = await Promise.all([send(t1), send(t2)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await t.prisma.referralPayoutRequest.count({
        where: { userId: R.userId, status: 'requested' },
      }),
    ).toBe(1);
    // a used confirmation cannot be reused
    const reused = await send(t1);
    expect([401, 409]).toContain(reused.status);
  });

  it('there is NO route that approves, executes or edits a payout, and the database only moves a request forward', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '60.00');
    const made = await post(
      R,
      '/referrals/payouts',
      body('30.00', { totpCode: await code() }),
    ).expect(200);
    const id = made.body.payout.id as string;
    for (const [method, path] of [
      ['post', `/referrals/payouts/${id}/approve`],
      ['post', `/referrals/payouts/${id}/execute`],
      ['post', `/referrals/payouts/${id}/pay`],
      ['patch', `/referrals/payouts/${id}`],
      ['put', `/referrals/payouts/${id}`],
      ['delete', `/referrals/payouts/${id}`],
      ['post', `/admin/referrals/payouts/${id}/approve`],
      ['post', '/referrals/commissions'],
      ['post', '/referrals/balance/adjust'],
    ] as const) {
      const res = await t.http()[method](path).set(bearer(R.token)).send({});
      expect([401, 404], `${method.toUpperCase()} ${path} → ${res.status}`).toContain(res.status);
    }
    await expect(
      t.prisma
        .$executeRaw`UPDATE referral_payout_requests SET status = 'paid' WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/not allowed/);
    await expect(
      t.prisma
        .$executeRaw`UPDATE referral_payout_requests SET amount = 1000 WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/cannot be edited/);
    await expect(
      t.prisma.$executeRaw`DELETE FROM referral_payout_requests WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/cannot be deleted/);
    // a request an admin approved or rejected can no longer be cancelled by the player (only a Requested one can: the cancel of a
    // Requested request is covered by 'files an idempotent REQUEST … and can be cancelled')
    await t.prisma.referralPayoutRequest.update({ where: { id }, data: { status: 'approved', decidedAt: new Date() } });
    const refused = await post(R, `/referrals/payouts/${id}/cancel`, { idempotencyKey: `c-${uid()}` });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'NOT_CANCELLABLE', status: 'approved' });
    await t.prisma.referralPayoutRequest.update({ where: { id }, data: { status: 'rejected', reason: 'Other' } });
    const refusedAgain = await post(R, `/referrals/payouts/${id}/cancel`, { idempotencyKey: `c-${uid()}` });
    expect(refusedAgain.status).toBe(409);
    expect(refusedAgain.body.error.details).toMatchObject({ reason: 'NOT_CANCELLABLE', status: 'rejected' });
    // a rejected request is final: the database allows no way back
    await expect(
      t.prisma
        .$executeRaw`UPDATE referral_payout_requests SET status = 'requested' WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/not allowed/);
    // the platform cannot run in real-money mode: the flag is false and the page says so
    expect(t.app.get(AppConfig).env.REAL_MONEY_ENABLED).toBe(false);
    expect((await get(R, '/referrals/payouts')).body).toMatchObject({
      executionDisabled: true,
      cashValue: false,
      currency: 'DEMO',
    });
  });

  it('a break / self-exclusion, a restricted region and a suspension pause payout requests server-side', async () => {
    const { R, code, body } = await setup();
    await grantCommission(R.userId, '60.00');

    await t.prisma.userProfile.update({ where: { userId: R.userId }, data: { country: 'US' } });
    const region = await post(R, '/referrals/payouts', body('30.00', { totpCode: await code() }));
    expect(region.status).toBe(451);
    expect((await get(R, '/referrals/payouts')).body.eligibility.blocked.reason).toBe('region');
    await t.prisma.userProfile.update({ where: { userId: R.userId }, data: { country: 'PT' } });

    await post(R, '/responsible-gaming/cooling-off', { duration: '24h', confirm: true }).expect(
      200,
    );
    const brk = await post(R, '/referrals/payouts', body('30.00', { totpCode: await code() }));
    expect(brk.status).toBe(403);
    expect(brk.body.error.code).toBe('SELF_EXCLUDED');
    const view = (await get(R, '/referrals/payouts')).body;
    expect(view.eligibility).toMatchObject({
      canRequest: false,
      blocked: { reason: 'cooling_off' },
    });
    expect(view.requirements.find((r: { key: string }) => r.key === 'account')).toMatchObject({
      met: false,
    });
    // reading stays open; an existing request could still be cancelled (no obstruction)
    expect(await t.prisma.referralPayoutRequest.count({ where: { userId: R.userId } })).toBe(0);

    // an admin hold on funds pauses requests too
    const S = await setup();
    await grantCommission(S.R.userId, '60.00');
    const compliance = await createAdmin(t, 'compliance');
    await t.prisma.userRestriction.create({
      data: {
        userId: S.R.userId,
        type: 'withdrawals_frozen',
        reason: 'AML review (test)',
        appliedByAdminId: compliance.id,
      },
    });
    const hold = await post(
      S.R,
      '/referrals/payouts',
      S.body('30.00', { totpCode: await S.code() }),
    );
    expect(hold.status).toBe(403);
    expect((await get(S.R, '/referrals/payouts')).body.eligibility.blocked.reason).toBe(
      'funds_hold',
    );
  });
});

// ── read views for guests / not onboarded ─────────────────────────────────────────────────────────────

describe('access', () => {
  it('member views need a signed-in, onboarded player; the public ones need nothing', async () => {
    for (const path of [
      '/referrals/me',
      '/referrals/stats',
      '/referrals/invited',
      '/referrals/earnings',
      '/referrals/payouts',
    ]) {
      await t.http().get(path).expect(401);
    }
    const fresh = await newPlayer(t, { onboard: false });
    const res = await t.http().get('/referrals/me').set(bearer(fresh.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ONBOARDING_REQUIRED');
    // another player's data is never reachable: ids are not parameters of any read route
    const a = await referrer();
    const b = await referrer();
    await invited(a.code);
    expect((await get(b, '/referrals/invited')).body.total).toBe(0);
  });

  it('input is validated', async () => {
    const a = await referrer();
    await get(a, '/referrals/stats?range=1y').expect(400);
    await get(a, '/referrals/invited?filter=rich').expect(400);
    await get(a, '/referrals/invited?pageSize=500').expect(400);
    await get(a, '/referrals/earnings?page=0').expect(400);
    await post(a, `/referrals/payouts/${randomUUID()}/cancel`, {
      idempotencyKey: `c-${uid()}`,
    }).expect(404);
    await post(a, '/referrals/payouts/not-a-uuid/cancel', {}).expect(400);
  });

  it('search matches the masked handle only', async () => {
    const a = await referrer();
    const one = await invited(a.code);
    const visible = one.handle.slice(0, 2);
    expect((await get(a, `/referrals/invited?q=${visible}`)).body.total).toBe(1);
    expect((await get(a, `/referrals/invited?q=${one.handle}`)).body.total).toBe(0);
    expect((await get(a, `/referrals/invited?q=${one.handle.slice(3, 7)}`)).body.total).toBe(0);
  });
});
