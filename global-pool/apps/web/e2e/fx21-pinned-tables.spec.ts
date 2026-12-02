/**
 * fx21 / ds#6, ds#8, ds#18 — pinned-column tables in a real browser (needs the web build in API-data mode and the API):
 *  - at 768 the pinned header cell paints what its row paints (/vip "BENEFIT", /pool/prizes, /networks): the effective fill of
 *    the first header cell equals that of its neighbour (ancestor backgrounds composited, so a translucent row fill counts);
 *  - a colspan cell (the "Same for every tier" group row, the prizes footer label) is not sticky;
 *  - the two /pool/prizes scrollers have different accessible names;
 *  - at 390 /pool/prizes shows cards, no table, and the page does not scroll sideways.
 *
 *   E2E_BASE_URL=http://localhost:3312 pnpm --filter @gp/web exec playwright test e2e/fx21-pinned-tables.spec.ts --output /tmp/gp-fx21/pw-out
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

const SHOTS = process.env.FX21_SHOTS ?? path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx21');
mkdirSync(SHOTS, { recursive: true });

async function ageGate(page: Page) {
  const base = test.info().project.use.baseURL ?? 'http://localhost:3000';
  await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: base }]);
}

/** The colour a person SEES behind an element: its ancestors' backgrounds composited bottom → top on a canvas pixel. */
async function seenFill(el: Locator): Promise<[number, number, number]> {
  return el.evaluate((node) => {
    const chain: Element[] = [];
    for (let e: Element | null = node; e; e = e.parentElement) chain.unshift(e);
    const cv = document.createElement('canvas');
    cv.width = 1;
    cv.height = 1;
    const cx = cv.getContext('2d', { willReadFrequently: true })!;
    cx.fillStyle = '#000000';
    cx.fillRect(0, 0, 1, 1);
    for (const e of chain) {
      const c = getComputedStyle(e).backgroundColor;
      if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') continue;
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
    }
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!] as [number, number, number];
  });
}

const close = (a: number[], b: number[], tol = 2) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

async function scrollRight(box: Locator, px = 220) {
  await box.evaluate((e, x) => e.scrollTo({ left: x }), px);
  await expect(box).toHaveAttribute('data-scrolled', '');
}

