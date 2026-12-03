#!/usr/bin/env node
/* global document, window -- used inside page.evaluate() / addInitScript callbacks, which run in the browser */
/**
 * Fortune Ring (GM-06) + Pool Keno (GM-07) visual QA (key "games-instant-b"): every screen at 1440 / 390 (WIDTHS) against a
 * RUNNING web + API (DEV MOCK auth, a fresh DEMO player per screen). DEMO credits only — no cash value. Fails on
 * horizontal overflow and console errors. Output: test-results/visual/games-instant-b/<screen>_<width>.png
 *
 *   BASE_URL=http://localhost:3123 API_URL=http://localhost:4223 [WIDTHS=1440,390] node scripts/games-instant-b-qa.mjs [screen-prefix…]
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { presetAgeGate } from './lib/age-gate.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3123';
const API = process.env.API_URL ?? 'http://localhost:4223';
const OUT = path.resolve(import.meta.dirname, '../test-results/visual/games-instant-b');
const WIDTHS = (process.env.WIDTHS ?? '1440,390').split(',').map(Number);
const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

const uniq = () => Math.random().toString(36).slice(2, 9);

async function api(pathname, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${API}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathname} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function newPlayer({ lossLimit } = {}) {
  const did = `did:privy:qa-ib-${uniq()}`;
  const { token } = await api('/auth/dev/token', { method: 'POST', body: { did } });
  await api('/auth/session', { method: 'POST', token });
  await api('/auth/onboarding', {
    method: 'POST',
    token,
    body: {
      handle: `ib_${uniq()}`,
      country: 'PT',
      consents: { ageConfirmed: true, jurisdictionConfirmed: true, termsAccepted: true, privacyAccepted: true, marketingOptIn: false },
    },
  });
  if (lossLimit)
    await api('/responsible-gaming/limits', { method: 'PUT', token, body: { type: 'loss', period: 'day', amount: lossLimit } });
  return { did, token };
}

/** Real bets through the API so history / recent strips / fairness have data. */
const RING_PARAMS = [
  { risk: 'medium', segments: 30 },
  { risk: 'low', segments: 10 },
  { risk: 'high', segments: 50 },
  { risk: 'medium', segments: 20 },
];
const KENO_PARAMS = [
  { picks: [3, 11, 17, 24, 30, 38], risk: 'classic' },
  { picks: [1, 2, 3, 4, 5], risk: 'low' },
  { picks: [7, 14, 21, 28, 35, 40, 9], risk: 'medium' },
  { picks: [5, 10], risk: 'high' },
];
async function bets(token, slug, n, stake = '2.00', params) {
  for (let i = 0; i < n; i++) {
    const p = params ?? (slug === 'fortune-ring' ? RING_PARAMS : KENO_PARAMS)[i % 4];
    await api(`/games/${slug}/bets`, {
      method: 'POST',
      token,
      body: { stake, params: p, currency: 'DEMO', idempotencyKey: `qa-${slug}-${uniq()}-${i}` },
    });
  }
}

async function contextFor(browser, width, player, motion = false) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 1024 },
    deviceScaleFactor: 1,
    reducedMotion: motion ? 'no-preference' : 'reduce',
  });
  await presetAgeGate(ctx, BASE);
  if (player) {
    const host = new URL(BASE).hostname;
    await ctx.addCookies([{ name: 'privy-token', value: player.token, domain: host, path: '/' }]);
    await ctx.addInitScript((did) => {
      window.localStorage.setItem('gp.devMockSession', JSON.stringify({ did, email: null, wallet: null }));
    }, player.did);
  }
  if (player?.region)
    await ctx.route('**/auth/account-status', async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      const us = { code: 'US', name: 'United States', permitted: false };
      await r.fulfill({ response: res, json: { ...body, gate: 'region', region: { current: us, declared: body.region?.declared ?? null, permitted: false } } });
    });
  await ctx.route('**/auth/new-device-alerts', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  return ctx;
}

