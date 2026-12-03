/**
 * fx21 / ds#0, ds#3, ds#9, ds#10 — browser proof for the CMP-11 chart specimens:
 *  - every semicircle Gauge keeps its value arc ON the track (bounding boxes, f = 0.2 · 0.6 · 0.81 · 0.9997 + the three states)
 *    and its SLO label inside the gauge (it started at x = 218.7 of a 220-wide viewBox and was clipped);
 *  - no SVG text of a chart is rendered below 10 px at 390 and 768 (the multiplier curve axis was 5.6 px on a phone, 18.9 px on
 *    a wide card);
 *  - the "Platform fees per round" chart shows the label "Stakes refunded · fee kept" for round #1,245, its tooltip has the
 *    value row and the Status row, and the table view lists the retained fee.
 *
 *   E2E_BASE_URL=http://localhost:3312 pnpm --filter @gp/web exec playwright test e2e/fx21-ds-geometry.spec.ts --output /tmp/gp-fx21/pw-out
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

const SHOTS = process.env.FX21_SHOTS ?? path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx21');
mkdirSync(SHOTS, { recursive: true });

async function open(page: Page, id: string) {
  const section = page.locator(`#${id}`);
  await section.scrollIntoViewIfNeeded();
  const body = section.locator('[data-deferred]').first();
  if (await body.count()) await expect(body).toHaveAttribute('data-deferred', 'ready');
}

interface GaugeBoxes {
  label: string;
  track: { x: number; y: number; width: number; height: number };
  value: { x: number; y: number; width: number; height: number } | null;
  svgRect: { left: number; top: number; right: number; bottom: number };
  valueRect: { left: number; top: number; right: number; bottom: number } | null;
  sloRect: { left: number; top: number; right: number; bottom: number } | null;
  box: { left: number; top: number; right: number; bottom: number };
}

test.describe('ds#0 Gauge geometry in a real browser', () => {
  for (const w of [1440, 768, 390]) {
    test(`at ${w}px every gauge's value arc lies inside its track and its SLO label inside the gauge`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 1000 });
      await page.goto('/design-system');
      await open(page, 'charts');
      const gauges = page.locator('#charts [data-slot="gauge"]');
      await expect(gauges).toHaveCount(7); // 3 states + 4 scale positions (20 · 60 · 81 · 99.97 on a 0 – 100 scale)
      await gauges.first().scrollIntoViewIfNeeded();

      const boxes = await gauges.evaluateAll((els) =>
        els.map((g): GaugeBoxes => {
          const rect = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
          const svg = g.querySelector('svg')!;
          const track = svg.querySelector<SVGPathElement>('[data-part="track"]')!;
          const value = svg.querySelector<SVGPathElement>('[data-part="value"]');
          const slo = g.querySelector<HTMLElement>('[data-part="slo-label"]');
          const bb = (p: SVGGraphicsElement) => {
            const b = p.getBBox();
            return { x: b.x, y: b.y, width: b.width, height: b.height };
          };
          return {
            label: g.querySelector('[role="meter"]')?.getAttribute('aria-label') ?? '',
            track: bb(track),
            value: value ? bb(value) : null,
            svgRect: rect(svg.getBoundingClientRect()),
            valueRect: value ? rect(value.getBoundingClientRect()) : null,
            sloRect: slo ? rect(slo.getBoundingClientRect()) : null,
            box: rect(g.querySelector('[role="meter"]')!.getBoundingClientRect()),
          };
        }),
      );
      expect(boxes).toHaveLength(7);
      const tol = 0.6; // getBBox of a stroked arc: the path is printed with 2 decimals
      for (const b of boxes) {
        expect(b.value, `${b.label}: a value arc is drawn`).not.toBeNull();
        const v = b.value!;
        expect(v.x, `${b.label}: x min (value arc ${JSON.stringify(v)} vs track ${JSON.stringify(b.track)})`).toBeGreaterThanOrEqual(b.track.x - tol);
        expect(v.x + v.width, `${b.label}: x max`).toBeLessThanOrEqual(b.track.x + b.track.width + tol);
        expect(v.y, `${b.label}: y min (the wrong arc ran above the card: y < 0)`).toBeGreaterThanOrEqual(b.track.y - tol);
        expect(v.y + v.height, `${b.label}: y max`).toBeLessThanOrEqual(b.track.y + b.track.height + tol);
        // on screen: the stroked arc is not cut off by the SVG viewport / the card (1 px slack)
        const r = b.valueRect!;
        expect(r.left, `${b.label}: arc inside the svg (left)`).toBeGreaterThanOrEqual(b.svgRect.left - 1);
        expect(r.right, `${b.label}: arc inside the svg (right)`).toBeLessThanOrEqual(b.svgRect.right + 1);
        expect(r.top, `${b.label}: arc inside the svg (top)`).toBeGreaterThanOrEqual(b.svgRect.top - 1);
        // the SLO label is fully inside the gauge box (was clipped to a stray "S")
        const s = b.sloRect!;
        expect(s.left, `${b.label}: SLO label left`).toBeGreaterThanOrEqual(b.box.left);
        expect(s.right, `${b.label}: SLO label right`).toBeLessThanOrEqual(b.box.right);
        expect(s.top, `${b.label}: SLO label top`).toBeGreaterThanOrEqual(b.box.top);
        expect(s.bottom, `${b.label}: SLO label bottom`).toBeLessThanOrEqual(b.box.bottom);
        expect(s.right - s.left, `${b.label}: SLO label is a real, readable label`).toBeGreaterThan(14);
      }
      await page.locator('#charts').getByText('Scale positions').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `gauges_${w}.png`) });
    });
  }
});

test.describe('ds#0 the check itself catches the original bug', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('writing the OLD large-arc path (flag 1 for 99.62) back into the Degraded gauge leaves the track and the svg', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const degraded = page.locator('#charts [data-slot="gauge"][data-status="degraded"]').first();
    await degraded.scrollIntoViewIfNeeded();
    const measure = () =>
      degraded.evaluate((g) => {
        const svg = g.querySelector('svg')!;
        const track = svg.querySelector<SVGPathElement>('[data-part="track"]')!.getBBox();
        const value = svg.querySelector<SVGPathElement>('[data-part="value"]')!;
        const b = value.getBBox();
        return { trackTop: track.y, trackLeft: track.x, valueTop: b.y, valueLeft: b.x };
      });
    const good = await measure();
    expect(good.valueTop).toBeGreaterThanOrEqual(good.trackTop - 0.6);
    await degraded.evaluate((g) => g.querySelector('[data-part="value"]')!.setAttribute('d', 'M20.00 110.00A90 90 0 1 1 184.44 59.41')); // what the page drew before the fix
    const bad = await measure();
    expect(bad.valueTop, 'the old arc rises above the track (y < 0: clipped by the card)').toBeLessThan(bad.trackTop - 10);
    expect(bad.valueLeft, 'and runs left of it').toBeLessThan(bad.trackLeft - 5);
  });
});

test.describe('ds#9 chart text is legible at every width', () => {
  for (const w of [390, 768, 1440]) {
    test(`at ${w}px no chart SVG text is rendered below 10 px (and none above 14 px)`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 1000 });
      await page.goto('/design-system');
      await open(page, 'charts');
      await page.locator('#charts [data-slot="multiplier-chart"]').first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(300); // the multiplier chart re-measures its card after mount
      const texts = await page.evaluate(() => {
        const out: { chart: string; text: string; px: number }[] = [];
        document.querySelectorAll('#charts [data-slot="chart-card"] svg').forEach((svg) => {
          const chart = svg.closest('[data-slot="chart-card"]')?.querySelector('h3')?.textContent ?? '?';
          svg.querySelectorAll('text').forEach((t) => {
            const m = (t as SVGGraphicsElement).getScreenCTM();
            const scale = m ? Math.sqrt(m.a * m.a + m.b * m.b) : 1;
            out.push({ chart, text: (t.textContent ?? '').trim(), px: Math.round(Number(getComputedStyle(t).fontSize.replace('px', '')) * scale * 10) / 10 });
          });
        });
        return out;
      });
      expect(texts.length, 'the multiplier curves have axis and cash-out text (the check is not vacuous)').toBeGreaterThan(30);
      const small = texts.filter((t) => t.px < 10);
      expect(small, `SVG text below 10 px at ${w}: ${JSON.stringify(small.slice(0, 5))}`).toEqual([]);
      const big = texts.filter((t) => t.px > 14);
      expect(big, `SVG text above 14 px at ${w}: ${JSON.stringify(big.slice(0, 5))}`).toEqual([]);
    });
  }

  test('the multiplier chart is drawn at its rendered width (1 user unit = 1 CSS px) at 390 and 1440', async ({ page }) => {
    for (const w of [390, 1440]) {
      await page.setViewportSize({ width: w, height: 1000 });
      await page.goto('/design-system');
      await open(page, 'charts');
      const svg = page.locator('#charts [data-testid="multiplier-svg"]').last();
      await svg.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      const m = await svg.evaluate((e) => {
        const vb = (e as SVGSVGElement).viewBox.baseVal;
        const r = e.getBoundingClientRect();
        return { vbW: vb.width, cssW: r.width };
      });
      expect(Math.abs(m.vbW - m.cssW), `viewBox ${m.vbW} vs rendered ${m.cssW} at ${w}`).toBeLessThanOrEqual(1);
    }
  });
});

test.describe('ds#3 / ds#10 the fees chart keeps the fee of the cancelled round and says so', () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test('visible label, tooltip rows (value + Status) and the table view of round #1,245', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const card = page.locator('#charts [data-slot="chart-card"]', { hasText: 'Platform fees per round' }).first();
    await card.scrollIntoViewIfNeeded();

    // the in-chart label is VISIBLE text beside a bar that exists (not only an aria-label)
    const note = card.locator('[data-part="bar-note"]');
    await expect(note).toHaveCount(1);
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Stakes refunded · fee kept');
    await expect(card).not.toContainText(/\bRefunded\b(?! ·)/); // "Refunded" never stands alone (it would imply the fee went back too)

    // the headline counts what the data holds
    await expect(card).toContainText('12 settled rounds + #1,245 cancelled (stakes refunded, fee kept) + #1,248 accruing');

    // the bar of #1,245 has a height (a bar drawn at 206.00, not an empty slot)
    const bar = card.getByRole('button', { name: /Round #1,245/ });
    const seg = bar.locator('[data-segment="fees"]');
    await expect(seg).toHaveCount(1);
    expect((await seg.boundingBox())!.height, 'the retained fee is drawn').toBeGreaterThan(8);

    // tooltip: value row + Status row, on keyboard focus
    await bar.focus();
    const tip = card.getByRole('status').filter({ hasText: 'Status' });
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('206.00 USDT');
    await expect(tip).toContainText('Stakes refunded · fee kept');
    await expect(tip).toContainText('24 Nov 2026 · Round #1,245');

    // the settled neighbour has no Status row
    await card.getByRole('button', { name: /Round #1,244/ }).focus();
    await expect(card.getByRole('status').filter({ hasText: 'Status' })).toHaveCount(0);

    // table view: the fee and a Status column
    await card.getByRole('button', { name: 'View as table' }).click();
    const row = card.getByTestId('chart-table-view').locator('tbody tr', { hasText: 'Round #1,245' });
    await expect(row).toContainText('206.00 USDT');
    await expect(row).toContainText('Stakes refunded · fee kept');
    await page.screenshot({ path: path.join(SHOTS, 'fees_table_1440.png') });
  });

  test('the line chart, the fees chart and the timeline caption print the same cancelled-round numbers', async ({ page }) => {
    await page.goto('/design-system');
    await open(page, 'charts');
    const charts = page.locator('#charts');
    await charts.getByRole('group', { name: 'Timeline status' }).getByRole('button', { name: 'cancelled' }).click();
    await expect(charts.getByTestId('cancelled-note')).toContainText('41,200.00 of 50,000.00 USDT, 4,120 entries');
    await expect(charts.getByTestId('cancelled-note')).toContainText('206.00 USDT');
    // the line chart's cancelled point is the same 41,200.00 (it said 46,850.00)
    const slider = charts.getByRole('slider').first();
    await slider.focus();
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft'); // from the live end (#1,248): #1,247 → #1,246 → #1,245
    await expect(slider).toHaveAttribute('aria-valuetext', /1,245.*41,200\.00 USDT.*cancelled/);
  });
});
