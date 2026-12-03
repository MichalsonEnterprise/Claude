#!/usr/bin/env node
/* global document, window -- used inside page.evaluate() / addInitScript callbacks, which run in the browser */
/**
 * Vault Sweeper (GM-03) + High Card (GM-08) visual QA (key "games-stateful"): screenshots at 1440 / 390 (WIDTHS) against a
 * RUNNING web + API (DEV MOCK auth, a fresh DEMO player per screen). DEMO credits only — no cash value. Every round is a
 * real round played through the API / the UI from commit–reveal seeds (variants such as "mine hit" or "wrong call" are
 * played until they come up). Fails on horizontal overflow and console errors.
 * Output: test-results/visual/games-stateful/<screen>_<width>.png
 *
 *   BASE_URL=http://localhost:3121 API_URL=http://localhost:4221 node scripts/games-stateful-qa.mjs [screen-prefix…]
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { presetAgeGate } from './lib/age-gate.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3121';
const API = process.env.API_URL ?? 'http://localhost:4221';
const OUT = path.resolve(import.meta.dirname, '../test-results/visual/games-stateful');
const WIDTHS = (process.env.WIDTHS ?? '1440,390').split(',').map(Number);
const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

const uniq = () => Math.random().toString(36).slice(2, 10);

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

async function newPlayer() {
  const did = `did:privy:qa-gs-${uniq()}`;
  const { token } = await api('/auth/dev/token', { method: 'POST', body: { did } });
  await api('/auth/session', { method: 'POST', token });
  await api('/auth/onboarding', {
    method: 'POST',
    token,
    body: {
      handle: `gs_${uniq()}`,
      country: 'PT',
      consents: { ageConfirmed: true, jurisdictionConfirmed: true, termsAccepted: true, privacyAccepted: true, marketingOptIn: false },
    },
  });
  return { did, token };
}

const key = () => `qa-gs-${uniq()}`;
const sweepStart = (t, mines = 3, stake = '10.00') =>
  api('/games/vault-sweeper/rounds', { method: 'POST', token: t, body: { stake, mines, currency: 'DEMO', idempotencyKey: key() } });
const sweepReveal = (t, id, tile) => api(`/games/vault-sweeper/rounds/${id}/reveal`, { method: 'POST', token: t, body: { tile, idempotencyKey: key() } });
const sweepCash = (t, id) => api(`/games/vault-sweeper/rounds/${id}/cashout`, { method: 'POST', token: t, body: { idempotencyKey: key() } });
const hiloStart = (t, stake = '5.00') => api('/games/high-card/rounds', { method: 'POST', token: t, body: { stake, currency: 'DEMO', idempotencyKey: key() } });
const hiloAct = (t, id, action) => api(`/games/high-card/rounds/${id}/action`, { method: 'POST', token: t, body: { action, idempotencyKey: key() } });
const hiloCash = (t, id) => api(`/games/high-card/rounds/${id}/cashout`, { method: 'POST', token: t, body: { idempotencyKey: key() } });

/** An OPEN Vault Sweeper round with exactly `gems` gems (real rounds are played until one reaches it). */
async function openSweeper(token, gems) {
  for (let i = 0; i < 40; i++) {
    let b = await sweepStart(token, 3);
    for (let tile = 0; tile < 25 && b.status === 'active' && b.round.gems < gems; tile++) b = await sweepReveal(token, b.id, tile);
    if (b.status === 'active' && b.round.gems === gems) return b;
    if (b.status === 'active') await sweepCash(token, b.id).catch(() => undefined);
  }
  throw new Error('no open round with that many gems');
}

const likelier = (offer) => {
  const hi = offer.higher_or_same;
  const lo = offer.lower_or_same;
  if (hi && lo) return Number(lo.chance) > Number(hi.chance) ? 'lower_or_same' : 'higher_or_same';
  return hi ? 'higher_or_same' : 'lower_or_same';
};

