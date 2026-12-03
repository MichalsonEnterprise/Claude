/**
 * fx25 (wave-4 fix round 2, web truthfulness and copy) in a real browser. Finding ids refer to
 * docs/reports-p1-interfaces-verify-all-reverify.json (runner#N = runner.findings[N], web#N = webSkeptic.findings[N]).
 *
 * Runs against EITHER production build; say which one (the chart and the LIVE badges differ by design):
 *   E2E_DATA_SOURCE=mock   (default)  the default build: every number is a typed DEMO fixture, nothing is live
 *   E2E_DATA_SOURCE=api               the API-data build: the hero / feed are read from the API, the pool chart's series still is not
 *
 *   E2E_BASE_URL=http://localhost:3425 E2E_API_URL=http://localhost:4425 E2E_DATA_SOURCE=api \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_f25 E2E_ADMINS_FILE=/tmp/gp-f25/creds/demo-admins.json \
 *   PW_OUTPUT_DIR=/tmp/gp-fx25/pw-out pnpm --filter @gp/web exec playwright test e2e/fx25-web-truth.spec.ts
 *
 * Screenshots go to FX25_SHOTS (default apps/web/test-results/visual/fx25, git-ignored). The admin part needs the DEMO admins of the scratch
 * database (E2E_ADMINS_FILE); it is skipped when no API is reachable.
 *
 *  web#8     the cookie banner: ≤ 40 % of the viewport height at 667×375, 736×414, 768×375, 390×844, 1440×900; three equal buttons
 *  web#13    no sideways scroll at 320 / 360 on /
 *  runner#0 / web#17   the home pool chart says "Example data" (never "Live ·", never "LIVE", no "vs round" delta); LIVE only on the API build
 *  web#1 / runner#1    the chart's cancelled marker says "stakes refunded, fee kept"; the referral page says why a cancelled round earns nothing
 *  web#16 / runner#13  the lobby banner says what its number includes; no "Player counts are illustrative"
 *  runner#7  exactly one <h1> on a guest's member-only gate and on a role's "can't open this page" card
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { test } from './helpers/test';
import { admin, adminSignIn } from './integration/_journey';

/** One measurement line for the run log (stdout) — not a console call, so the lint rule against console.* stays quiet. */
const measure = (line: string) => process.stdout.write(`${line}\n`);

const SHOTS = process.env.FX25_SHOTS ?? path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx25');
mkdirSync(SHOTS, { recursive: true });
const API_BUILD = process.env.E2E_DATA_SOURCE === 'api';
const TAG = API_BUILD ? 'api' : 'mock';

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** A first visit to the COOKIE banner with the 18+ gate already passed (the gate's dialog would otherwise sit in front of the banner). */
async function firstCookieVisit(page: Page) {
  const base = test.info().project.use.baseURL ?? 'http://localhost:3000';
  await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: base }]);
}