test.describe('ds#6 pinned header / footer fills at 768', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('/vip: the BENEFIT header cell is the same colour as the tier header cells; the group row is not sticky', async ({ page }) => {
    await ageGate(page);
    await page.goto('/vip');
    const container = page.getByTestId('comparison').locator('[data-slot="table-container"]');
    await container.scrollIntoViewIfNeeded();
    await expect(container).toHaveAttribute('data-overflow', '');
    await scrollRight(container);
    const head = container.locator('thead tr').first().locator('th');
    const benefit = head.first();
    const tier = head.nth(1);
    expect(await benefit.evaluate((e) => getComputedStyle(e).position), 'the key header cell is pinned').toBe('sticky');
    const a = await seenFill(benefit);
    const b = await seenFill(tier);
    expect(close(a, b), `BENEFIT ${a.join(',')} vs first tier header ${b.join(',')} (was 30,33,33 vs 43,47,48)`).toBe(true);
    // a body row key cell keeps its fill too
    const row = container.locator('tbody tr').first();
    expect(close(await seenFill(row.locator('th').first()), await seenFill(row.locator('td').first())), 'body key cell').toBe(true);
    // the "Same for every tier" row has a colspan: it must not be sticky (it was clipped to "R EVERY TIER")
    const group = container.locator('th[colspan]').first();
    await expect(group).toContainText('Same for every tier');
    expect(await group.evaluate((e) => getComputedStyle(e).position), 'the colspan cell scrolls with the table').not.toBe('sticky');
    // …but its LABEL stays at the left edge of the scroller, whole ("FOR EVERY TIER", not "R EVERY TIER")
    const label = group.locator('> *').first();
    const [lb, cb] = await Promise.all([label.boundingBox(), container.boundingBox()]);
    expect(lb!.x, 'the group label is not scrolled out of the card').toBeGreaterThanOrEqual(cb!.x);
    expect(lb!.x + lb!.width, 'and fits inside it').toBeLessThanOrEqual(cb!.x + cb!.width);
    expect(await label.evaluate((e) => getComputedStyle(e).position)).toBe('sticky');
    await container.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'vip_768_scrolled.png'), fullPage: false });
  });

  test('/pool/prizes: header cells match their rows, the colspan footer label is not sticky, the two scrollers are named differently', async ({ page }) => {
    await ageGate(page);
    await page.goto('/pool/prizes');
    const tiers = page.locator('section', { has: page.locator('#tiers-title') }).locator('[data-slot="table-container"]');
    await expect(tiers).toBeVisible({ timeout: 30_000 });
    await tiers.scrollIntoViewIfNeeded();
    await expect(tiers).toHaveAttribute('data-overflow', '');
    await scrollRight(tiers, 160);

    const headFirst = tiers.locator('thead th').first();
    const headSecond = tiers.locator('thead th').nth(1);
    const a = await seenFill(headFirst);
    const b = await seenFill(headSecond);
    expect(close(a, b), `tiers header ${a.join(',')} vs ${b.join(',')} (was 35,39,39 vs 43,47,48)`).toBe(true);
    // footer: the first cell has colspan 3 → not pinned (its label scrolls with the table); the cells next to it keep the card fill
    const foot = tiers.locator('tfoot td').first();
    expect(await foot.evaluate((e) => getComputedStyle(e).position)).not.toBe('sticky');
    expect(close(await seenFill(foot), await seenFill(tiers.locator('tfoot td').last())), 'footer cells share one fill').toBe(true);

    // two scrollers, two names
    const names = await page.locator('[data-slot="table-container"][role="region"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect(names).toContain('Prize tiers (scrolls sideways)');
    expect(names).toContain('Recent rounds (scrolls sideways)');
    expect(new Set(names).size, 'no two scrollers share a name').toBe(names.length);
    await expect(page.getByRole('region', { name: 'Prize tiers (scrolls sideways)' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Recent rounds (scrolls sideways)' })).toBeVisible();

    const recent = page.getByRole('region', { name: 'Recent rounds (scrolls sideways)' });
    await recent.scrollIntoViewIfNeeded();
    await scrollRight(recent, 160);
    const r1 = await seenFill(recent.locator('thead th').first());
    const r2 = await seenFill(recent.locator('thead th').nth(1));
    expect(close(r1, r2), `recent rounds header ${r1.join(',')} vs ${r2.join(',')}`).toBe(true);
    await tiers.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'prizes_768_scrolled.png') });
    await recent.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'prizes_768_recent_scrolled.png') });
  });

  test('/networks: an opaque bg-bg-secondary header keeps its colour behind the pinned cell', async ({ page }) => {
    await ageGate(page);
    await page.goto('/networks');
    const table = page.getByTestId('network-table');
    await expect(table).toBeVisible({ timeout: 30_000 });
    const head = table.locator('thead th');
    const a = await seenFill(head.first());
    const b = await seenFill(head.nth(1));
    expect(close(a, b), `networks header ${a.join(',')} vs ${b.join(',')}`).toBe(true);
  });
});

test.describe('ds#18 /pool/prizes at 390: cards, not tables', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('no sideways scroll, no table, one card per tier + total and one per recent round', async ({ page }) => {
    await ageGate(page);
    await page.goto('/pool/prizes');
    const tierCards = page.getByTestId('prize-tier-cards');
    await expect(tierCards).toBeVisible({ timeout: 30_000 });
    await expect(tierCards.locator('> li')).toHaveCount(5); // 1st · 2nd · 3rd · runner-up + "Whole pool is paid out"
    await expect(tierCards).toContainText('Share of pool');
    await expect(tierCards).toContainText('Chance per entry');
    await expect(tierCards).toContainText('Whole pool is paid out · 13 prizes');
    const past = page.getByTestId('past-round-cards');
    await expect(past).toBeVisible();
    expect(await past.locator('> li').count()).toBeGreaterThan(0);
    // the tables of 768+ are not displayed (and so not read twice by a screen reader)
    expect(await page.locator('main table:visible').count(), 'no visible table at 390').toBe(0);
    // nothing makes the page scroll sideways, and no card pokes out of the viewport
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const wide = await page.locator('[data-testid="prize-tier-cards"] > li, [data-testid="past-round-cards"] > li').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).length);
    expect(wide).toBe(0);
    // the cancelled round (if the page lists one) says what happens to the stakes
    const cancelled = past.locator('li', { hasText: 'cancelled' });
    if (await cancelled.count()) await expect(cancelled.first()).toContainText('stakes refunded to Owed');
    await page.screenshot({ path: path.join(SHOTS, 'prizes_390.png'), fullPage: true });
  });
});
