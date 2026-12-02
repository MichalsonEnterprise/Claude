/**
 * Screenshots (1440 + 390) of every admin page the fx13 round changed, with a layout check at both widths: no horizontal page
 * overflow, no console error, and the page's H1 present. Output: test-results/visual/fx13/screens/<name>_<width>.png.
 *
 *   E2E_BASE_URL=http://localhost:3231 E2E_API_URL=http://localhost:4331 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx13 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx13/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx13-screens.spec.ts
 */
import { expect } from '@playwright/test';
import { test } from './helpers/test';

import { admin, adminSignIn } from './integration/_journey';

const OUT = 'test-results/visual/fx13/screens';

const PAGES: [name: string, route: string, h1: string | RegExp][] = [
  ['approvals', '/admin/approvals?view=decided_today', 'Approvals'],
  ['compliance_cases', '/admin/compliance/cases', 'Suspicious transactions'],
  ['compliance_sanctions', '/admin/compliance/sanctions', 'Sanctions screening'],
  ['compliance_restricted', '/admin/compliance/restricted-countries', 'Restricted countries'],
  ['compliance_rg', '/admin/compliance/rg-reports', 'Responsible gaming reports'],
  ['compliance_aml', '/admin/compliance/aml', /./],
  ['system_security', '/admin/system/security', 'Security'],
  ['system_config', '/admin/system/config', 'System configuration'],
  ['system_api', '/admin/system/api-settings', 'API settings'],
  ['games_list', '/admin/games', 'Games'],
  ['games_config', '/admin/games/config', /./],
  ['games_stats', '/admin/games/stats', /./],
  ['games_rounds', '/admin/games/rounds', 'Round management'],
  ['games_history', '/admin/games/history', /./],
  ['chain_networks', '/admin/blockchain/networks', /./],
  ['chain_transactions', '/admin/blockchain/transactions', 'Transaction monitoring'],
  ['affiliates', '/admin/affiliates', /./],
  ['affiliates_payouts', '/admin/affiliates/payouts', /./],
  ['affiliates_fraud', '/admin/affiliates/fraud', /./],
  ['affiliates_commissions', '/admin/affiliates/commissions', /./],
  ['marketing_promotions', '/admin/marketing/promotions', /./],
];

test('fx13 · every changed admin page at 1440 and 390: no overflow, no console error, screenshot taken', async ({ browser }) => {
  test.setTimeout(600_000);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    // the AUTH-21 / favicon / aborted-navigation noise is not a page error; a real error carries a message
    if (m.type() === 'error' && !/favicon|Failed to load resource: net::ERR_ABORTED/.test(m.text())) errors.push(`${page.url()} ${m.text()}`);
  });
  await adminSignIn(page, admin('s.iyer'));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 900 : 1000 });
    for (const [name, route, h1] of PAGES) {
      await page.goto(route);
      const heading = page.getByRole('heading', { level: 1 }).first();
      await expect(heading, `${route} at ${width}`).toBeVisible();
      await expect(heading, `${route} at ${width}: the page's own title`).toContainText(h1);
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect.soft(over, `${route} at ${width}: horizontal page overflow`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${OUT}/${name}_${width}.png`, fullPage: true });
    }
  }
  expect(errors, 'console errors').toEqual([]);
  await context.close();
});

test('fx13 · the sign-in lockout says what is recorded (no alert claim): an unknown e-mail is locked after repeated failures', async ({ page }) => {
  test.setTimeout(240_000);
  const email = `nobody-fx13-${Date.now()}@globalpool.example`;
  let locked = false;
  for (let attempt = 1; attempt <= 8 && !locked; attempt++) {
    await page.goto('/admin/login');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('Not-the-password-1!');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Authenticator code').fill('000000');
    const wrong = page.getByText('Email, password or code is incorrect');
    const lockedBox = page.getByText(/Sign-in locked/);
    await expect(wrong.or(lockedBox).first()).toBeVisible({ timeout: 20_000 });
    locked = await lockedBox.first().isVisible();
    if (!locked) {
      // the "incorrect" callout says what is recorded and that the minutes are the default
      await expect(page.getByText(/15 minutes by default/).first()).toBeVisible();
      await expect(page.getByText(/recorded in the audit log/).first()).toBeVisible();
    }
  }
  expect(locked, 'the account locks after repeated failures').toBe(true);
  await expect(page.getByText(/recorded in the audit log and nothing in the admin console was accessed/)).toBeVisible();
  await expect(page.getByText(/15 minutes by default/).first()).toBeVisible();
  await expect(page.getByText(/IT security (was|is|has)|notified automatically|alerted/i)).toHaveCount(0);
  await page.screenshot({ path: `${OUT}/login_locked_1440.png` });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: `${OUT}/login_locked_390.png` });
});