const FR = '[data-testid="ring-spin"]';
const KN = '[data-testid="keno-bet"]';
const click = (sel) => async (page) => page.locator(`${sel}:visible`).first().click();
const pick = (nums) => async (page) => {
  for (const n of nums) await page.locator(`[data-testid="keno-board"] [data-n="${n}"]`).click();
};
/** The 11th number is refused with aria-disabled (not `disabled`): dispatch the click straight to the cell (a forced pointer click could land on the sticky bet bar). */
const pickTen = async (page) => {
  await pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(page);
  await page.locator('[data-testid="keno-board"] [data-n="11"]').dispatchEvent('click');
};
const SIX = [3, 11, 17, 24, 30, 38];

const SCREENS = [
  { id: 'GM-06_guest', url: '/games/fortune-ring', player: null },
  { id: 'GM-06_details', url: '/games/fortune-ring/details', player: null },
  { id: 'GM-06_idle', url: '/games/fortune-ring', player: 'fresh', wait: FR },
  {
    id: 'GM-06_high-50',
    url: '/games/fortune-ring',
    player: 'fresh',
    wait: FR,
    act: async (page) => {
      await page.getByTestId('ring-risk-high').click();
      await page.getByTestId('ring-segments').click();
      await page.getByRole('option', { name: /^50\b/ }).click();
    },
  },
  {
    id: 'GM-06_low-10',
    url: '/games/fortune-ring',
    player: 'fresh',
    wait: FR,
    act: async (page) => {
      await page.getByTestId('ring-risk-low').click();
      await page.getByTestId('ring-segments').click();
      await page.getByRole('option', { name: /^10\b/ }).click();
    },
  },
  { id: 'GM-06_spinning', url: '/games/fortune-ring', player: 'fresh', wait: FR, motion: true, act: click(FR), settle: 'spinning', delay: 1800 },
  { id: 'GM-06_result', url: '/games/fortune-ring', player: 'fresh', wait: FR, act: click(FR), settle: '[data-testid="result-banner"]' },
  { id: 'GM-06_insufficient', url: '/games/fortune-ring', player: 'fresh', wait: FR, credits: '0.50' },
  { id: 'GM-06_loss-limit', url: '/games/fortune-ring', player: 'fresh', lossLimit: '3.00', preBets: ['fortune-ring', 3, '1.00'] },
  { id: 'GM-06_region', url: '/games/fortune-ring', player: 'region' },
  { id: 'GM-06_recent', url: '/games/fortune-ring', player: 'played', wait: FR },
  { id: 'GM-06_my-spins', url: '/games/fortune-ring/my-bets', player: 'played', wait: 'table, ul[aria-label]' },
  {
    id: 'GM-06_my-spins-detail',
    url: '/games/fortune-ring/my-bets',
    player: 'played',
    wait: 'table, ul[aria-label]',
    act: async (page) => (width < 1024 ? page.locator('section[aria-label="Spins"] button[aria-expanded]').first() : page.getByRole('button', { name: /^Verify FR-/ }).first()).click(),
  },
  { id: 'GM-06_fairness', url: '/games/fortune-ring/fairness', player: 'rotated', wait: '[data-testid="verify-ok"]' },
  { id: 'GM-06_fairness-secret', url: '/games/fortune-ring/fairness', player: 'played', wait: 'text=still secret' },
  { id: 'GM-07_guest', url: '/games/pool-keno', player: null },
  { id: 'GM-07_details', url: '/games/pool-keno/details', player: null },
  { id: 'GM-07_idle', url: '/games/pool-keno', player: 'fresh', wait: KN },
  { id: 'GM-07_picking', url: '/games/pool-keno', player: 'fresh', wait: KN, act: pick(SIX) },
  { id: 'GM-07_max-picks', url: '/games/pool-keno', player: 'fresh', wait: KN, act: pickTen },
  { id: 'GM-07_drawing', url: '/games/pool-keno', player: 'fresh', wait: KN, motion: true, act: async (page) => { await pick(SIX)(page); await page.locator(`${KN}:visible`).first().click(); }, settle: 'drawing', delay: 1100 },
  { id: 'GM-07_drawn', url: '/games/pool-keno', player: 'fresh', wait: KN, act: async (page) => { await pick(SIX)(page); await page.locator(`${KN}:visible`).first().click(); }, settle: '[data-testid="result-banner"]' },
  { id: 'GM-07_insufficient', url: '/games/pool-keno', player: 'fresh', wait: KN, credits: '0.50', act: pick(SIX) },
  { id: 'GM-07_loss-limit', url: '/games/pool-keno', player: 'fresh', lossLimit: '3.00', preBets: ['pool-keno', 3, '1.00'] },
  { id: 'GM-07_region', url: '/games/pool-keno', player: 'region' },
  { id: 'GM-07_recent', url: '/games/pool-keno', player: 'played', wait: KN, act: pick(SIX) },
  { id: 'GM-07_my-draws', url: '/games/pool-keno/my-bets', player: 'played', wait: 'table, ul[aria-label]' },
  {
    id: 'GM-07_my-draws-detail',
    url: '/games/pool-keno/my-bets',
    player: 'played',
    wait: 'table, ul[aria-label]',
    act: async (page) => (width < 1024 ? page.locator('section[aria-label="Draws"] button[aria-expanded]').first() : page.getByRole('button', { name: /^Verify PK-/ }).first()).click(),
  },
  { id: 'GM-07_fairness', url: '/games/pool-keno/fairness', player: 'rotated', wait: '[data-testid="verify-ok"]' },
  { id: 'GM-07_fairness-secret', url: '/games/pool-keno/fairness', player: 'played', wait: 'text=still secret' },
];

