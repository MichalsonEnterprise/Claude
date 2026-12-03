/* global document, window -- used inside page.evaluate() / addInitScript() callbacks (browser) */
/**
 * Screenshots of the public-b surfaces (PUB-08/09/12/13/14/15/16-20/23-26, AUTH-06/19, ERR-04/06) at 1440 and 390 and a
 * horizontal-overflow / console-error report. Run against a stack that is already up:
 *   BASE_URL=http://localhost:3124 node apps/web/scripts/public-b-visual.mjs
 * Output: apps/web/test-results/visual/public-b/<name>_<width>.png (+ report.json).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3124';
const OUT = process.env.OUT ?? path.resolve(import.meta.dirname, '../test-results/visual/public-b');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
mkdirSync(OUT, { recursive: true });

const ROUTES = [
  ['how-it-works', '/how-it-works'],
  ['networks', '/networks'],
  ['about', '/about'],
  ['security', '/security'],
  ['faq', '/faq'],
  ['faq-search', '/faq?q=withdraw'],
  ['faq-empty', '/faq?q=bonus%20code'],
  ['contact', '/contact'],
  ['terms', '/legal/terms'],
  ['privacy', '/legal/privacy'],
  ['aml-kyc', '/legal/aml-kyc'],
  ['responsible-gaming', '/responsible-gaming'],
  ['restricted-countries', '/legal/restricted-countries'],
  ['cookies-page', '/legal/cookies'],
  ['status', '/status'],
  ['maintenance', '/maintenance'],
  ['official-channels', '/official-channels'],
  ['account-recovery', '/account-recovery'],
  ['reset-password', '/reset-password'],
  ['not-found', '/this-page-does-not-exist'],
];

const browser = await chromium.launch();
const report = [];
for (const width of [1440, 390]) {
  const ctx = await browser.newContext({
    viewport: { width, height: width === 1440 ? 900 : 844 },
    deviceScaleFactor: 1,
  });
  // 18+ confirmation (the same state a visitor has after "Enter") — keeps the age gate off screenshots.
  await ctx.addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
  // a recorded cookie choice for every page except the dedicated banner shots
  await ctx.addInitScript(() => {
    try {
      window.localStorage.setItem(
        'gp.cookieConsent',
        JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false, marketing: false }),
      );
    } catch {
      /* storage unavailable */
    }
  });
  for (const [name, route] of ROUTES) {
    if (ONLY && !ONLY.has(name)) continue;
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|favicon|Download the React DevTools/i.test(m.text()))
        errors.push(`console: ${m.text().slice(0, 200)}`);
    });
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(900);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    await page.screenshot({ path: path.join(OUT, `${name}_${width}.png`), fullPage: true });
    report.push({
      name,
      width,
      overflow: overflow.scrollWidth > overflow.innerWidth + 1 ? overflow : null,
      errors,
    });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
const bad = report.filter((r) => r.overflow || r.errors.length);
// eslint-disable-next-line no-console
console.log(`${report.length} screenshots, ${bad.length} with a problem`);
// eslint-disable-next-line no-console
for (const b of bad) console.log(JSON.stringify(b));
