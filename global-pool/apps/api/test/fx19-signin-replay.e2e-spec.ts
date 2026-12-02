/**
 * fx19 — verify wave 4 runner#3 / power#7: the admin sign-in detects a REPLAY of an accepted code BEFORE it reserves an attempt.
 *
 * Before: the reservation came first and the refund after, so 12 parallel replays tripped the lock on the 5th reservation, the 6th and
 * later answered 403 "temporarily locked" and an `admin.login.locked` row was written for requests that were never a guess.
 * Now: right password + a valid code of an already accepted step never touches the counter — however many arrive at once.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAdmin, createTestApp, totp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

const login = (a: { email: string; password: string }, code: string, password = a.password) =>
  t.http().post('/admin/auth/login').send({ email: a.email, password, totpCode: code });
const row = (id: string) => t.prisma.adminUser.findUniqueOrThrow({ where: { id } });
const auditCount = (adminId: string, action: string) => t.prisma.auditLog.count({ where: { actorId: adminId, action } });

describe('runner#3: replay burst on the admin sign-in', () => {
  it.each([12, 20])('%i parallel replays of an accepted code: all 401, none locked, no admin.login.locked row, counter unchanged', async (n) => {
    const admin = await createAdmin(t, 'support', `Replay burst ${n}`);
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200); // the code is now an accepted step
    const burst = await Promise.all(Array.from({ length: n }, () => login(admin, code)));
    expect(burst.map((r) => r.status)).toEqual(Array(n).fill(401));
    expect(burst.some((r) => r.body.error.details?.locked === true)).toBe(false);
    const after = await row(admin.id);
    expect(after.failedLoginAttempts).toBe(0);
    expect(after.lockedUntil).toBeNull();
    expect(await auditCount(admin.id, 'admin.login.locked')).toBe(0);
    expect(await auditCount(admin.id, 'admin.login.failed')).toBe(n);
    const reasons = await t.prisma.auditLog.findMany({ where: { actorId: admin.id, action: 'admin.login.failed' }, select: { reason: true } });
    expect(new Set(reasons.map((r) => r.reason))).toEqual(new Set(['replayed_totp']));
  });

  it('the counter is not even read as a guess: three wrong codes (3), then 12 parallel replays — still exactly 3, no lock', async () => {
    const admin = await createAdmin(t, 'support', 'Replay exact');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    for (let i = 0; i < 3; i++) await login(admin, '000007').expect(401);
    expect((await row(admin.id)).failedLoginAttempts).toBe(3);
    const burst = await Promise.all(Array.from({ length: 12 }, () => login(admin, code)));
    expect(burst.map((r) => r.status)).toEqual(Array(12).fill(401));
    expect((await row(admin.id)).failedLoginAttempts).toBe(3);
    expect((await row(admin.id)).lockedUntil).toBeNull();
    expect(await auditCount(admin.id, 'admin.login.locked')).toBe(0);
  });

  it('a mixed burst (power#7): 10 replays and 2 wrong codes at once count exactly the 2 wrong codes, never a replay', async () => {
    const admin = await createAdmin(t, 'support', 'Replay mixed');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    const burst = await Promise.all([
      ...Array.from({ length: 10 }, () => login(admin, code)),
      login(admin, '000008'),
      login(admin, '000009'),
    ]);
    expect(burst.map((r) => r.status)).toEqual(Array(12).fill(401));
    expect((await row(admin.id)).failedLoginAttempts).toBe(2);
    expect((await row(admin.id)).lockedUntil).toBeNull();
  });

  it('wrong codes still count and still lock at the 5th (4 x 401, 401 locked, then 403); the lock is audited once', async () => {
    const admin = await createAdmin(t, 'support', 'Wrong codes lock');
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) seen.push((await login(admin, '000010')).status);
    expect(seen).toEqual([401, 401, 401, 401, 401, 403]);
    expect(await auditCount(admin.id, 'admin.login.locked')).toBe(1);
  });

  it('wrong passwords are never a replay: five of them lock the account even next to an accepted code', async () => {
    const admin = await createAdmin(t, 'support', 'Wrong password lock');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    for (let i = 0; i < 5; i++) await login(admin, code, 'Wrong-Password-1').expect(401);
    expect((await login(admin, await totp(admin.secret, 1))).status).toBe(403);
  });

  it('a replay against a LOCKED account answers 403 like any attempt (the shortcut is skipped) and is not counted', async () => {
    const admin = await createAdmin(t, 'support', 'Replay locked');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    for (let i = 0; i < 5; i++) await login(admin, '000011');
    const r = await login(admin, code);
    expect(r.status).toBe(403);
    expect((await row(admin.id)).lockedUntil).not.toBeNull();
  });

  it('a FRESH code still signs in after a replay burst', async () => {
    const admin = await createAdmin(t, 'support', 'Replay then fresh');
    const code = await totp(admin.secret, 0);
    await login(admin, code).expect(200);
    await Promise.all(Array.from({ length: 12 }, () => login(admin, code)));
    await login(admin, await totp(admin.secret, 1)).expect(200);
    expect((await row(admin.id)).failedLoginAttempts).toBe(0);
  });
});