let width = 0; // current screen width (read by the `act` callbacks)
const failures = [];
const browser = await chromium.launch();
for (const s of SCREENS) {
  if (only.length && !only.some((p) => s.id.startsWith(p))) continue;
  for (const w of WIDTHS) {
    width = w;
    let player = null;
    if (s.player) {
      player = await newPlayer({ lossLimit: s.lossLimit });
      const slug = s.id.startsWith('GM-06') ? 'fortune-ring' : 'pool-keno';
      if (s.player === 'played' || s.player === 'rotated') await bets(player.token, slug, 8);
      if (s.player === 'rotated') await api(`/games/${slug}/seeds/rotate`, { method: 'POST', token: player.token, body: {} });
      if (s.player === 'region') player.region = true;
      if (s.preBets) {
        const [slug2, n, stake] = s.preBets;
        // a table that pays 0 almost always (high risk · 1 pick is 3.96x; use the hardest losing params for each game)
        const params = slug2 === 'fortune-ring' ? { risk: 'high', segments: 50 } : { picks: [1], risk: 'high' };
        await bets(player.token, slug2, n, stake, params);
      }
    }
    const ctx = await contextFor(browser, w, player, s.motion);
    if (s.credits)
      await ctx.route('**/games/credits', async (r) => {
        if (r.request().method() !== 'GET') return r.continue();
        const res = await r.fetch();
        await r.fulfill({ response: res, json: { ...(await res.json()), balance: s.credits } });
      });
    const page = await ctx.newPage();
    const problems = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text())) problems.push(`console: ${m.text().slice(0, Number(process.env.MSGLEN ?? 200))}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    try {
      await page.goto(BASE + s.url, { waitUntil: 'networkidle', timeout: 120_000 });
      if (s.wait) await page.waitForSelector(s.wait, { timeout: 60_000, state: 'attached' });
      await page.waitForTimeout(600);
      if (s.act) await s.act(page);
      if (s.settle === 'spinning') {
        await page.waitForSelector('[data-testid="ring-stage"][data-state="spinning"]', { timeout: 20_000 });
        await page.waitForTimeout(s.delay ?? 500);
      } else if (s.settle === 'drawing') {
        await page.waitForSelector('[data-testid="keno-board"][data-state="drawing"]', { timeout: 20_000 });
        await page.waitForTimeout(s.delay ?? 500);
      } else if (s.settle) await page.waitForSelector(s.settle, { timeout: 30_000 });
      await page.waitForTimeout(500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
      await page.screenshot({ path: path.join(OUT, `${s.id}_${w}.png`), fullPage: true });
    } catch (err) {
      problems.push(`error: ${String(err).slice(0, 300)}`);
      await page.screenshot({ path: path.join(OUT, `${s.id}_${w}_ERROR.png`), fullPage: true }).catch(() => undefined);
    }
    console.info(`${problems.length ? 'FAIL' : 'ok  '} ${s.id} @${w}${problems.length ? ` — ${problems.join(' | ')}` : ''}`);
    if (problems.length) failures.push(`${s.id}@${w}: ${problems.join(' | ')}`);
    await ctx.close();
  }
}
await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) with problems`);
  process.exit(1);
}
console.info(`\nall screens ok → ${OUT}`);
