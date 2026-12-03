/**
 * fx26 (re-verify webSkeptic#2) — every `#section` anchor of /design-system puts its heading within 120 px of the top of the
 * viewport (and not under the 64 px sticky header), also for the five LAZY sections whose placeholders above the target grow when
 * they mount:
 *  - the contents rail (>= 1280 px): every link, clicked in catalogue order on one page, and each of the five lazy ones on a fresh page;
 *  - a deep link `/design-system#id` at 1280 and at 390 px: every one of the 21 sections, fresh load each;
 *  - TALL viewports (7,000 and 12,000 px) where several lazy sections are inside the mount margin at once and mount together (a heading
 *    cannot reach the top of a window taller than the content below it: at 12,000 px that is allowed only at the document's end);
 *  - the pin lets go once the reader scrolls (it must not fight the wheel).
 * "Settled" = the page height and the heading position have not moved for 1.2 s; the measured offsets are printed as a table.
 *
 *   E2E_BASE_URL=http://localhost:3426 pnpm --filter @gp/web exec playwright test e2e/fx26-ds-anchors.spec.ts
 * Screenshots: FX26_SHOTS (default test-results/visual/fx26).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { type Page } from '@playwright/test';

import { expect, test } from './helpers/test';

const SHOTS = process.env.FX26_SHOTS ?? path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx26');
mkdirSync(SHOTS, { recursive: true });

const LAZY = ['motion', 'charts', 'game-components', 'user-components', 'admin-components'];
const HEADER = 64; // the sticky header of the catalogue layout
const LIMIT = 120; // webSkeptic#2: "heading within 120 px of the top"

/** Waits until the page height and the heading's viewport position stay put for 1.2 s; returns the heading's top (px). */
async function settledTop(page: Page, id: string): Promise<number> {
  const heading = page.locator(`#${id}-title`);
  await expect(heading).toBeAttached();
  let last = '';
  let stableSince = Date.now();
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const sample = await heading.evaluate((e) => ({
      top: Math.round(e.getBoundingClientRect().top * 10) / 10,
      h: document.documentElement.scrollHeight,
    }));
    const key = `${sample.top}|${sample.h}`;
    if (key !== last) {
      last = key;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 1200) {
      return sample.top;
    }
    await page.waitForTimeout(150);
  }
  throw new Error(`#${id}: the layout never settled (last ${last})`);
}

/** The ids the contents rail links to, in catalogue order (read from the page, so the spec cannot drift from DS_SECTIONS); each must be a real section. */
async function sectionIds(page: Page): Promise<string[]> {
  const ids = await page.locator('nav[aria-label="Sections"] a[href^="#"]').evaluateAll((as) => as.map((a) => (a.getAttribute('href') ?? '').slice(1)));
  expect(ids.length, 'the rail lists the catalogue sections').toBeGreaterThanOrEqual(21);
  for (const id of ids) await expect(page.locator(`section#${id}`), `#${id} exists`).toHaveCount(1);
  for (const id of LAZY) expect(ids, `${id} is in the rail`).toContain(id);
  return ids;
}

const rows: string[] = [];
function record(kind: string, id: string, top: number, atDocumentEnd = false) {
  const verdict = top >= HEADER && top <= LIMIT ? 'ok' : atDocumentEnd && top >= HEADER ? 'ok (document ends: cannot scroll further)' : 'OUT';
  rows.push(`${kind.padEnd(26)} ${id.padEnd(17)} top=${String(top).padStart(8)}  ${verdict}`);
}
test.afterAll(() => {
  if (rows.length) console.info(`\nfx26 DS anchors (heading top, px; want ${HEADER}..${LIMIT})\n${rows.join('\n')}`);
});

