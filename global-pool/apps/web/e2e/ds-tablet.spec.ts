/**
 * ds-tablet — browser proof for DS-07 / DS-08 / CMP-11 / CMP-15 / CMP-16 / CMP-17 (the /design-system catalogue) and MOB-12
 * (the tablet 768 behaviour sheet) against a running web + API. Nothing here writes to the database.
 *
 *   E2E_BASE_URL=http://localhost:3151 E2E_API_URL=http://localhost:4251 \
 *     pnpm --filter @gp/web exec playwright test e2e/ds-tablet.spec.ts
 *
 * Screenshots (1440 + 390 + 768 of every catalogue section, 768 of the tablet shell) go to
 * apps/web/test-results/visual/ds-tablet/.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { classifyLayout, classifyTabletNav, layoutProbe, navProbe } from '../scripts/lib/tablet-checks.mjs';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'visual', 'ds-tablet');
mkdirSync(SHOTS, { recursive: true });

const SECTIONS = [
  'motion',
  'dataviz',
  'charts',
  'game-components',
  'user-components',
  'admin-components',
  'tablet',
] as const;

async function ageGate(page: Page) {
  const base = test.info().project.use.baseURL ?? 'http://localhost:3000';
  await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: base }]);
}

async function noHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'page scrolls sideways').toBeLessThanOrEqual(0);
}

test.describe('design system — new catalogue sections', () => {
  for (const [w, h] of [
    [1440, 1000],
    [768, 1024],
    [390, 844],
  ] as const) {
    test(`renders every section at ${w}px without horizontal overflow and screenshots it`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto('/design-system');
      // element screenshots are taken after scrolling the section into view: unpin the catalogue's sticky header and
      // contents rail so they do not paint over the middle of the captured section (screenshot artefact only).
      await page.addStyleTag({ content: 'header.sticky, aside.sticky { position: static !important; }' });
      for (const id of SECTIONS) {
        const section = page.locator(`#${id}`);
        await expect(section, id).toBeVisible();
        await section.scrollIntoViewIfNeeded();
        await section.screenshot({ path: path.join(SHOTS, `${id}_${w}.png`), animations: 'disabled' }).catch(() => undefined);
      }
      await noHorizontalScroll(page);
      expect(errors).toEqual([]);
    });
  }

  test('DS-07: durations come from the tokens, the reduced-motion preview switches every storyboard to its fallback', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/design-system');
    const motion = page.locator('#motion');
    await expect(motion.getByTestId('duration-table').locator('tbody tr')).toHaveCount(13);
    await expect(motion.getByTestId('easing-cards').locator('li')).toHaveCount(6);
    await expect(motion.locator('[data-testid^="storyboard-"]')).toHaveCount(8);
    // the e2e browser runs with reducedMotion: 'reduce' (playwright.config) → the OS setting is honoured
    await expect(motion.getByTestId('reduced-state')).toContainText('reduced-motion mode');
    const pool = motion.getByTestId('storyboard-pool-tick');
    await pool.getByRole('button', { name: 'Show settled state' }).click();
    await expect(pool.getByTestId('tick-value').last()).toHaveText('186,400.00');
    // pool value at keyframe 0 is the starting total, the last keyframe is the settled total
    await expect(pool.getByTestId('tick-value').first()).toHaveText('186,390.00');
    await expect(pool.getByTestId('tick-value').nth(3)).toHaveText('186,400.00');
  });

  test('DS-07: with motion allowed, Replay animates the tick-up and ends on the settled total', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto('/design-system');
    const motion = page.locator('#motion');
    await expect(motion.getByTestId('reduced-state')).toContainText('animating normally');
    const pool = motion.getByTestId('storyboard-pool-tick');
    await pool.getByRole('button', { name: 'Replay' }).click();
    const live = pool.getByTestId('tick-value').last();
    await expect.poll(async () => (await live.textContent()) !== '186,400.00', { timeout: 2000 }).toBe(true); // it moved (rolling)
    await expect(live).toHaveText('186,400.00', { timeout: 5000 }); // …and settled exactly on the confirmed total
    // the switch turns the preview on for every storyboard
    await motion.getByRole('switch', { name: 'Preview reduced motion' }).click();
    await expect(motion.getByTestId('reduced-state')).toContainText('reduced-motion mode');
    await ctx.close();
  });

  test('CMP-11: legend toggles hide a series without repainting the others; keyboard moves bar to bar and shows the tooltip; table view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/design-system');
    const card = page.locator('#charts').locator('[data-slot="chart-card"]', { hasText: 'Deposits by network' }).first();
    const bars = card.locator('[data-slot="bar-chart"]');
    await expect(bars.locator('[data-segment="arbitrum"]')).toHaveCount(14);
    const colourBefore = await bars.locator('[data-segment="bnb"]').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    await card.getByRole('button', { name: 'Arbitrum' }).click();
    await expect(card.getByRole('button', { name: 'Arbitrum' })).toHaveAttribute('aria-pressed', 'false');
    await expect(bars.locator('[data-segment="arbitrum"]')).toHaveCount(0);
    const colourAfter = await bars.locator('[data-segment="bnb"]').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(colourAfter, 'hiding a network never repaints the others').toBe(colourBefore);
    await card.getByRole('button', { name: 'Arbitrum' }).click();

    const first = bars.getByRole('button').first();
    await first.focus();
    await page.keyboard.press('ArrowRight');
    await expect(card.getByRole('status').filter({ hasText: 'Total' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card.getByRole('status').filter({ hasText: 'Total' })).toHaveCount(0);

    await card.getByRole('button', { name: 'View as table' }).click();
    await expect(card.getByTestId('chart-table-view')).toBeVisible();
    await expect(card.getByTestId('chart-table-view').locator('tbody tr')).toHaveCount(14);
    await expect(card.getByRole('button', { name: 'View as chart' })).toBeVisible();
  });

  test('CMP-11: the five chart states of Line-Area (loading never flashes over data; error offers retry)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/design-system');
    const charts = page.locator('#charts');
    const group = charts.getByRole('group', { name: 'Chart state' });
    await group.getByRole('button', { name: 'Updating' }).click();
    await expect(charts.getByRole('status').filter({ hasText: 'Updating' })).toBeVisible();
    await group.getByRole('button', { name: 'loading' }).click();
    await expect(charts.getByRole('status', { name: 'Loading chart' })).toBeVisible();
    await group.getByRole('button', { name: 'empty' }).click();
    await expect(charts.getByText('No settled rounds in this range')).toBeVisible();
    await group.getByRole('button', { name: 'error' }).click();
    await expect(charts.getByText('Your balance, entries and rounds are not affected.')).toBeVisible();
    await charts.getByRole('button', { name: 'Try again' }).click();
    await expect(charts.getByText('Closing pool per daily round').first()).toBeVisible();
  });

  test('CMP-15: the verifier is computed — Verified matches, Failed shows the real mismatch', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/design-system');
    const games = page.locator('#game-components');
    await expect(games.locator('[data-slot="pf-verifier"][data-state="verified"]')).toContainText('Verified — this round was fair');
    await expect(games.locator('[data-slot="pf-verifier"][data-state="failed"]')).toContainText('Verification failed');
    await expect(games.locator('[data-slot="pf-verifier"][data-state="failed"]')).toContainText('mismatch');
    await expect(games.locator('[data-slot="odds-display"][data-state="out-of-range"]')).toContainText('above the maximum of 98.00%');
    await expect(games.getByText('no cash value').first()).toBeVisible();
  });

  test('CMP-17: admin specimens expose no edit/payout controls; the confirm dialog needs a reason + code', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/design-system');
    const admin = page.locator('#admin-components');
    await expect(admin.getByRole('button', { name: /edit|delete|override|winner|adjust|payout/i })).toHaveCount(0);
    await expect(admin.locator('[data-slot="confirm-reason"][data-state="default"]').getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await expect(admin.locator('[data-slot="confirm-reason"][data-state="ready"]').getByRole('button', { name: 'Submit for approval' })).toBeEnabled();
    await expect(admin.locator('[data-slot="audit-row"][data-state="chain-alert"]')).toContainText('Chain break');
  });
});

test.describe('MOB-12 — tablet 768', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('the pinned-column table: key column stays pinned with an edge + shadow after scrolling; chevron + keyboard-reachable scroller', async ({ page }) => {
    await page.goto('/design-system');
    const box = page.getByTestId('pinned-demo');
    await box.scrollIntoViewIfNeeded();
    await expect(box).toHaveAttribute('data-overflow', '');
    await expect(box).toHaveAttribute('role', 'region');
    await expect(box).toHaveAttribute('tabindex', '0');
    const first = box.locator('tbody tr').first().locator('td').first();
    expect(await first.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    const before = (await first.boundingBox())!.x;
    await expect(box).not.toHaveAttribute('data-scrolled', '');
    // the chevron button is the pointer affordance; the region itself scrolls with the keyboard
    await box.getByRole('button', { name: 'Show more columns', includeHidden: true }).click({ force: true });
    await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
    await expect(box).toHaveAttribute('data-scrolled', '');
    const after = (await first.boundingBox())!.x;
    expect(Math.abs(after - before), 'the first column did not move').toBeLessThanOrEqual(1);
    expect(await first.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
    // keyboard users reach the hidden columns too: the focused region scrolls with the arrow keys (ArrowLeft goes back)
    await box.focus();
    const scrolled = await box.evaluate((el) => el.scrollLeft);
    for (let i = 0; i < 30; i += 1) await page.keyboard.press('ArrowLeft');
    await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBeLessThan(scrolled);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await noHorizontalScroll(page);
  });

  test('every shell page uses the tablet shell: no persistent sidebar, no bottom tab bar, 64 px top bar, 44 px burger, drawer opens and closes on Esc', async ({ page }) => {
    await ageGate(page);
    for (const url of ['/', '/pool', '/wallet']) {
      await page.goto(url);
      await expect(page.locator('header').first()).toBeVisible();
      const info = await page.evaluate(navProbe, false);
      expect(classifyTabletNav(info, { width: 768 }), url).toEqual([]);
      expect(info.burgerSize, url).toEqual([44, 44]);
    }
    await page.goto('/');
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    const box = (await drawer.boundingBox())!;
    expect(box.x, 'drawer enters from the left edge').toBeLessThanOrEqual(1);
    expect(box.width, 'drawer is the 240 px expanded sidebar (plus its scrim)').toBeLessThan(768);
    await page.screenshot({ path: path.join(SHOTS, 'tablet-drawer-open_768.png') });
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, 'tablet-drawer-closed_768.png') });
  });

  test('tables that were clipped at 768 now scroll inside their card (/networks, /pool/history) and nothing is outside the viewport', async ({ page }) => {
    await ageGate(page);
    for (const url of ['/networks', '/pool/history', '/pool/prizes', '/vip']) {
      await page.goto(url);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.waitForTimeout(800);
      const raw = await page.evaluate(layoutProbe);
      const { problems } = classifyLayout(raw, { url });
      expect(problems, `${url}: ${problems.join(' · ')}`).toEqual([]);
      await noHorizontalScroll(page);
      await page.screenshot({ path: path.join(SHOTS, `table_${url.replace(/\W+/g, '_')}_768.png`), fullPage: true });
    }
    // /networks: the fee column is reachable (scrolls inside its card) rather than cut off
    await page.goto('/networks');
    const table = page.getByTestId('network-table');
    await expect(table.getByRole('columnheader', { name: 'Withdrawal fee' })).toBeAttached();
    const cardRight = (await table.boundingBox())!.x + (await table.boundingBox())!.width;
    expect(cardRight).toBeLessThanOrEqual(768);
    expect(await table.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto');
  });

  test('the cookie banner keeps a readable text column (stacked below 1024, buttons in a row)', async ({ page }) => {
    await page.goto('/about');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    const text = banner.locator('p').first();
    const w = (await text.boundingBox())!.width;
    expect(w, 'the paragraph has at least 400 px').toBeGreaterThanOrEqual(400);
    const btns = banner.getByRole('button');
    await expect(btns).toHaveCount(3);
    const ys = await btns.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(ys).size, 'the three buttons share one row').toBe(1);
    await page.screenshot({ path: path.join(SHOTS, 'cookie-banner_768.png') });
  });

  test('a modal stays centred at its desktop width and pins its footer (cookie preferences)', async ({ page }) => {
    await page.goto('/about');
    await page.getByTestId('cookie-banner').getByRole('button', { name: 'Preferences' }).click();
    const dialog = page.getByTestId('cookie-preferences');
    await expect(dialog).toBeVisible();
    const b = (await dialog.boundingBox())!;
    expect(b.width).toBeLessThanOrEqual(704);
    expect(b.width).toBeGreaterThanOrEqual(400);
    expect(Math.abs(b.x - (768 - (b.x + b.width))), 'centred horizontally').toBeLessThanOrEqual(2);
    await expect(dialog.getByRole('button').last(), 'the footer actions stay inside the viewport').toBeInViewport();
    await page.screenshot({ path: path.join(SHOTS, 'modal-centred_768.png') });
  });
});

test.describe('MOB-12 — phones keep their own patterns', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('390: bottom tab bar, no persistent sidebar, the tablet nav rules are not asserted', async ({ page }) => {
    await ageGate(page);
    await page.goto('/');
    const info = await page.evaluate(navProbe, false);
    expect(info.tabBarVisible).toBe(true);
    expect(info.sidebarVisible).toBe(false);
    expect(classifyTabletNav(info, { width: 390 })).toEqual([]);
  });
});
