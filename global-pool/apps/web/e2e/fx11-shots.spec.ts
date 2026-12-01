/**
 * fx11 scratch: screenshots (1440 + 390) of every admin page whose copy fx11 changed, plus overflow + console checks.
 * Not committed (deleted by fx11 at the end). Run with the E2E_* env of the fx11 stack, one file at a time.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { admin, adminCode } from './integration/_journey';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../test-results/visual/fx11');
mkdirSync(OUT, { recursive: true });

const PAGES: [string, string][] = [
  ['games_list', '/admin/games'],
  ['games_config', '/admin/games/config?game=pool-dice'],
  ['games_config_twentyone', '/admin/games/config?game=twenty-one'],
  ['games_status', '/admin/games/status'],
  ['games_stats', '/admin/games/stats'],
  ['games_rounds', '/admin/games/rounds'],
  ['games_history', '/admin/games/history'],
  ['games_pflogs', '/admin/games/pf-logs'],
  ['chain_networks', '/admin/blockchain/networks'],
  ['chain_addresses', '/admin/blockchain/addresses'],
  ['chain_events', '/admin/blockchain/events'],
  ['chain_transactions', '/admin/blockchain/transactions'],
  ['chain_failed', '/admin/blockchain/failed'],
  ['chain_gas', '/admin/blockchain/gas'],
  ['compliance_geo', '/admin/compliance/restricted-countries'],
  ['system_security', '/admin/system/security'],
  ['system_config', '/admin/system/config'],
  ['approvals', '/admin/approvals'],
  ['permissions', '/admin/permissions'],
];

for (const [vp, size] of [
  ['1440', { width: 1440, height: 1000 }],
  ['390', { width: 390, height: 844 }],
] as const) {
  test(`fx11 shots @${vp}`, async ({ browser }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console ${m.text().slice(0, 200)}`);
    });
    await page.goto('/admin/login');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.screenshot({ path: path.join(OUT, `login_${vp}.png`), fullPage: true });
    const a = admin('s.iyer');
    await page.getByLabel('Work email').fill(a.email);
    await page.getByLabel('Password', { exact: true }).fill(a.password);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
    await page.waitForTimeout(1500); // dev server: let the page hydrate before typing the code
    await page.getByLabel('Authenticator code').fill(await adminCode(a));
    if (!/\/admin$/.test(page.url())) {
      await page.getByRole('button', { name: 'Verify and sign in' }).click().catch(() => undefined);
    }
    await expect(page).toHaveURL(/\/admin$/, { timeout: 60_000 });
    const report: string[] = [];
    for (const [name, url] of PAGES) {
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 40_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.waitForTimeout(600);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      report.push(`${name}: overflow ${overflow}px`);
      await page.screenshot({ path: path.join(OUT, `${name}_${vp}.png`), fullPage: true });
    }
    // dialogs
    await page.goto('/admin/compliance/restricted-countries');
    await page.getByRole('button', { name: 'Propose change' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Country (ISO code)').fill('PT');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, `geo_dialog_${vp}.png`) });
    await dialog.getByLabel('Country (ISO code)').fill('NZ');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `geo_dialog_nz_${vp}.png`) });
    await page.keyboard.press('Escape');

    await page.goto('/admin/blockchain/addresses');
    await page.getByRole('button', { name: 'Export address book' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `chain_export_dialog_${vp}.png`) });
    await page.keyboard.press('Escape');

    await page.goto('/admin/system/config');
    await page.getByRole('button', { name: 'Request a change' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `system_maintenance_dialog_${vp}.png`) });
    await page.keyboard.press('Escape');

    console.log(report.join('\n'));
    console.log(`console/page errors: ${errors.length}\n${errors.slice(0, 12).join('\n')}`);
    await ctx.close();
  });
}

export type _P = Page;
