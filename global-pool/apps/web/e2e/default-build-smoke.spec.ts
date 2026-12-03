/**
 * Smoke check of the DEFAULT build (NEXT_PUBLIC_DATA_SOURCE unset = mock data source) with NO API running — what a plain
 * web preview serves (verify2 runner#2). Every wave-2 route must answer 200, log no console error, send no failed request
 * and never show the misleading "You seem to be offline" panel: pages that are entirely live show the designed
 * "needs the API" state (`data-testid="needs-api"`), pages with a static guest view keep that view, and a signed-in
 * mock member of a live page never fires a wave-2 request.
 *
 *   NEXT_DIST_DIR=.next-smoke pnpm --filter @gp/web build            # no NEXT_PUBLIC_DATA_SOURCE
 *   NEXT_DIST_DIR=.next-smoke pnpm --filter @gp/web exec next start -p 3175   # and NO API on E2E_API_URL
 *   E2E_DEFAULT_BUILD=1 E2E_BASE_URL=http://localhost:3175 E2E_API_URL=http://localhost:4000 \
 *     pnpm --filter @gp/web test:e2e -- e2e/default-build-smoke.spec.ts
 *
 * Skipped unless E2E_DEFAULT_BUILD=1 (the other specs need the API data source).
 */
import { expect, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const API_ORIGIN = new URL(API).origin;

test.skip(process.env.E2E_DEFAULT_BUILD !== '1', 'needs the default (mock) build without an API');

/** Pages that are entirely live data: the honest state replaces them. */
const LIVE_PAGES: [string, string][] = [
  ['/promotions/tournament', 'Weekly tournament'],
  ['/winners', 'Winners Hall'],
  ['/leaderboard', 'Leaderboards'],
  ['/r/NOVAK27', 'You’ve been invited'],
  ['/status', 'Platform status'],
  ['/maintenance', 'Maintenance'],
  ['/account/vip', 'VIP Club'],
  ['/account/vip/rewards', 'VIP rewards'],
  ['/account/vip/points', 'VIP status points'],
  ['/account/vip/benefits', 'VIP tiers & benefits'],
  ['/account/referrals', 'Referrals'],
  ['/account/referrals/statistics', 'Referral statistics'],
  ['/account/referrals/invited', 'Invited users'],
  ['/account/referrals/earnings', 'Affiliate earnings'],
  ['/account/referrals/payouts', 'Payouts'],
];

/** Public pages whose guest view is static (published terms): they keep their content and send nothing. */
const STATIC_GUEST_PAGES = [
  '/promotions',
  '/promotions/daily',
  '/promotions/rakeback',
  '/promotions/welcome',
  '/promotions/terms',
  '/vip',
  '/affiliates',
  '/about',
  '/official-channels',
];

/**
 * Mostly static pages with ONE live status panel each (info/security-center.tsx, info/networks.tsx): the static content
 * stays, the panels are wrapped in `<ApiOnly variant="panel">`, so the page sends no request and shows the state only
 * where the live data would be.
 */
const PANEL_PAGES = ['/security', '/networks'];

const WAVE2_API = /\/(promotions|vip|referrals|community|public)(\/|\?|$)/;

function watch(page: Page) {
  const consoleErrors: string[] = [];
  const failed: string[] = [];
  const wave2: string[] = [];
  /** EVERY request that went to the API origin (there is no API behind this build: the right number is zero). */
  const apiRequests: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on('requestfailed', (r) => {
    if (r.url().startsWith(API_ORIGIN)) failed.push(`${r.method()} ${r.url()}`);
  });
  page.on('request', (r) => {
    if (r.url().startsWith(API_ORIGIN)) apiRequests.push(`${r.method()} ${r.url()}`);
    if (
      r.url().startsWith(API_ORIGIN) &&
      WAVE2_API.test(new URL(r.url()).pathname + new URL(r.url()).search)
    )
      wave2.push(`${r.method()} ${r.url()}`);
  });
  return { consoleErrors, failed, wave2, apiRequests };
}

async function ageConfirmed(page: Page) {
  await page.context().addCookies([
    {
      name: 'gp_age_ok',
      value: `${Math.floor(Date.now() / 1000)}.PT`,
      url: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    },
  ]);
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'gp.cookieConsent',
      JSON.stringify({
        v: 1,
        at: '2026-12-01T00:00:00Z',
        functional: false,
        analytics: false,
        marketing: false,
      }),
    );
  });
}