// ── web#8: the cookie banner ───────────────────────────────────────────────────────────────────────────────────────────
test.describe('web#8 — the cookie banner never takes more than 40 % of the viewport and keeps three equal buttons', () => {
  test.use({ firstVisit: true });
  const VIEWPORTS: [number, number][] = [
    [667, 375],
    [736, 414],
    [768, 375],
    [390, 844],
    [1440, 900],
  ];
  for (const [w, h] of VIEWPORTS) {
    test(`${w}×${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await firstCookieVisit(page);
      await page.goto('/');
      const banner = page.getByTestId('cookie-banner');
      await expect(banner).toBeVisible();
      await page.waitForTimeout(300);
      const box = (await banner.boundingBox())!;
      const pct = Math.round((box.height / h) * 100);
      test.info().annotations.push({ type: 'banner-height', description: `${w}x${h}: ${Math.round(box.height)} px = ${pct}%` });
      measure(`BANNER ${TAG} ${w}x${h}: ${Math.round(box.height)} px = ${pct}% of the viewport; top ${Math.round(box.y)}, bottom ${Math.round(box.y + box.height)}`);
      expect(box.height, 'banner height').toBeLessThanOrEqual(h * 0.4 + 1);
      expect(box.y + box.height, 'the banner is inside the viewport').toBeLessThanOrEqual(h + 1);
      const buttons = banner.getByRole('button');
      await expect(buttons).toHaveText(['Accept all', 'Reject non-essential', 'Preferences']);
      const bb = await buttons.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
      for (const b of bb) {
        expect(b.right, 'a button inside the viewport').toBeLessThanOrEqual(w + 0.5);
        expect(b.bottom, 'a button inside the viewport').toBeLessThanOrEqual(h + 0.5);
      }
      expect(new Set(bb.map((b) => Math.round(b.y))).size, 'the three buttons share one row').toBe(1);
      // below lg the bar is a row of three equal-width buttons; from lg the buttons size to their text (equal height / weight, not width)
      if (w < 1024) expect(Math.max(...bb.map((b) => b.width)) - Math.min(...bb.map((b) => b.width)), 'equal width (Reject = Accept)').toBeLessThan(2);
      const weight = await buttons.evaluateAll((els) => els.map((e) => `${getComputedStyle(e).backgroundColor}|${getComputedStyle(e).fontWeight}|${getComputedStyle(e).borderTopColor}`));
      expect(new Set(weight).size, `Reject, Accept and Preferences carry the same visual weight: ${JSON.stringify(weight)}`).toBe(1);
      expect(Math.max(...bb.map((b) => b.height)) - Math.min(...bb.map((b) => b.height)), 'equal height').toBeLessThan(2);
      if (w < 1024) for (const b of bb) expect(b.height, 'a 44 px touch target').toBeGreaterThanOrEqual(44);
      expect(await overflow(page), 'no sideways scroll').toBeLessThanOrEqual(0);
      // the h2 is visible from lg up only (the compact bar keeps it for screen readers); the one-line text is the one on show below lg
      const short = banner.getByTestId('cookie-banner-short');
      if (w < 1024) await expect(short).toBeVisible();
      else await expect(short).toBeHidden();
      await page.screenshot({ path: path.join(SHOTS, `banner-${TAG}-${w}x${h}.png`) });
    });
  }

  test('nothing is pre-ticked and the first Tab stop is inside the banner (667×375)', async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await firstCookieVisit(page);
    await page.goto('/');
    await expect(page.getByTestId('cookie-banner')).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=cookie-banner]'))).toBe(true);
    expect(await page.evaluate(() => window.localStorage.getItem('gp.cookieConsent'))).toBeNull();
  });
});

// ── web#13: the home page at 320 / 360 ─────────────────────────────────────────────────────────────────────────────────
test.describe('web#13 — the home page does not scroll sideways at 320 and 360', () => {
  for (const w of [320, 360, 390]) {
    test(`/ at ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto('/');
      await expect(page.locator('main h1').first()).toBeVisible();
      await page.waitForTimeout(500);
      const sw = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
      measure(`HOME-OVERFLOW ${TAG} ${w}: scrollWidth ${sw.scroll} innerWidth ${sw.inner}`);
      expect(sw.scroll - sw.inner, 'scrollWidth − innerWidth').toBeLessThanOrEqual(0);
      // the participants row of the hero (the old whitespace-nowrap row) fits in the viewport
      const rowRight = await page.evaluate(() => {
        const row = [...document.querySelectorAll('main p')].find((p) => /\bplayers?\b/i.test(p.textContent ?? '') && /flex/.test(getComputedStyle(p).display));
        return row ? Math.round(row.getBoundingClientRect().right) : null;
      });
      if (rowRight !== null) expect(rowRight).toBeLessThanOrEqual(w);
      await page.screenshot({ path: path.join(SHOTS, `home-${TAG}-${w}-top.png`) });
    });
  }
});

