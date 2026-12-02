/**
 * fx21 / ds#1 + ds#10 — the focus ring that Tailwind v4 silently dropped.
 *
 * `outline-none` + `focus-visible:outline-2` computed to `outline: <colour> none 2px` (no ring is ever drawn) on chart legend
 * items, bars, donut chips, the Replay tracks, the chart / timeline state tabs, the line-chart slider, the age-gate radio and the
 * game tile. This spec tabs to each of them in a REAL browser and asserts that `:focus-visible` matches, `outline-style` is not
 * `none` and the width is not 0; for two of them it also takes a before / after picture and requires the pixels to change.
 *
 *   E2E_BASE_URL=http://localhost:3312 pnpm --filter @gp/web exec playwright test e2e/fx21-focus-ring.spec.ts --output /tmp/gp-fx21/pw-out
 *
 * Nothing here needs the API or writes to a database.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

/** The heavy catalogue sections mount lazily: scroll to the section and wait for its body (absent on a build without lazy sections). */
async function open(page: Page, id: string) {
  const section = page.locator(`#${id}`);
  await section.scrollIntoViewIfNeeded();
  const body = section.locator('[data-deferred]').first();
  if (await body.count()) await expect(body).toHaveAttribute('data-deferred', 'ready');
}

interface Ring {
  focusVisible: boolean;
  style: string;
  width: number;
}

/** Focus the element the way a keyboard user does (a key press first, so :focus-visible applies) and read its outline. */
async function ringAfterKeyboardFocus(page: Page, el: Locator): Promise<Ring> {
  await el.scrollIntoViewIfNeeded();
  await page.keyboard.press('Shift');
  await el.focus();
  return el.evaluate((e) => {
    const cs = getComputedStyle(e);
    return { focusVisible: e.matches(':focus-visible'), style: cs.outlineStyle, width: Number(cs.outlineWidth.replace('px', '')) };
  });
}

async function expectRing(page: Page, name: string, el: Locator) {
  const ring = await ringAfterKeyboardFocus(page, el);
  expect(ring.focusVisible, `${name}: :focus-visible matches`).toBe(true);
  expect(ring.style, `${name}: outline-style is not none (was "none" before the fix)`).not.toBe('none');
  expect(ring.width, `${name}: outline width`).toBeGreaterThan(0);
}

test.describe('ds#1 a visible focus ring on the chart controls (real browser)', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('legend item, bar, donut chip, line-chart slider, chart state tab and timeline tab draw an outline when keyboard-focused', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const charts = page.locator('#charts');

    const deposits = charts.locator('[data-slot="chart-card"]', { hasText: 'Deposits by network' }).first();
    await expectRing(page, 'legend item', deposits.getByRole('button', { name: 'BNB Chain' }));
    await expectRing(page, 'bar', deposits.locator('[data-slot="bar-chart"] button').first());
    await expectRing(page, 'donut chip', charts.locator('[data-slot="donut-chart"]').getByRole('button', { name: '1st prize' }).first());
    await expectRing(page, 'line-chart slider (home/pool-chart.tsx)', charts.getByRole('slider').first());
    await expectRing(page, 'chart state tab', charts.getByRole('group', { name: 'Chart state' }).getByRole('button', { name: 'Updating' }));
    await expectRing(page, 'timeline status tab', charts.getByRole('group', { name: 'Timeline status' }).getByRole('button', { name: 'open' }));
  });

  test('the Replay track of the easing cards draws an outline when keyboard-focused', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'motion');
    await expectRing(page, 'EaseTrack replay', page.locator('#motion').getByRole('button', { name: /^Replay the .* easing$/ }).first());
  });

  test('the game tile (a link) keeps both its brand border and a drawn outline on keyboard focus', async ({ page }) => {
    await page.goto('/design-system');
    const tile = page.locator('#games a[href]').first();
    await expect(tile).toBeVisible();
    await expectRing(page, 'game tile', tile);
  });

  test('before / after: focusing a legend item and a state tab changes pixels (0 pixels changed before the fix)', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const charts = page.locator('#charts');
    const targets: [string, Locator][] = [
      ['legend item', charts.locator('[data-slot="chart-card"]', { hasText: 'Deposits by network' }).first().getByRole('button', { name: 'Arbitrum' })],
      ['chart state tab', charts.getByRole('group', { name: 'Chart state' }).getByRole('button', { name: 'Updating' })],
    ];
    for (const [name, el] of targets) {
      await el.scrollIntoViewIfNeeded();
      await el.evaluate((e) => (e as HTMLElement).blur());
      await page.mouse.move(0, 0);
      const box = (await el.boundingBox())!;
      const clip = { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 16 };
      const before = await page.screenshot({ clip, animations: 'disabled' });
      await ringAfterKeyboardFocus(page, el);
      const after = await page.screenshot({ clip, animations: 'disabled' });
      expect(Buffer.compare(before, after), `${name}: the picture changes when it is focused`).not.toBe(0);
    }
  });
});

test.describe('ds#1 the check itself catches the original bug', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('putting `outline-none` back on a legend item (the old class string) makes the computed outline-style "none"', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const item = page.locator('#charts [data-slot="chart-card"]', { hasText: 'Deposits by network' }).first().getByRole('button', { name: 'BNB Chain' });
    await item.scrollIntoViewIfNeeded();
    const fixed = await ringAfterKeyboardFocus(page, item);
    expect(fixed.style).toBe('solid');
    await item.evaluate((e) => e.classList.add('outline-none')); // the pre-fix class string: outline-none + focus-visible:outline-2
    const broken = await ringAfterKeyboardFocus(page, item);
    expect(broken.focusVisible).toBe(true);
    expect(broken.style, 'Tailwind v4: outline-none wins, the 2px width has no style to draw with').toBe('none');
  });
});

test.describe('ds#1 the age-gate radio (compliance/age-gate.tsx)', () => {
  test('the radio of the age question draws an outline on keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    const radio = page.getByRole('radio').first();
    await expect(radio).toBeVisible({ timeout: 30_000 });
    await expectRing(page, 'age-gate radio', radio);
  });
});