test.describe('design-system anchors', () => {
  test.describe.configure({ timeout: 420_000 });

  test('1280: the rail, clicked link by link in catalogue order on one page, lands every heading at 64..120 px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/design-system');
    const rail = page.getByRole('navigation', { name: 'Sections' });
    const IDS = await sectionIds(page);
    await expect(rail.getByRole('link')).toHaveCount(IDS.length);
    for (const id of IDS) {
      await rail.locator(`a[href="#${id}"]`).click();
      const top = await settledTop(page, id);
      record('rail, one page', id, top);
      expect.soft(top, `#${id} heading top after a rail click`).toBeGreaterThanOrEqual(HEADER);
      expect.soft(top, `#${id} heading top after a rail click`).toBeLessThanOrEqual(LIMIT);
    }
  });

  test('1280: each lazy section reached from the rail on a FRESH page (everything above it is still a placeholder)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const id of LAZY) {
      await page.goto('/design-system');
      await page.getByRole('navigation', { name: 'Sections' }).locator(`a[href="#${id}"]`).click();
      const top = await settledTop(page, id);
      record('rail, fresh page', id, top);
      expect.soft(top, `#${id} heading top after a rail click on a fresh page`).toBeGreaterThanOrEqual(HEADER);
      expect.soft(top, `#${id} heading top after a rail click on a fresh page`).toBeLessThanOrEqual(LIMIT);
    }
  });

  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ] as const) {
    test(`${width}: a deep link /design-system#id lands every one of the 21 headings at 64..120 px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/design-system');
      const IDS = await sectionIds(page);
      for (const id of IDS) {
        await page.goto(`/design-system#${id}`);
        const top = await settledTop(page, id);
        record(`hash load ${width}`, id, top);
        expect.soft(top, `#${id} heading top after loading /design-system#${id} at ${width}`).toBeGreaterThanOrEqual(HEADER);
        expect.soft(top, `#${id} heading top after loading /design-system#${id} at ${width}`).toBeLessThanOrEqual(LIMIT);
      }
    });
  }

  // A tall window mounts many lazy sections at once (every one inside the 1,200 px margin), so several bodies change the page height in the
  // same frame. A heading can only reach the top of a viewport that is SHORTER than the content below it: in a 12,000 px window the last
  // sections end the document first (the browser stops scrolling at the document end), which is not a defect of the anchor — the old
  // code gave the identical 543.7 / 2,624.7 there. So the strict range applies where the document is long enough, and where it is not the
  // page must be at its very end with the heading still under the sticky header.
  for (const height of [7_000, 12_000]) {
    test(`1280 x ${height.toLocaleString('en-US')}: with several lazy sections inside the mount margin at once, the deep links still land at 64..120 px (or the document ends)`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height });
      for (const id of LAZY) {
        await page.goto(`/design-system#${id}`);
        const top = await settledTop(page, id);
        const atEnd = await page.evaluate(() => Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1);
        record(`hash load 1280x${height}`, id, top, atEnd);
        const ready = await page.locator('[data-deferred="ready"]').count();
        expect.soft(top, `#${id} heading top in a ${height} px viewport`).toBeGreaterThanOrEqual(HEADER);
        if (height === 7_000) expect.soft(top, `#${id} heading top in a 7,000 px viewport (the content below it is taller than the window)`).toBeLessThanOrEqual(LIMIT);
        else if (top > LIMIT) expect.soft(atEnd, `#${id} sits at ${top} px in a 12,000 px window: allowed only because the document ends there`).toBe(true);
        expect.soft(ready, `sections mounted at once in a ${height} px viewport`).toBeGreaterThanOrEqual(2);
      }
    });
  }

  test('the pin lets go when the reader scrolls: a wheel after the anchor moves the page and nothing pulls it back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/design-system#motion');
    const before = await settledTop(page, 'motion');
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 2500);
    await page.waitForTimeout(2500); // the lazy sections near the new position mount and grow; the pin is released, so they must not pull the page back
    const after = await page.locator('#motion-title').evaluate((e) => e.getBoundingClientRect().top);
    expect(before).toBeGreaterThanOrEqual(HEADER);
    expect(after).toBeLessThan(-1500);
  });

  test('screenshots: the lazy admin section by deep link at 1280 and 390, and a rail click at 1280', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/design-system#admin-components');
    await settledTop(page, 'admin-components');
    await page.screenshot({ path: path.join(SHOTS, 'ds-anchor-admin-components-1280.png') });
    await page.goto('/design-system');
    await page.getByRole('navigation', { name: 'Sections' }).locator('a[href="#charts"]').click();
    await settledTop(page, 'charts');
    await page.screenshot({ path: path.join(SHOTS, 'ds-anchor-charts-rail-1280.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/design-system#game-components');
    await settledTop(page, 'game-components');
    await page.screenshot({ path: path.join(SHOTS, 'ds-anchor-game-components-390.png') });
  });
});
