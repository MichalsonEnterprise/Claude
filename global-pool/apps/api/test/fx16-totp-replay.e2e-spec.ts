/**
 * fx16 — verify wave 3 pass 4: authenticator replay (security#5 / power#0).
 *
 *  · power#0 / security#5a: a REPLAY of an already accepted code is refused (`invalid_code`) and costs nothing, however many arrive at
 *    once — no 423, the counter exactly where it was; wrong codes still count and still lock at the 5th;
 *  · security#5b: the admin SIGN-IN route has its own counter; a replay (right password, valid code of an accepted step) gets its attempt
 *    back, so a double or triple click never walks the admin toward the 15-minute lock; wrong passwords and wrong codes still count.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppError } from '../src/common/errors';
import { AppConfig } from '../src/config/app-config';
import { TotpService } from '../src/modules/security/totp.service';
import { adminLogin, bearer, createAdmin, createTestApp, totp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

const envelope = (e: unknown) => (e as AppError).getResponse() as { error: { code: string; details?: Record<string, unknown> } };
const max = () => t.app.get(AppConfig).env.STEP_UP_MAX_ATTEMPTS;
const factor = (adminId: string) => t.prisma.totpSecret.findUniqueOrThrow({ where: { adminUserId: adminId } });
const owner = (adminUserId: string) => ({ adminUserId });

describe('power#0 / security#5a: a burst of replays never trips the step-up lock and never changes the counter', () => {
  it.each([2, 5, 6, 8, 12, 20])('%i parallel replays of an accepted code: all refused as invalid_code, no STEP_UP_LOCKED, counter untouched', async (n) => {
    const admin = await createAdmin(t, 'super_admin', `Replay burst ${n}`);
    const service = t.app.get(TotpService);
    const code = await totp(admin.secret, 1);
    await service.verifyActive(owner(admin.id), code, { allowBackup: false }); // accepted
    const settled = await Promise.allSettled(Array.from({ length: n }, () => service.verifyActive(owner(admin.id), code, { allowBackup: false })));
    expect(settled.every((s) => s.status === 'rejected')).toBe(true);
    const errors = settled.map((s) => envelope((s as PromiseRejectedResult).reason).error);
    expect(errors.map((e) => e.code)).toEqual(Array(n).fill('STEP_UP_REQUIRED'));
    expect(errors.every((e) => e.details?.reason === 'invalid_code' && e.details?.attemptsRemaining === max())).toBe(true);
    const row = await factor(admin.id);
    expect(row.failedAttempts).toBe(0);
    expect(row.lockedUntil).toBeNull();
  });

  it('the counter is restored EXACTLY: three wrong codes, then 8 parallel replays — still three, no lock', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Replay exact');
    const service = t.app.get(TotpService);
    const code = await totp(admin.secret, 1);
    await service.verifyActive(owner(admin.id), code, { allowBackup: false });
    for (let i = 0; i < 3; i++) await service.verifyActive(owner(admin.id), '000001', { allowBackup: false }).catch(() => undefined);
    expect((await factor(admin.id)).failedAttempts).toBe(3);
    // the accepted code replayed 8 times at once, mixed with a wrong guess: only the wrong guess is counted
    const mixed = await Promise.allSettled([
      ...Array.from({ length: 8 }, () => service.verifyActive(owner(admin.id), code, { allowBackup: false })),
      service.verifyActive(owner(admin.id), '000002', { allowBackup: false }),
    ]);
    expect(mixed.every((s) => s.status === 'rejected')).toBe(true);
    expect(mixed.map((s) => envelope((s as PromiseRejectedResult).reason).error.code)).not.toContain('STEP_UP_LOCKED');
    const row = await factor(admin.id);
    expect(row.failedAttempts).toBe(4); // 3 + the one wrong guess, never the replays
    expect(row.lockedUntil).toBeNull();
  });

  it('over HTTP: 8 parallel replays of an accepted code on a sensitive route answer 401 (never 423) and leave failed_attempts at 0', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Replay http');
    const token = await adminLogin(t, admin, 0);
    const put = (code: string, expectedVersion: number | null = null) =>
      t.http().put('/admin/system/config/web-component').set(bearer(token)).send({ status: 'operational', note: null, expectedVersion, reason: 'fx16 replay probe', mfaCode: code });
    const code = await totp(admin.secret, 1);
    const first = await put(code);
    expect([200, 201, 409]).toContain(first.status); // the route accepted the code (a stale version answers 409 AFTER the code was spent)
    const replays = await Promise.all(Array.from({ length: 8 }, () => put(code)));
    expect(replays.map((r) => r.status)).toEqual(Array(8).fill(401));
    expect(replays.every((r) => r.body.error.details?.reason === 'invalid_code')).toBe(true);
    const row = await factor(admin.id);
    expect(row.failedAttempts).toBe(0);
    expect(row.lockedUntil).toBeNull();
  });

  it('wrong codes still count and still lock: the max-th wrong code locks, a correct code during the lock is not even checked', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Wrong codes');
    const service = t.app.get(TotpService);
    const wrong = async () => envelope(await service.verifyActive(owner(admin.id), '000003', { allowBackup: false }).catch((e: unknown) => e));
    expect((await wrong()).error.details).toMatchObject({ attemptsRemaining: max() - 1 });
    for (let i = 2; i < max(); i++) expect((await wrong()).error.code).toBe('STEP_UP_REQUIRED');
    expect((await wrong()).error.code).toBe('STEP_UP_LOCKED');
    const locked = await factor(admin.id);
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    const ok = envelope(await service.verifyActive(owner(admin.id), await totp(admin.secret, 1), { allowBackup: false }).catch((e: unknown) => e));
    expect(ok.error.code).toBe('STEP_UP_LOCKED');
    expect((await factor(admin.id)).lockedUntil?.getTime()).toBe(locked.lockedUntil!.getTime());
  });

  it('parallel wrong codes: exactly the budget is checked, the rest are refused unchecked (4 × 401 then 423s)', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Wrong parallel');
    const service = t.app.get(TotpService);
    const settled = await Promise.allSettled(Array.from({ length: 9 }, () => service.verifyActive(owner(admin.id), '000004', { allowBackup: false })));
    const codes = settled.map((s) => envelope((s as PromiseRejectedResult).reason).error.code);
    expect(codes.filter((c) => c === 'STEP_UP_REQUIRED')).toHaveLength(max() - 1);
    expect(codes.filter((c) => c === 'STEP_UP_LOCKED')).toHaveLength(9 - (max() - 1));
    expect((await factor(admin.id)).lockedUntil).not.toBeNull();
  });

  it('the attempt that trips the lock is still checked: four wrong codes, then a correct one succeeds and resets the counter', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Last slot');
    const service = t.app.get(TotpService);
    for (let i = 0; i < max() - 1; i++) await service.verifyActive(owner(admin.id), '000005', { allowBackup: false }).catch(() => undefined);
    expect((await factor(admin.id)).failedAttempts).toBe(max() - 1);
    const out = await service.verifyActive(owner(admin.id), await totp(admin.secret, 1), { allowBackup: false });
    expect(out.ok).toBe(true);
    const row = await factor(admin.id);
    expect(row.failedAttempts).toBe(0);
    expect(row.lockedUntil).toBeNull();
  });
});

describe('security#5b: the admin sign-in gives a replayed code its attempt back', () => {
  const login = (a: { email: string; password: string }, code: string, password = a.password) =>
    t.http().post('/admin/auth/login').send({ email: a.email, password, totpCode: code });
  const attempts = async (adminId: string) => (await t.prisma.adminUser.findUniqueOrThrow({ where: { id: adminId } })).failedLoginAttempts;

  it('5 + 3 SEQUENTIAL replays of the accepted code: 401 every time, never 403, the counter stays 0 — and a fresh code still signs in', async () => {
    const admin = await createAdmin(t, 'support', 'Replay signin');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    for (let i = 0; i < 8; i++) {
      const r = await login(admin, code);
      expect(r.status, `replay ${i}`).toBe(401);
      expect(r.body.error.details?.locked).toBeUndefined();
    }
    expect(await attempts(admin.id)).toBe(0);
    await login(admin, await totp(admin.secret, 1)).expect(200);
    const row = await t.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } });
    expect(row.lockedUntil).toBeNull();
  });

  it('a double click: two parallel sign-ins with the same fresh code give one 200 and one 401, and the counter ends at 0', async () => {
    for (let round = 0; round < 4; round++) {
      const admin = await createAdmin(t, 'support', `Double click ${round}`);
      const code = await totp(admin.secret, 0);
      const [a, b] = await Promise.all([login(admin, code), login(admin, code)]);
      expect([a.status, b.status].sort()).toEqual([200, 401]);
      expect(await attempts(admin.id)).toBe(0);
      // …and one more click a moment later is a replay too
      expect((await login(admin, code)).status).toBe(401);
      expect(await attempts(admin.id)).toBe(0);
    }
  });

  it('a burst of replays up to the lock budget: 4 and 5 simultaneous replays of an accepted code leave the counter at 0 and the admin unlocked', async () => {
    for (const n of [3, 4, 5]) {
      const admin = await createAdmin(t, 'support', `Burst ${n}`);
      const code = await totp(admin.secret, 0);
      await login(admin, code).expect(200);
      const burst = await Promise.all(Array.from({ length: n }, () => login(admin, code)));
      expect(burst.map((r) => r.status), `n=${n}`).toEqual(Array(n).fill(401));
      expect(burst.some((r) => r.body.error.details?.locked === true), `n=${n}`).toBe(false);
      const row = await t.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } });
      expect(row.failedLoginAttempts, `n=${n}`).toBe(0);
      expect(row.lockedUntil, `n=${n}`).toBeNull();
    }
  });

  it('the replay is audited as a failed sign-in with its own reason', async () => {
    const admin = await createAdmin(t, 'support', 'Replay audit');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    await login(admin, code).expect(401);
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { actorId: admin.id, action: 'admin.login.failed' }, orderBy: { seq: 'desc' } });
    expect(row.reason).toBe('replayed_totp');
  });

  it('a WRONG code with the right password still counts and still locks at the 5th: 4 × 401, then 401 locked, then 403', async () => {
    const admin = await createAdmin(t, 'support', 'Wrong code signin');
    const seen: { status: number; locked: boolean }[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await login(admin, '000006');
      seen.push({ status: r.status, locked: r.body.error.details?.locked === true });
      if (i < 4) expect(await attempts(admin.id)).toBe(i + 1);
    }
    expect(seen).toEqual([
      { status: 401, locked: false },
      { status: 401, locked: false },
      { status: 401, locked: false },
      { status: 401, locked: false },
      { status: 401, locked: true },
      { status: 403, locked: false },
    ]);
  });

  it('a WRONG PASSWORD is never refunded, even next to a replay-valid code: five of them lock the account', async () => {
    const admin = await createAdmin(t, 'support', 'Wrong password signin');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200); // the code is now an accepted step
    for (let i = 0; i < 5; i++) await login(admin, code, 'Wrong-Password-1').expect(401);
    expect(await login(admin, await totp(admin.secret, 1)).then((r) => r.status)).toBe(403);
  });

  it('an expired lock starts a new cycle from 0 (the counter is kept at its value while the lock is on)', async () => {
    const admin = await createAdmin(t, 'support', 'Lock expiry');
    for (let i = 0; i < 5; i++) await login(admin, '000007');
    const locked = await t.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } });
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(locked.failedLoginAttempts).toBe(5);
    await t.prisma.adminUser.update({ where: { id: admin.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    const r = await login(admin, '000007');
    expect(r.status).toBe(401);
    expect(r.body.error.details?.locked).toBeUndefined();
    expect(await attempts(admin.id)).toBe(1);
  });
});
