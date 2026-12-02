/**
 * Close-out pass 5 (web-money) against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + API, with fresh
 * DEMO players. The restrictions are REAL: applied through the admin API (RBAC + reason + MFA re-auth, audited; the
 * withdrawals freeze through four-eyes with a second admin) — no SQL, no stub of the account gate.
 *
 *  P5-Q19b  a deposit held for `deposits_blocked` on an account that ALSO has the `withdrawals_frozen` hold says
 *           "withdrawals are on hold too" (never "withdrawals and history stay open"); without the freeze the
 *           reassurance stays; while the account status has not answered nothing is promised. The RG pages of the
 *           frozen account promise no open withdrawals either.
 *  P5-DEP2  a member who still has to onboard sees "Available after onboarding" (no skeleton) in the self-exclusion
 *           "What happens to your money" card, and the page asks the API for no balances.
 *
 *   E2E_BASE_URL=http://localhost:3317 E2E_API_URL=http://localhost:4317 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_webmoney \
 *   E2E_ADMINS_FILE=<demo-admins.json written by the seed of that database> \
 *     pnpm --filter @gp/web exec playwright test e2e/web-money-pass5.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

import {
  admin,
  adminCode,
  adminToken,
  API,
  bearer,
  createPlayer,
  json,
  signIn,
  uniq,
  type Player,
} from './integration/_journey';

const iyer = admin('s.iyer');
const osei = admin('k.osei');

/** Immediate restriction (`deposits_blocked` / `gaming_blocked`): reason + MFA re-auth, audited. */
async function applyRestriction(
  request: APIRequestContext,
  userId: string,
  type: 'deposits_blocked',
) {
  const token = await adminToken(request, iyer);
  const res = await request.post(`${API}/admin/users/${userId}/restrictions`, {
    headers: bearer(token),
    data: {
      type,
      reason: 'QA P5-Q19b: deposits blocked while a review is open',
      mfaCode: await adminCode(iyer),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  expect(await json<{ status: string }>(res)).toMatchObject({ status: 'active' });
}

/** `withdrawals_frozen` needs four eyes: Super Admin requests, Compliance approves (both with MFA). */
async function freezeWithdrawals(request: APIRequestContext, userId: string) {
  const reqToken = await adminToken(request, iyer);
  const req = await request.post(`${API}/admin/users/${userId}/restrictions`, {
    headers: bearer(reqToken),
    data: {
      type: 'withdrawals_frozen',
      reason: 'QA P5-Q19b: velocity pattern under investigation',
      reasonCategory: 'AML — investigation open',
      mfaCode: await adminCode(iyer),
    },
  });
  expect(req.status(), await req.text()).toBe(201);
  const { approval } = await json<{ approval: { id: string } }>(req);
  const apprToken = await adminToken(request, osei);
  const ok = await request.post(`${API}/admin/approvals/${approval.id}/approve`, {
    headers: bearer(apprToken),
    data: {
      reason: 'QA P5-Q19b: independent review completed',
      reasonCategory: 'Independent review completed',
      mfaCode: await adminCode(osei),
    },
  });
  expect(ok.status(), await ok.text()).toBe(200);
}

/** A progressive DEMO deposit (0 confirmations) — sent BEFORE the restrictions, credited (or held) when advanced. */
async function startDeposit(request: APIRequestContext, p: Player): Promise<string> {
  const sim = await request.post(`${API}/dev/deposits/simulate`, {
    headers: bearer(p.token),
    data: {
      network: 'arbitrum',
      amount: '25.00',
      idempotencyKey: `q19d-${uniq()}`,
      mode: 'progressive',
    },
  });
  expect(sim.status(), await sim.text()).toBe(200);
  return (await json<{ reference: string }>(sim)).reference;
}

/** Advance the deposit to its required confirmations: with `deposits_blocked` the API keeps it in Pending (held). */
async function advanceToHeld(request: APIRequestContext, p: Player, reference: string) {
  const view = await json<{ confirmations: { required: number } }>(
    await request.get(`${API}/deposits/ref/${reference}`, { headers: bearer(p.token) }),
  );
  const adv = await request.post(`${API}/dev/deposits/${reference}/confirmations`, {
    headers: bearer(p.token),
    data: { confirmations: view.confirmations.required },
  });
  expect(adv.status(), await adv.text()).toBe(200);
  const after = await json<{ status: string; held: string | null }>(
    await request.get(`${API}/deposits/ref/${reference}`, { headers: bearer(p.token) }),
  );
  expect(after.held, 'the API holds the deposit for the deposits block').toBe(
    'deposits are blocked on this account',
  );
  expect(after.status).not.toBe('credited');
}

/** Sentences of the visible page text that promise open withdrawals (and do not say "on hold"). */
const CLAIM =
  /(stay|stays|remain|remains|keep|keeps)\s+(open|available|withdrawable)|can still|can be withdrawn|can only be withdrawn|never blocked|withdrawable|available to withdraw|withdraw your available balance|and withdraw\b|to withdraw\b/i;
async function withdrawalsClaims(page: Page, selector = 'main'): Promise<string[]> {
  const t = (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ');
  return t
    .split(/(?<=[.!?;])\s+/)
    .filter((s) => /withdraw/i.test(s) && CLAIM.test(s) && !/on hold/i.test(s));
}

test.describe('web-money close-out pass 5', () => {
  test.setTimeout(420_000);

  test('P5-Q19b · held deposit on a frozen account: withdrawals are on hold too, nothing says they stay open', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q19d', { kyc: 'level_1', deposit: '50.00' });
    const reference = await startDeposit(request, p);
    await applyRestriction(request, p.userId, 'deposits_blocked');
    await freezeWithdrawals(request, p.userId);
    await advanceToHeld(request, p, reference);
    // The gate the web reads is the real one.
    const gate = await json<{ paused: { deposits: boolean; withdrawals: boolean } }>(
      await request.get(`${API}/auth/account-status`, { headers: bearer(p.token) }),
    );
    expect(gate.paused).toMatchObject({ deposits: true, withdrawals: true });

    await signIn(page, p);
    await page.goto(`/wallet/deposit?step=pending&ref=${reference}`);
    await expect(page.getByText('Deposit on hold').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('On hold — not available for play')).toBeVisible();
    await expect(
      page.getByText(
        /Your balance is safe and your history stays visible, but withdrawals are on hold too while we review your account\./,
      ),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/withdrawals and history stay open/i)).toHaveCount(0);
    expect(await withdrawalsClaims(page)).toEqual([]);
    await expect(page.getByText(new RegExp(`Quote reference ${reference}`))).toBeVisible();

    // 390: the same alert on the phone layout, no horizontal scroll.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(
      page.getByText(/withdrawals are on hold too while we review your account\./),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/withdrawals and history stay open/i)).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1024 });

    // While the account status has not answered (it fails here) nothing is promised either way.
    await page.route(`${API}/auth/account-status`, (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"down","statusCode":500,"requestId":"e2e"}}',
      }),
    );
    await page.reload();
    await expect(
      page.getByText('Your balance is safe and your history stays visible.'),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/withdrawals and history stay open/i)).toHaveCount(0);
    await expect(page.getByText(/withdrawals are on hold too/i)).toHaveCount(0);
    await page.unroute(`${API}/auth/account-status`);

    // The responsible-gaming pages of the same frozen account promise no open withdrawals either.
    for (const path of [
      '/responsible-gaming',
      '/responsible-gaming/cooling-off',
      '/responsible-gaming/participation-limits',
      '/responsible-gaming/time-limits',
    ]) {
      await page.goto(path);
      await expect(page.locator('main h1').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/on hold while we review your account/i).first()).toBeVisible({
        timeout: 30_000,
      });
      expect(await withdrawalsClaims(page), path).toEqual([]);
    }
    // Self-exclusion: step 2 lists what changes for the money — "on hold", not "withdraw at any time".
    await page.goto('/responsible-gaming/self-exclusion');
    await page.getByRole('radio', { name: /6 months/ }).check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText(
        /Withdrawals are on hold while we review your account — self-exclusion does not change that/,
      ),
    ).toBeVisible({ timeout: 60_000 });
    expect(await withdrawalsClaims(page), 'self-exclusion step 2').toEqual([]);
  });

  test('P5-Q19b · a held deposit WITHOUT a withdrawals hold keeps "withdrawals and history stay open"', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q19e', { kyc: 'level_1', deposit: '50.00' });
    const reference = await startDeposit(request, p);
    await applyRestriction(request, p.userId, 'deposits_blocked');
    await advanceToHeld(request, p, reference);
    const gate = await json<{ paused: { deposits: boolean; withdrawals: boolean } }>(
      await request.get(`${API}/auth/account-status`, { headers: bearer(p.token) }),
    );
    expect(gate.paused).toMatchObject({ deposits: true, withdrawals: false });
    await signIn(page, p);
    await page.goto(`/wallet/deposit?step=pending&ref=${reference}`);
    await expect(
      page.getByText('Your balance is safe, and withdrawals and history stay open.'),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/withdrawals are on hold too/i)).toHaveCount(0);
  });

  test('P5-DEP2 · a never-onboarded member sees "Available after onboarding" in the self-exclusion money card', async ({
    page,
    request,
  }) => {
    const did = `did:privy:qa-dep2-${uniq()}`;
    const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
    expect(tok.status()).toBe(200);
    const { token } = await json<{ token: string }>(tok);
    expect((await request.post(`${API}/auth/session`, { headers: bearer(token) })).ok()).toBe(true);
    const balanceCalls: string[] = [];
    const refused: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(`${API}/wallet/balances`)) balanceCalls.push(r.url());
    });
    page.on('response', (r) => {
      if (r.url().startsWith(API) && r.status() >= 400)
        refused.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    await signIn(page, { did, token });
    await page.goto('/responsible-gaming/self-exclusion');
    // Step 1: pick a period, step 2: "What happens to your money" — the card the skeleton used to sit in.
    await page.getByRole('radio', { name: /6 months/ }).check();
    await page.getByRole('button', { name: 'Continue' }).click();
    const heading = page.getByRole('heading', { name: 'What happens to your money' });
    await expect(heading).toBeVisible({ timeout: 60_000 });
    const card = heading.locator('xpath=ancestor::div[2]');
    await expect(card.getByText(/Available after onboarding/)).toBeVisible();
    await expect(card.locator('[data-slot="skeleton"]')).toHaveCount(0);
    // The note does not replace the controls: Continue to step 3 still works.
    await page.getByRole('button', { name: 'Continue' }).click();
    const step3 = page.getByRole('heading', { name: 'When you confirm' });
    await expect(step3).toBeVisible({ timeout: 30_000 });
    await expect(
      step3.locator('xpath=ancestor::div[2]').getByText(/Available after onboarding/),
    ).toBeVisible();
    await page.waitForTimeout(1500);
    expect(balanceCalls, 'no balances request before onboarding').toEqual([]);
    expect(
      refused.filter((r) => /ONBOARDING|wallet|history|deposits|withdrawals/.test(r)),
      refused.join(', '),
    ).toEqual([]);
  });
});