// ── runner#0 / web#17 / web#1: the home pool chart ────────────────────────────────────────────────────────────────────
test.describe(`runner#0 web#17 web#1 — the home pool chart and the LIVE badges (${TAG} build)`, () => {
  test('the chart card says Example data, has no Live label / delta, and labels the cancelled round with the fee kept', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    const section = page.locator('#pool-live');
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    await expect(page.getByTestId('example-data-chip')).toBeVisible();
    await expect(page.getByTestId('example-data-chip')).toContainText('Example data');
    const text = await section.innerText();
    expect(text, 'the chart never prints "Live ·"').not.toMatch(/Live ·/);
    expect(text, 'no "vs round" delta between two example values').not.toMatch(/vs round/i);
    expect(text, 'no refunded-fee claim').not.toMatch(/fees? (is |are )?refunded/i);
    const svgTitle = await section.locator('[id$="-title"], [aria-labelledby]').first().innerText().catch(() => '');
    measure(`CHART-TEXT ${TAG}: ${text.replace(/\s+/g, ' ').slice(0, 420)}${svgTitle ? '' : ''}`);
    // a cancelled round's marker, when the series has one
    const marker = section.getByText(/cancelled · stakes refunded, fee kept/);
    if (await marker.count()) await expect(marker.first()).toBeVisible();
    // the accessible name of the chart starts with "Example data."
    const labelled = await section.locator('[aria-labelledby]').evaluateAll((els) => els.map((e) => document.getElementById(e.getAttribute('aria-labelledby') ?? '')?.textContent ?? ''));
    expect(labelled.some((t) => t.startsWith('Example data.')), `accessible chart title: ${JSON.stringify(labelled)}`).toBe(true);
    await section.screenshot({ path: path.join(SHOTS, `pool-chart-${TAG}-1440.png`) });
  });

  test('the chart card at 390 (the width of the report)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const chip = page.getByTestId('example-data-chip');
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(SHOTS, `pool-chart-${TAG}-390.png`) });
  });

  for (const w of [320, 390, 1440]) {
    test(`the cancelled-round label ("fee kept") lies inside the chart at ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto('/');
      const label = page.locator('#pool-live').getByText(/cancelled · stakes refunded, fee kept/).first();
      await label.scrollIntoViewIfNeeded();
      await expect(label).toBeVisible();
      const box = await label.evaluate((el) => {
        const chart = el.closest('.overflow-x-clip');
        const l = el.getBoundingClientRect();
        const c = chart?.getBoundingClientRect();
        return { l: l.left, r: l.right, t: l.top, b: l.bottom, cl: c?.left ?? 0, cr: c?.right ?? 0, ct: c?.top ?? 0, cb: c?.bottom ?? 0 };
      });
      measure(`CANCEL-LABEL ${TAG} ${w}: label ${Math.round(box.l)}..${Math.round(box.r)} (${Math.round(box.r - box.l)} px) in chart ${Math.round(box.cl)}..${Math.round(box.cr)}; y ${Math.round(box.t)}..${Math.round(box.b)} in ${Math.round(box.ct)}..${Math.round(box.cb)}`);
      expect(box.l, 'left edge inside the chart').toBeGreaterThanOrEqual(box.cl - 0.5);
      expect(box.r, 'right edge inside the chart').toBeLessThanOrEqual(box.cr + 0.5);
      expect(box.b, 'bottom edge inside the chart').toBeLessThanOrEqual(box.cb + 0.5);
      // the x-axis dates must not run into each other ("20 Nov24 Nov" at 320 px)
      const ticks = await page.locator('#pool-live svg text').evaluateAll((els) =>
        els
          .filter((e) => /^\d{1,2} [A-Za-z]{3}$/.test((e.textContent ?? '').trim()))
          .map((e) => ({ t: (e.textContent ?? '').trim(), l: e.getBoundingClientRect().left, r: e.getBoundingClientRect().right }))
          .sort((a, b) => a.l - b.l),
      );
      measure(`X-TICKS ${TAG} ${w}: ${ticks.map((k) => `${k.t} ${Math.round(k.l)}..${Math.round(k.r)}`).join(' | ')}`);
      expect(ticks.length, 'at least two dates on the x axis').toBeGreaterThanOrEqual(2);
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]!.l, `${ticks[i - 1]!.t} and ${ticks[i]!.t} do not overlap`).toBeGreaterThanOrEqual(ticks[i - 1]!.r + 2);
      }
      if (w === 320 || w === 390) await page.screenshot({ path: path.join(SHOTS, `pool-chart-label-${TAG}-${w}.png`) });
    });
  }

  test(API_BUILD ? 'API build: LIVE only where the figures come from the API' : 'mock build: no LIVE badge anywhere on the home page or in the sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    await expect(page.locator('main h1').first()).toBeVisible();
    await page.waitForTimeout(1500);
    // every badge whose text is exactly LIVE (the StatusBadge "live" status, uppercase)
    const where = await page.evaluate(() =>
      [...document.querySelectorAll('span, div')]
        .filter((e) => e.children.length === 0 && (e.textContent ?? '').trim().toUpperCase() === 'LIVE')
        .map((e) => {
          const sec = e.closest('section, aside, nav, header, article');
          return `${(e.textContent ?? '').trim()} in <${sec?.tagName.toLowerCase() ?? 'body'}${sec?.id ? `#${sec.id}` : ''}> ${(sec?.getAttribute('aria-label') ?? '').slice(0, 30)}`;
        }),
    );
    measure(`LIVE-BADGES ${TAG}: ${JSON.stringify(where)}`);
    if (!API_BUILD) expect(where, 'LIVE badges in the mock-data build').toEqual([]);
    else {
      // the pool balance card's chart series is example data on every build, so its LIVE badge never shows
      const chartCard = page.locator('#pool-live').locator('xpath=.//*[@data-testid="example-data-chip"]/ancestor::article[1]');
      await expect(chartCard.getByText('LIVE', { exact: true })).toHaveCount(0);
    }
    await page.screenshot({ path: path.join(SHOTS, `home-${TAG}-1440-top.png`) });
  });
});

// ── web#1 / runner#1: the referral wording ─────────────────────────────────────────────────────────────────────────────
test.describe('web#1 runner#1 — the public referral page', () => {
  test('says why a cancelled round earns no commission (the fee is kept), never "refund their fees"', async ({ page }) => {
    await page.goto('/referrals');
    await expect(page.locator('main h1').first()).toBeVisible();
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/refund their fees|fees? (is |are )?refunded/i);
    const m = text.match(/[^.]*cancel[^.]*\./gi) ?? [];
    measure(`REFERRALS-CANCEL ${TAG}: ${JSON.stringify(m.slice(0, 4))}`);
    for (const s of m) if (/refund/i.test(s)) expect(s, s).toMatch(/\bkept\b|not refunded/i);
  });
});

// ── web#16 / runner#13: the lobby ─────────────────────────────────────────────────────────────────────────────────────
test.describe('web#16 runner#13 — the lobby counts', () => {
  test('the banner says what its number includes; no "Player counts are illustrative"', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/games');
    const banner = page.getByText(/ playable now \(incl\. Global Pool\) · \d+ coming soon/);
    await expect(banner).toBeVisible();
    measure(`LOBBY-BANNER ${TAG}: ${await banner.innerText()}`);
    const main = await page.locator('main').innerText();
    expect(main).not.toContain('Player counts are illustrative');
    await page.getByRole('combobox').first().isVisible().catch(() => false);
    await page.screenshot({ path: path.join(SHOTS, `lobby-${TAG}-1440.png`) });
  });
});

// ── runner#7: exactly one <h1> ────────────────────────────────────────────────────────────────────────────────────────────
test.describe('runner#7 — a gate that is the whole page has exactly one <h1>', () => {
  for (const route of ['/account/kyc/verify', '/wallet/withdraw/WD-0001', '/account/kyc', '/wallet/withdraw']) {
    test(`a guest on ${route}`, async ({ page }) => {
      await page.goto(route);
      await expect(page.locator('h1').first()).toBeAttached();
      await page.waitForTimeout(800);
      const h1s = await page.locator('h1').allInnerTexts();
      measure(`GUEST-H1 ${TAG} ${route}: ${JSON.stringify(h1s)}`);
      expect(h1s, route).toHaveLength(1);
      expect(h1s[0]).toMatch(/^Sign in to view /);
    });
  }
});

test.describe('runner#7 — a finance admin on pages their role cannot open', () => {
  test.setTimeout(240_000);
  test.skip(!API_BUILD, 'the admin console needs the API-data build (E2E_DATA_SOURCE=api)');
  test('exactly one <h1> on every locked page', async ({ page }) => {
    try {
      await adminSignIn(page, admin('a.marin'));
    } catch (e) {
      test.skip(true, `no admin sign-in (${String(e).slice(0, 80)})`);
    }
    for (const route of ['/admin/games/config', '/admin/games/rounds', '/admin/games/stats', '/admin/games/status', '/admin/compliance/kyc/kyc_0000', '/admin/compliance/cases']) {
      await page.goto(route);
      await expect(page.locator('main h1, h1').first()).toBeAttached({ timeout: 60_000 });
      await page.waitForTimeout(1500);
      const h1s = await page.locator('h1').allInnerTexts();
      measure(`ADMIN-H1 ${TAG} ${route}: ${JSON.stringify(h1s)}`);
      expect(h1s, `${route}: ${JSON.stringify(h1s)}`).toHaveLength(1);
      await page.screenshot({ path: path.join(SHOTS, `admin-h1-${TAG}-${route.replace(/\W+/g, '_')}.png`) });
    }
  });
});