/** An OPEN High Card run with at least `calls` right calls. */
async function openHilo(token, calls) {
  for (let i = 0; i < 60; i++) {
    let b = await hiloStart(token);
    while (b.status === 'active' && b.round.rightCalls < calls) b = await hiloAct(token, b.id, likelier(b.round.offer));
    if (b.status === 'active') return b;
  }
  throw new Error('no open run with that many right calls');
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
  await ctx.route('**/auth/new-device-alerts', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  return ctx;
}

const cta = (page, id) => page.locator(`[data-testid="${id}"]:visible`).first();

/** UI play helpers (the settled frames only exist after a move made on the page). */
async function sweeperBetViaUi(page, mines) {
  if (mines !== 3) {
    await page.getByTestId('sweeper-mines').click();
    await page.getByRole('option', { name: String(mines), exact: true }).click();
  }
  await cta(page, 'sweeper-cta').click();
  await page.waitForSelector('[data-testid="sweeper-cta"][data-mode="cashout"]', { state: 'attached', timeout: 20000 });
}

async function sweeperUntilHit(page) {
  for (let tile = 0; tile < 25; tile++) {
    await page.locator(`[data-testid="sweeper-board"] [data-tile="${tile}"]`).click();
    await page.waitForTimeout(700);
    if ((await page.locator('[data-testid="sweeper-board"] [data-state="hit"]').count()) > 0) return true;
  }
  return false;
}

async function hiloUntilWrong(page) {
  for (let i = 0; i < 12; i++) {
    const card = await page.getByTestId('hilo-card').first().getAttribute('data-card');
    const rank = 'A23456789TJQK'.indexOf(card[0]) + 1;
    // call AGAINST the odds so a wrong call comes up quickly (this is QA of the lost frame, not a strategy)
    const call = rank >= 7 ? 'higher_or_same' : 'lower_or_same';
    const alt = call === 'higher_or_same' ? 'lower_or_same' : 'higher_or_same';
    const sel = (c) => page.locator(`[data-testid="hilo-call-${c}"]:visible, [data-testid="hilo-panel-${c}"]:visible`).first();
    const target = (await sel(call).count()) ? sel(call) : sel(alt);
    await target.click();
    await page.waitForTimeout(900);
    if ((await page.locator('[data-testid="result-banner"]').count()) > 0) return true;
  }
  return false;
}

const SCREENS = [
  { id: 'GM-03_guest', player: null, path: '/games/vault-sweeper' },
  { id: 'GM-03_ready', player: 'fresh', path: '/games/vault-sweeper' },
  { id: 'GM-03_playing', player: 'fresh', path: '/games/vault-sweeper', prep: async (t) => openSweeper(t, 4) },
  {
    id: 'GM-03_cashed-out',
    player: 'fresh',
    path: '/games/vault-sweeper',
    prep: async (t) => openSweeper(t, 4),
    act: async (page) => {
      await cta(page, 'sweeper-cta').click();
      await page.waitForSelector('[data-testid="result-banner"]', { timeout: 20000 });
      await page.waitForTimeout(700);
    },
  },
  {
    id: 'GM-03_hit',
    player: 'fresh',
    path: '/games/vault-sweeper',
    act: async (page) => {
      await sweeperBetViaUi(page, 5);
      if (!(await sweeperUntilHit(page))) throw new Error('no mine hit on a 5-mine board');
      await page.waitForSelector('[data-testid="result-banner"]', { timeout: 20000 });
    },
  },
  { id: 'GM-03_auto', player: 'fresh', path: '/games/vault-sweeper', act: async (page) => page.getByRole('radio', { name: /auto/i }).click() },
  { id: 'GM-03_region', player: 'fresh', region: true, path: '/games/vault-sweeper' },
  { id: 'GM-03_insufficient', player: 'fresh', lowCredits: true, path: '/games/vault-sweeper' },
  {
    id: 'GM-03_connection-lost',
    player: 'fresh',
    path: '/games/vault-sweeper',
    prep: async (t) => openSweeper(t, 2),
    act: async (page) => {
      await page.context().setOffline(true);
      await page.waitForSelector('[data-testid="round-connection-lost"]', { timeout: 15000 });
    },
  },
  { id: 'GM-03_my-bets', player: 'sweeper-history', path: '/games/vault-sweeper/my-bets' },
  { id: 'GM-03_fairness', player: 'sweeper-history', path: '/games/vault-sweeper/fairness' },
  { id: 'GM-08_guest', player: null, path: '/games/high-card' },
  { id: 'GM-08_ready', player: 'fresh', path: '/games/high-card' },
  { id: 'GM-08_playing', player: 'fresh', path: '/games/high-card', prep: async (t) => openHilo(t, 2) },
  {
    id: 'GM-08_cashed-out',
    player: 'fresh',
    path: '/games/high-card',
    prep: async (t) => openHilo(t, 2),
    act: async (page) => {
      await cta(page, 'hilo-cta').click();
      await page.waitForSelector('[data-testid="result-banner"]', { timeout: 20000 });
      await page.waitForTimeout(700);
    },
  },
  {
    id: 'GM-08_result-wrong-call',
    player: 'fresh',
    path: '/games/high-card',
    act: async (page) => {
      await cta(page, 'hilo-cta').click();
      await page.waitForSelector('[data-testid="hilo-cta"][data-mode="cashout"]', { state: 'attached', timeout: 20000 });
      if (!(await hiloUntilWrong(page))) throw new Error('no wrong call in 12 calls');
      await page.waitForTimeout(700);
    },
  },
  { id: 'GM-08_auto', player: 'fresh', path: '/games/high-card', act: async (page) => page.getByRole('radio', { name: /auto/i }).click() },
  { id: 'GM-08_region', player: 'fresh', region: true, path: '/games/high-card' },
  { id: 'GM-08_insufficient', player: 'fresh', lowCredits: true, path: '/games/high-card' },
  {
    id: 'GM-08_connection-lost',
    player: 'fresh',
    path: '/games/high-card',
    prep: async (t) => openHilo(t, 1),
    act: async (page) => {
      await page.context().setOffline(true);
      await page.waitForSelector('[data-testid="round-connection-lost"]', { timeout: 15000 });
    },
  },
  { id: 'GM-08_my-bets', player: 'hilo-history', path: '/games/high-card/my-bets' },
  { id: 'GM-08_fairness', player: 'hilo-history', path: '/games/high-card/fairness' },
];

/** A player with a few settled rounds and a rotated seed pair (so the fairness page has something to verify). */
async function withHistory(kind) {
  const p = await newPlayer();
  for (let i = 0; i < 4; i++) {
    if (kind === 'sweeper-history') {
      let b = await sweepStart(p.token, 3);
      for (let tile = 0; tile < 3 && b.status === 'active'; tile++) b = await sweepReveal(p.token, b.id, tile + i * 3);
      if (b.status === 'active' && b.round.gems > 0) await sweepCash(p.token, b.id);
      else if (b.status === 'active') b = await sweepReveal(p.token, b.id, 24).catch(() => b);
      const cur = await api('/games/vault-sweeper/rounds/current', { token: p.token });
      if (cur?.active) await sweepCash(p.token, cur.active.id).catch(() => undefined);
    } else {
      let b = await hiloStart(p.token);
      for (let k = 0; k < 4 && b.status === 'active'; k++) {
        b = await hiloAct(p.token, b.id, k === 1 ? 'skip' : likelier(b.round.offer));
        if (b.status === 'active' && b.round.rightCalls >= 1 && i % 2 === 0) b = await hiloCash(p.token, b.id);
      }
      if (b.status === 'active' && b.round.rightCalls >= 1) await hiloCash(p.token, b.id).catch(() => undefined);
    }
  }
  const slug = kind === 'sweeper-history' ? 'vault-sweeper' : 'high-card';
  const open = await api(`/games/${slug}/rounds/current`, { token: p.token });
  if (!open?.active) await api(`/games/${slug}/seeds/rotate`, { method: 'POST', token: p.token, body: {} });
  return p;
}

const browser = await chromium.launch();
const failures = [];
for (const screen of SCREENS) {
  if (only.length && !only.some((o) => screen.id.startsWith(o))) continue;
  for (const width of WIDTHS) {
    const player = screen.player === null ? null : screen.player === 'fresh' ? await newPlayer() : await withHistory(screen.player);
    if (screen.prep && player) await screen.prep(player.token);
    const ctx = await contextFor(browser, width, player, screen.motion === true);
    if (screen.region)
      await ctx.route('**/auth/account-status', async (r) => {
        const res = await r.fetch();
        const body = await res.json();
        const us = { code: 'US', name: 'United States', permitted: false };
        await r.fulfill({ response: res, json: { ...body, gate: 'region', region: { current: us, declared: body.region?.declared ?? null, permitted: false } } });
      });
    if (screen.lowCredits)
      await ctx.route('**/games/credits', async (r) => {
        if (r.request().method() !== 'GET') return r.continue();
        const res = await r.fetch();
        const body = await res.json();
        await r.fulfill({ response: res, json: { ...body, balance: '5.00' } });
      });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 200));
    });
    page.on('pageerror', (e) => errors.push(`PAGEERROR ${e.message.slice(0, 200)}`));
    try {
      await page.goto(BASE + screen.path, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForSelector('h1', { timeout: 60000 });
      await page.waitForTimeout(2500);
      if (screen.act) await screen.act(page);
      await page.waitForTimeout(500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      await page.screenshot({ path: path.join(OUT, `${screen.id}_${width}.png`), fullPage: true });
      const bad = errors.filter((e) => !/Failed to load resource|favicon|net::ERR_INTERNET_DISCONNECTED/.test(e));
      const status = overflow ? 'OVERFLOW' : bad.length ? 'ERRORS' : 'ok';
      console.info(`${screen.id} @${width}: ${status}${bad.length ? ` ${JSON.stringify(bad.slice(0, 2))}` : ''}`);
      if (overflow || bad.length) failures.push(`${screen.id}@${width}`);
    } catch (err) {
      console.info(`${screen.id} @${width}: FAILED ${String(err).slice(0, 300)}`);
      failures.push(`${screen.id}@${width}`);
      await page.screenshot({ path: path.join(OUT, `${screen.id}_${width}_FAILED.png`), fullPage: true }).catch(() => undefined);
    }
    await ctx.close();
  }
}
await browser.close();
if (failures.length) {
  console.info(`\n${failures.length} screen(s) with findings: ${failures.join(', ')}`);
  process.exit(1);
}
console.info('\nall screens ok');
