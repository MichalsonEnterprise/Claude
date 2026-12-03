/**
 * Web close-out pass 6 against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + an API started BEHIND A
 * TRUSTED CDN HEADER, like e2e/gates.spec.ts:
 *
 *   API: TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country API_PORT=4312 … node .dev/dist-co-web/src/main.js
 *   E2E_BASE_URL=http://localhost:3312 E2E_API_URL=http://localhost:4312 E2E_DATABASE_URL=… \
 *     pnpm --filter @gp/web test:e2e -- e2e/web-closeout-pass6.spec.ts
 *
 *  P6-GEO  the PUB-21 region interstitial (/games · /pool · /promotions · /wallet/deposit), for a member whose
 *          withdrawals are frozen: nothing says withdrawals / funds are
 *          available, the hold is named, Contact support leads. A member whose status has not answered is promised
 *          nothing either; a member without a hold and a guest keep the original wording. The API has no player-side way
 *          to freeze withdrawals (an audited admin action with MFA), so the browser is shown the account state such a
 *          freeze produces (`page.route` on GET /auth/account-status) — the geo decision itself is the API's, from the
 *          trusted `x-country` header. (The lobby's restricted variant and the shell banner of pages that do not know the
 *          hold are covered by the rendered unit tests: the lobby's region is prefetched by the web SERVER, which has no
 *          visitor country behind this header, and the gated pages render the interstitial instead of the shell.)
 *  P6-BAL  the dashboard's Available card and the RG finance empty state.
 */
import type { BrowserContext, Page, Route } from '@playwright/test';

import { API, createPlayer, expect, signIn, test } from './integration/_journey';

const CDN_HEADER = 'x-country';
const SINCE = '2026-11-28T06:10:00Z';

