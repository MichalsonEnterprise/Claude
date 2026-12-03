#!/usr/bin/env node
/* global document, window -- used inside page.evaluate() / addInitScript callbacks, which run in the browser */
/**
 * Pinfall (GM-04) + Skyline (GM-05) visual QA (key "games-instant-a"): every screen at 1440 / 390 (WIDTHS) against a
 * RUNNING web + API (DEV MOCK auth, a fresh DEMO player per screen). DEMO credits only — no cash value. Fails on
 * horizontal overflow and console errors. Output: test-results/visual/games-instant-a/<screen>_<width>.png
 *
 *   BASE_URL=http://localhost:3122 API_URL=http://localhost:4222 [WIDTHS=1440,390] node scripts/games-instant-a-qa.mjs [screen-prefix…]
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { presetAgeGate } from './lib/age-gate.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3122';
const API = process.env.API_URL ?? 'http://localhost:4222';
const OUT = path.resolve(import.meta.dirname, '../test-results/visual/games-instant-a');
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
  const did = `did:privy:qa-ia-${uniq()}`;
  const { token } = await api('/auth/dev/token', { method: 'POST', body: { did } });
  await api('/auth/session', { method: 'POST', token });
  await api('/auth/onboarding', {
    method: 'POST',
    token,
    body: {
      handle: `ia_${uniq()}`,
      country: 'PT',
      consents: { ageConfirmed: true, jurisdictionConfirmed: true, termsAccepted: true, privacyAccepted: true, marketingOptIn: false },
    },
  });
  if (lossLimit)
    await api('/responsible-gaming/limits', { method: 'PUT', token, body: { type: 'loss', period: 'day', amount: lossLimit } });
  return { did, token };
}

/** Real bets through the API so history / recent strips / fairness have data. */
async function bets(token, slug, n) {
  for (let i = 0; i < n; i++) {
    const params =
      slug === 'pinfall'
        ? { rows: [16, 12, 8][i % 3], risk: ['medium', 'low', 'high'][i % 3] }
        : { target: ['2.00', '1.50', '3.00'][i % 3] };
    await api(`/games/${slug}/bets`, {
      method: 'POST',
      token,
      body: { stake: slug === 'pinfall' ? '1.00' : '2.00', params, currency: 'DEMO', idempotencyKey: `qa-${slug}-${uniq()}-${i}` },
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

const PF = '[data-testid="pinfall-drop"]';
const SK = '[data-testid="skyline-bet"]';
const click = (sel) => async (page) => page.locator(`${sel}:visible`).first().click();

const SCREENS = [
  { id: 'GM-04_guest', url: '/games/pinfall', player: null },
  { id: 'GM-04_idle', url: '/games/pinfall', player: 'fresh', wait: PF },
  {
    id: 'GM-04_8rows-high',
    url: '/games/pinfall',
    player: 'fresh',
    wait: PF,
    act: async (page) => {
      await page.getByTestId('pinfall-rows').click();
      await page.getByRole('option', { name: /^8\b/ }).click();
      await page.getByTestId('pinfall-risk-high').click();
    },
  },
  { id: 'GM-04_dropping', url: '/games/pinfall', player: 'fresh', wait: PF, motion: true, act: click(PF), settle: 'dropping', delay: 750 },
  { id: 'GM-04_result', url: '/games/pinfall', player: 'fresh', wait: PF, act: click(PF), settle: '[data-testid="result-banner"]' },
  { id: 'GM-04_insufficient', url: '/games/pinfall', player: 'fresh', wait: PF, credits: '0.50' },
  { id: 'GM-04_loss-limit', url: '/games/pinfall', player: 'fresh', lossLimit: '3.00', preBets: ['skyline', 3, '1.00'] },
  { id: 'GM-04_region', url: '/games/pinfall', player: 'region' },
  { id: 'GM-04_recent', url: '/games/pinfall', player: 'played', wait: PF },
  { id: 'GM-04_my-balls', url: '/games/pinfall/my-bets', player: 'played', wait: 'table, ul[aria-label]' },
  {
    id: 'GM-04_my-balls-detail',
    url: '/games/pinfall/my-bets',
    player: 'played',
    wait: 'table, ul[aria-label]',
    act: async (page) => (width < 1024 ? page.locator('section[aria-label="Balls"] button[aria-expanded]').first() : page.getByRole('button', { name: /^Verify PF-/ }).first()).click(),
  },
  { id: 'GM-04_fairness', url: '/games/pinfall/fairness', player: 'rotated', wait: '[data-testid="verify-ok"]' },
  { id: 'GM-04_fairness-secret', url: '/games/pinfall/fairness', player: 'played', wait: 'text=still secret' },
  { id: 'GM-05_guest', url: '/games/skyline', player: null },
  { id: 'GM-05_idle', url: '/games/skyline', player: 'fresh', wait: SK },
  {
    id: 'GM-05_invalid-target',
    url: '/games/skyline',
    player: 'fresh',
    wait: SK,
    act: async (page) => page.getByTestId('skyline-target').fill('1.00'),
  },
  {
    id: 'GM-05_win',
    url: '/games/skyline',
    player: 'fresh',
    wait: SK,
    act: async (page) => {
      await page.getByTestId('skyline-target').fill('1.01');
      await page.locator(`${SK}:visible`).first().click();
    },
    settle: '[data-testid="result-banner"]',
  },
  {
    id: 'GM-05_lose',
    url: '/games/skyline',
    player: 'fresh',
    wait: SK,
    act: async (page) => {
      await page.getByTestId('skyline-target').fill('1000');
      await page.locator(`${SK}:visible`).first().click();
    },
    settle: '[data-testid="result-banner"]',
  },
  { id: 'GM-05_rolling', url: '/games/skyline', player: 'fresh', wait: SK, motion: true, act: click(SK), settle: 'rolling', delay: 600 },
  { id: 'GM-05_insufficient', url: '/games/skyline', player: 'fresh', wait: SK, credits: '0.50' },
  { id: 'GM-05_loss-limit', url: '/games/skyline', player: 'fresh', lossLimit: '3.00', preBets: ['skyline', 3, '1.00'] },
  { id: 'GM-05_region', url: '/games/skyline', player: 'region' },
  { id: 'GM-05_recent', url: '/games/skyline', player: 'played', wait: SK },
  { id: 'GM-05_my-rounds', url: '/games/skyline/my-bets', player: 'played', wait: 'table, ul[aria-label]' },
  { id: 'GM-05_fairness', url: '/games/skyline/fairness', player: 'rotated', wait: '[data-testid="verify-ok"]' },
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
      const slug = s.id.startsWith('GM-04') ? 'pinfall' : 'skyline';
      if (s.player === 'played' || s.player === 'rotated') await bets(player.token, slug, 8);
      if (s.player === 'rotated') await api(`/games/${slug}/seeds/rotate`, { method: 'POST', token: player.token, body: {} });
      if (s.player === 'region') player.region = true;
      if (s.preBets) {
        const [slug2, n, stake] = s.preBets;
        for (let i = 0; i < n; i++)
          await api(`/games/${slug2}/bets`, {
            method: 'POST',
            token: player.token,
            body: { stake, params: { target: '1000.00' }, currency: 'DEMO', idempotencyKey: `qa-pre-${uniq()}-${i}` },
          });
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
      if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text())) problems.push(`console: ${m.text().slice(0, 200)}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    try {
      await page.goto(BASE + s.url, { waitUntil: 'networkidle', timeout: 120_000 });
      if (s.wait) await page.waitForSelector(s.wait, { timeout: 60_000, state: 'attached' });
      await page.waitForTimeout(600);
      if (s.act) await s.act(page);
      if (s.settle === 'dropping') {
        await page.waitForSelector('[data-testid="pinfall-board"][data-state="dropping"]', { timeout: 20_000 });
        await page.waitForTimeout(s.delay ?? 500);
      } else if (s.settle === 'rolling') {
        await page.waitForSelector('[data-testid="skyline-scene"][data-state="rolling"]', { timeout: 20_000 });
        await page.waitForTimeout(s.delay ?? 400);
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
