/**
 * fx22 (wave-4 fix round) — the browser state every spec starts from (verify5 runner#1). Against a running web (any data source).
 *
 *   E2E_BASE_URL=http://localhost:3322 PW_OUTPUT_DIR=/tmp/gp-fx22/pw-out \
 *     pnpm --filter @gp/web exec playwright test e2e/fx22-browser-state.spec.ts
 *
 * What it proves, in a real browser:
 *  - by default a page AND a context opened with `browser.newContext()` start as a returning visitor: no cookie banner, no 18+ question,
 *    so a spec that clicks a game's sticky action at 390 is never under the banner;
 *  - `test.use({ firstVisit: true })` is the explicit opt-out: the banner and the age gate are there, nothing is stored yet;
 *  - the pre-set choice is the SAFE one ("Reject non-essential": every optional category off), never accept-all;
 *  - at 390 the banner of a first visit still intercepts pointer events over the page's own controls ONLY if it is in the way: the
 *    pre-set state removes the dependency, and the opt-out keeps the banner testable.
 * (The red state of the old behaviour: run this spec with a config that sets `use.firstVisit: true` — the default-state tests fail.)
 */
import { expect, type Page } from '@playwright/test';

import { test } from './helpers/test';

const banner = (page: Page) => page.getByTestId('cookie-banner');
const ageDialog = (page: Page) => page.locator('[data-gate="age-gate"]');

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 1024 },
  { name: '390', width: 390, height: 844 },
] as const;

test.describe('a spec starts as a returning visitor (the default)', () => {
  for (const vp of VIEWPORTS) {
    test(`${vp.name}: no cookie banner and no age gate on a guest gambling page`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/games');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(banner(page)).toHaveCount(0);
      await expect(ageDialog(page)).toHaveCount(0);
      // nothing sits over the page: Playwright's own "receives pointer events" check passes for a game link (a trial click does the
      // actionability checks of a real click, including the hit test, without clicking) — the check that timed out under the banner
      const card = page.locator('main a[href^="/games/"]').first();
      await expect(card).toBeVisible();
      await card.click({ trial: true, timeout: 10_000 });
    });
  }

  test('the stored choice is "Reject non-essential": every optional category off', async ({ page }) => {
    await page.goto('/');
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('gp.cookieConsent') ?? 'null') as Record<string, unknown> | null);
    expect(stored).toMatchObject({ v: 1, functional: false, analytics: false, marketing: false });
    const age = await page.evaluate(() => ({ cookie: document.cookie.includes('gp_age_ok='), local: window.localStorage.getItem('gp.ageGate') !== null }));
    expect(age).toEqual({ cookie: true, local: true });
  });

  test('a context a spec opens itself with browser.newContext() starts the same way', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto('/games');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(ageDialog(page)).toHaveCount(0);
    await ctx.close();
  });
});

test.describe('a spec that tests the first visit opts out explicitly', () => {
  test.use({ firstVisit: true });

  test('the cookie banner is there with nothing stored, and so is the 18+ question', async ({ page }) => {
    await page.goto('/games');
    await expect(banner(page)).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem('gp.cookieConsent'))).toBeNull();
    expect(await page.evaluate(() => document.cookie.includes('gp_age_ok='))).toBe(false);
    await expect(ageDialog(page)).toBeVisible();
  });

  test('browser.newContext() obeys the opt-out as well', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const page = await ctx.newPage();
    await page.goto('/games');
    await expect(banner(page)).toBeVisible();
    await ctx.close();
  });
});

test.describe('an explicit storageState still wins over both defaults', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an empty state is a first visit', async ({ page }) => {
    await page.goto('/games');
    await expect(banner(page)).toBeVisible();
  });
});