test.describe('default build, no API: every wave-2 route answers, honestly', () => {
  test.beforeEach(async ({ page }) => {
    await ageConfirmed(page);
  });

  for (const [path, title] of LIVE_PAGES) {
    test(`${path} → the "needs the API" state, no request, no console error`, async ({ page }) => {
      const w = watch(page);
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await page.waitForLoadState('networkidle');
      const state = page.getByTestId('needs-api');
      await expect(state).toBeVisible();
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      await expect(state).toContainText(
        'This page shows live DEMO data from the GLOBAL POOL API. This preview build runs without it, so there is nothing to show here.',
      );
      await expect(state.getByRole('link', { name: 'API documentation' })).toHaveAttribute(
        'href',
        'https://api-production-bf1f910a.up.railway.app/docs',
      );
      await expect(
        page.getByText(/You seem to be offline|Check your internet connection/),
      ).toHaveCount(0);
      expect(w.failed, `${path} failed requests`).toEqual([]);
      expect(w.wave2, `${path} wave-2 requests`).toEqual([]);
      expect(w.consoleErrors, `${path} console errors`).toEqual([]);
    });
  }

  for (const path of STATIC_GUEST_PAGES) {
    test(`${path} → static content for a guest, no request, no console error`, async ({ page }) => {
      const w = watch(page);
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.getByTestId('needs-api')).toHaveCount(0);
      await expect(
        page.getByText(/You seem to be offline|Check your internet connection/),
      ).toHaveCount(0);
      expect(w.failed, `${path} failed requests`).toEqual([]);
      expect(w.wave2, `${path} wave-2 requests`).toEqual([]);
      expect(w.consoleErrors, `${path} console errors`).toEqual([]);
    });
  }

  // The admin console has no API in this build: every /admin route ends on /admin/login, which used to fire GET <api>/health
  // (ERR_CONNECTION_REFUSED: 1 console error + 1 failed request per route — fx9, verify1 runner#10). It now shows the shared
  // "needs the API" state and sends NOTHING.
  for (const path of ['/admin/login', '/admin', '/admin/games', '/admin/compliance/kyc']) {
    test(`${path} → the "needs the API" state (admin sign-in needs the API), no request, no console error`, async ({
      page,
    }) => {
      const w = watch(page);
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveURL(/\/admin\/login/);
      const state = page.getByTestId('needs-api');
      await expect(state).toBeVisible();
      await expect(state).toContainText('This page needs the GLOBAL POOL API');
      await expect(page.getByLabel('Work email')).toHaveCount(0);
      await expect(
        page.getByText(/You seem to be offline|Check your internet connection|API unreachable/),
      ).toHaveCount(0);
      expect(w.apiRequests, `${path} requests to the API origin`).toEqual([]);
      expect(w.failed, `${path} failed requests`).toEqual([]);
      expect(w.consoleErrors, `${path} console errors`).toEqual([]);
    });
  }

  test('/legal/restricted-countries keeps the written policy and shows the state only for the live list', async ({
    page,
  }) => {
    const w = watch(page);
    const res = await page.goto('/legal/restricted-countries');
    expect(res?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    await expect(
      page.getByRole('heading', { name: 'Restricted countries', level: 1 }),
    ).toBeVisible();
    const panel = page.locator('[data-testid="needs-api"][data-variant="panel"]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('This panel shows live DEMO data from the GLOBAL POOL API');
    expect(w.failed).toEqual([]);
    expect(w.wave2).toEqual([]);
    expect(w.consoleErrors).toEqual([]);
  });

  for (const path of PANEL_PAGES) {
    test(`${path} → static content stays, only the live panel shows the state, no request, no console error`, async ({
      page,
    }) => {
      const w = watch(page);
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      const panels = page.locator('[data-testid="needs-api"][data-variant="panel"]');
      expect(await panels.count(), `${path} panels`).toBeGreaterThanOrEqual(1);
      await expect(page.locator('[data-testid="needs-api"][data-variant="page"]')).toHaveCount(0);
      await expect(page.getByText(/could not be loaded|You seem to be offline/)).toHaveCount(0);
      expect(w.failed, `${path} failed requests`).toEqual([]);
      expect(w.wave2, `${path} wave-2 requests`).toEqual([]);
      expect(w.consoleErrors, `${path} console errors`).toEqual([]);
    });
  }

  test('a signed-in mock member of a live page gets the state and sends NO request to the API at all (runner#8: no POST /auth/dev/token)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did: 'did:privy:demo-nova-k', email: null, wallet: null }),
      );
    });
    for (const path of [
      '/account/vip',
      '/account/referrals',
      '/promotions/tournament',
      '/promotions',
    ]) {
      const w = watch(page);
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId('needs-api'), path).toBeVisible();
      expect(w.wave2, `${path} wave-2 requests`).toEqual([]);
      // The mock auth provider used to exchange its DID through POST /auth/dev/token on every page and log
      // ERR_CONNECTION_REFUSED: with no API in this build it now sends nothing (the API-data build still exchanges).
      expect(w.apiRequests, `${path} requests to the API origin`).toEqual([]);
      expect(w.failed, `${path} failed requests`).toEqual([]);
      page.removeAllListeners('request');
      page.removeAllListeners('console');
      page.removeAllListeners('pageerror');
      page.removeAllListeners('requestfailed');
    }
  });
});
