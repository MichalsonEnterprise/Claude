/**
 * fx12 — verify wave 3 pass 2: the API items that need the whole app but no console of their own.
 *
 *  · security#6: a NUL character in any query / body string answers 400 (it used to reach PostgreSQL and answer 500);
 *  · security#13: the three seeds that ran with only DEMO_MODE=true now refuse REAL_MONEY_ENABLED=true like their siblings;
 *  · power#10 / runner#1: the previewed player message no longer promises an unconditional withdrawal.
 * (The games switch, "not offered" titles, the claim expiry, the flag lock, the audit-chain gate, the compliance list filter, the RG
 * masking, the payout pre-checks and the marketing items are asserted in the specs of their own consoles.)
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findNul } from '../src/common/reject-nul.pipe';
import { PLAYER_MESSAGE } from '../src/modules/admin-compliance/geo-rules.service';
import { adminLogin, bearer, createAdmin, createTestApp, type TestApp } from './helpers';

let t: TestApp;
let token: string;

beforeAll(async () => {
  t = await createTestApp();
  token = await adminLogin(t, await createAdmin(t, 'super_admin', 'S. Nul'), 0);
});
afterAll(async () => {
  await t?.close();
});

describe('security#6: a NUL character is a 400, never a 500', () => {
  const NUL_LISTS = [
    '/admin/games/history',
    '/admin/games/pf/logs',
    '/admin/games/catalogue',
    '/admin/compliance/cases',
    '/admin/compliance/sanctions',
    '/admin/compliance/self-exclusions',
    '/admin/compliance/restricted-countries',
    '/admin/affiliates/overview',
    '/admin/affiliates/fraud',
    '/admin/users',
    '/admin/withdrawals',
    '/admin/compliance/kyc',
    '/admin/compliance/aml',
  ];
  it.each(NUL_LISTS)('GET %s?q=%00 → 400 with the validation envelope naming the field', async (path) => {
    const res = await t.http().get(`${path}?q=%00`).set(bearer(token));
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body.error.issues)).toMatch(/NUL/);
    // the same list with a clean search still answers
    expect([200, 400]).toContain((await t.http().get(`${path}?q=abc`).set(bearer(token))).status);
  });

  it('a NUL inside an array value, a body field, a nested object and an object KEY is refused too; ordinary text and other control characters are not', async () => {
    expect((await t.http().get('/admin/games/history?q=a%00b').set(bearer(token))).status).toBe(400);
    const flag = (reason: string) => t.http().post('/admin/games/rounds/flags').set(bearer(token)).send({ game: 'orbit-rush', ref: 'CR-1', reason });
    const bad = await flag('Reason with a \u0000 inside it');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(bad.body.error.issues)).toMatch(/reason/);
    const login = await t.http().post('/admin/auth/login').send({ email: 'nobody\u0000@globalpool.test', password: 'x'.repeat(12), totpCode: '000000' });
    expect(login.status).toBe(400);
    // ordinary text (tabs, line breaks, unicode) is untouched by this rule
    expect((await t.http().get('/admin/games/history?q=caf%C3%A9%09x').set(bearer(token))).status).toBe(200);
    // the check itself
    expect(findNul('a')).toBeNull();
    expect(findNul({ a: ['x', { b: 'y\u0000' }] })).toEqual(['a', 1, 'b']);
    expect(findNul({ ['k\u0000']: 1 })).toEqual(['k\u0000']);
    expect(findNul(null)).toBeNull();
    // a deeply nested payload is bounded (never a stack overflow) and a clean one passes
    let deep: unknown = 'x';
    for (let i = 0; i < 50; i++) deep = { a: deep };
    expect(findNul(deep)).toBeNull();
  });
});

describe('security#13: the DEMO seeds refuse REAL_MONEY_ENABLED=true like their siblings', () => {
  const apiRoot = resolve(__dirname, '..');
  it.each(['seed-admin-ops', 'seed-adm-compliance', 'seed-history-demo', 'seed-referrals', 'seed-vip'])('%s throws before it touches the database', (name) => {
    const res = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', `prisma/${name}.ts`], {
      cwd: apiRoot,
      env: { ...process.env, REAL_MONEY_ENABLED: 'true', DEMO_MODE: 'true' },
      encoding: 'utf8',
      timeout: 120_000,
    });
    expect(res.status, `${res.stdout}\n${res.stderr}`).not.toBe(0);
    expect(`${res.stdout}${res.stderr}`).toMatch(/Refusing to seed: REAL_MONEY_ENABLED=true/);
  }, 130_000);
});

describe('power#10 / runner#1: the previewed player message', () => {
  it('no longer promises an unconditional withdrawal', () => {
    expect(PLAYER_MESSAGE.body).toContain('and request withdrawals (the normal withdrawal checks still apply)');
    expect(PLAYER_MESSAGE.body).not.toMatch(/and withdraw\./);
  });
});