/** Every request from this browser context to the API arrives "from" `country` (as if set by the CDN). */
async function visitFrom(context: BrowserContext, country: string) {
  await context.route(`${API}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), [CDN_HEADER]: country } }),
  );
}

/** The account-status answer for a member in a restricted region, with or without the withdrawals freeze. */
function accountStatus(held: boolean) {
  return {
    gate: 'region',
    onboarded: true,
    status: 'active',
    restrictions: held ? [{ type: 'withdrawals_frozen', since: SINCE, reference: 'FRZ-P6' }] : [],
    paused: { gaming: true, deposits: true, withdrawals: held },
    selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
    region: {
      current: { code: 'US', name: 'United States', permitted: false },
      declared: { code: 'PT', name: 'Portugal', permitted: true },
      permitted: false,
    },
    isDemo: true,
  };
}

const stubStatus = (page: Page, held: boolean) =>
  page.route('**/auth/account-status', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', json: accountStatus(held) }),
  );

/** Statements that say money is withdrawable / funds are unaffected (same list as test/closeout-pass6-web.test.tsx). */
const CLAIMS: RegExp[] = [
  /usable for withdrawals/i,
  /withdrawable now/i,
  /funds are not affected|funds (stay|remain) (available|unaffected)/i,
  /help you withdraw/i,
  /withdrawals?( and your balance)? (are|is|stay|stays|remain|keep working|keeps working) (not affected|unaffected|open|available|working)/i,
  /you can still take it out/i,
  /withdraw (your (available )?balance )?at any time/i,
  /withdraw your (available )?balance/i,
  /\bwithdraw (your )?funds\b/i,
  /\b(can|may) be withdrawn\b/i,
  /whitelisted address/i,
  /withdraw (first|everything first)/i,
  /withdrawals stay open/i,
  /\band withdraw\b/i,
  /log in to withdraw|sign in to withdraw/i,
];

/** The restricted-region sign-in (DEV MOCK session + token cookie) of a fresh player, optionally from `country`. */
async function memberVisits(
  page: Page,
  request: Parameters<typeof createPlayer>[0],
  country: string | null = 'US',
  opts: Parameters<typeof createPlayer>[2] = {},
) {
  const p = await createPlayer(request, 'p6', opts);
  if (country) await visitFrom(page.context(), country);
  await signIn(page, p);
  return p;
}

const ROUTES = ['/games', '/pool', '/promotions', '/wallet/deposit'];
const geo = (page: Page) => page.locator('[data-gate="geo-block"]');
const withdrawLinks = (page: Page) => page.locator('a[href^="/wallet/withdraw"]');

test.describe('web close-out pass 6', () => {
  test.setTimeout(240_000);

  for (const route of ROUTES) {
    test(`P6-GEO · ${route} · member with a withdrawals freeze: the interstitial names the hold and claims nothing`, async ({
      page,
      request,
    }) => {
      await memberVisits(page, request);
      await stubStatus(page, true);
      await page.goto(route);
      await expect(geo(page)).toBeVisible({ timeout: 60_000 });
      // the member's status has answered: the hold is stated (desktop)
      await expect(page.getByTestId('geo-withdrawals-hold')).toBeVisible({ timeout: 30_000 });
      const text = await geo(page).innerText();
      expect(text).toContain('Withdrawals are on hold');
      expect(text).toContain('A compliance hold applies to withdrawals');
      expect(text).toContain('Your balance stays in your account.');
      for (const re of CLAIMS) expect(text, String(re)).not.toMatch(re);
      await expect(withdrawLinks(page)).toHaveCount(0);
      await expect(geo(page).getByRole('link', { name: 'Contact support' }).first()).toBeVisible();
      // the shell is NOT shown on this page (no casino navigation), and the page itself is not
      await expect(page.locator('aside[aria-label="Sidebar"]')).toHaveCount(0);
    });
  }

  test('P6-GEO · /games · the sticky mobile bar says the hold too (390 px)', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await memberVisits(page, request);
    await stubStatus(page, true);
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('geo-withdrawals-hold')).toBeVisible({ timeout: 30_000 });
    const sticky = page.locator('[data-gate="geo-block"] > div.fixed');
    await expect(sticky).toContainText('Withdrawals are on hold');
    await expect(sticky.getByRole('link', { name: 'Contact support' })).toBeVisible();
    const text = await geo(page).innerText();
    for (const re of CLAIMS) expect(text, String(re)).not.toMatch(re);
    await expect(withdrawLinks(page)).toHaveCount(0);
  });

  test('P6-GEO · /games · a member whose account status has not answered is promised nothing, then gets the truth', async ({
    page,
    request,
  }) => {
    await memberVisits(page, request);
    let pending: Route | null = null;
    await page.route('**/auth/account-status', (route) => {
      pending = route; // held back: the status is "not read"
    });
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => pending !== null, { timeout: 30_000 }).toBe(true);
    const text = await geo(page).innerText();
    expect(text).toContain('GLOBAL POOL games are not available in your region');
    expect(text).toContain('You can still view your account.');
    expect(text).not.toMatch(/withdraw/i);
    expect(text).not.toMatch(/not affected/i);
    await expect(withdrawLinks(page)).toHaveCount(0);
    await expect(geo(page).getByRole('link', { name: 'Contact support' }).first()).toBeVisible();
    // the answer arrives: no hold → the original wording and a Withdraw funds link
    await pending!.fulfill({
      status: 200,
      contentType: 'application/json',
      json: accountStatus(false),
    });
    await expect(geo(page).getByRole('link', { name: 'Withdraw funds' }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(geo(page)).toContainText('You can still view your account and withdraw funds.');
  });

  test('P6-GEO · /games · a status that fails to load stays neutral (never a withdraw promise)', async ({
    page,
    request,
  }) => {
    await memberVisits(page, request);
    await page.route('**/auth/account-status', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        json: { error: { code: 'INTERNAL', message: 'boom' } },
      }),
    );
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    await expect(geo(page).getByRole('link', { name: 'Contact support' }).first()).toBeVisible();
    const text = await geo(page).innerText();
    expect(text).not.toMatch(/withdraw/i);
    await expect(withdrawLinks(page)).toHaveCount(0);
  });

  test('P6-GEO · /games · a real member without a hold keeps the original wording (the API says no hold)', async ({
    page,
    request,
  }) => {
    await memberVisits(page, request); // GET /auth/account-status is NOT stubbed: the real API answers
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    await expect(geo(page).getByRole('link', { name: 'Withdraw funds' }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(geo(page)).toContainText('You can still view your account and withdraw funds.');
    await expect(geo(page)).toContainText('Your account and funds are not affected.');
    await expect(geo(page)).toContainText(
      'Withdrawals stay open in every region where the law allows.',
    );
    await expect(geo(page)).not.toContainText(/on hold/i);
    await expect(page.getByTestId('geo-withdrawals-hold')).toHaveCount(0);
  });

  test('P6-GEO · /games · a guest keeps the original wording (log in to withdraw)', async ({
    page,
    context,
  }) => {
    await visitFrom(context, 'US');
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    await expect(geo(page)).toContainText('You can still view your account and withdraw funds.');
    await expect(geo(page)).toContainText('Your account and funds are not affected.');
    await expect(
      geo(page).getByRole('button', { name: 'Log in to withdraw' }).first(),
    ).toBeVisible();
    await expect(geo(page)).not.toContainText(/on hold/i);
  });

  test('P6-BAL · the dashboard Available card and the RG finance empty state follow the withdrawals hold', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'p6bal', { kyc: 'level_1', deposit: '100' });
    await signIn(page, p);
    // no hold (the API answers): "withdrawable now"
    await page.goto('/dashboard');
    const balances = page.locator('section[aria-labelledby="balances-h"]');
    await expect(balances).toContainText('Usable for entries and withdrawable now', {
      timeout: 60_000,
    });
    await page.goto('/history/withdrawals');
    await expect(page.getByText('No withdrawals yet')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('main')).toContainText(
      'are never blocked by responsible-gaming tools.',
    );

    // a withdrawals freeze: the hold, never "withdrawable now" / "never blocked"
    await stubStatus(page, true);
    await page.goto('/dashboard');
    await expect(balances).toContainText('Withdrawals are on hold', { timeout: 60_000 });
    await expect(balances).not.toContainText(/withdrawable now/i);
    await page.goto('/history/withdrawals');
    await expect(page.getByText('No withdrawals yet')).toBeVisible({ timeout: 60_000 });
    const main = page.locator('main');
    await expect(main).toContainText(
      'Responsible-gaming tools never block withdrawals; an account hold can',
    );
    await expect(main).toContainText('withdrawals are on hold while we review your account');
    await expect(main).not.toContainText(/and are never blocked/i);
  });

  test('P6-GEO · no bypass hint on the interstitial for any visitor (Figma #26 allows the explicit prohibition)', async ({
    page,
    request,
  }) => {
    await memberVisits(page, request);
    await stubStatus(page, true);
    await page.goto('/games');
    await expect(geo(page)).toBeVisible({ timeout: 60_000 });
    const text = await geo(page).innerText();
    expect(text).toContain('Please don’t use a VPN or proxy');
    expect(text).not.toMatch(
      /(?<!(?:don[’']t|do not|never|not) )\b(?:use|try|connect (?:via|through|with)|switch to) (?:a |an )?(?:vpn|proxy)|change your (?:location|ip)|bypass/i,
    );
  });
});
