/**
 * Community boards (key "community": PUB-05 Winners Hall, PUB-06 Leaderboard) against a running web + API (DEV MOCK auth).
 *
 * Happy path: a guest sees the latest settled round with its podium, real settled wins with a proof link on every row,
 * filters that live in the URL, and a leaderboard whose windows reset (a countdown) except all time (none). Privacy path
 * with a fresh player: the opt-in is OFF by default (switch unchecked), the player's big win is listed as "Hidden player" and
 * they are not ranked; switching it on in Account → Notification preferences names them masked (the handle only if they pick
 * it) on both boards; switching it off removes them again at once — and the raw API answer never carries their handle or id.
 * Blocked / error states: a player on a break gets no play link yet can still hide themselves; a failing API shows an error
 * with Try again (offline, 429, 500), an empty answer shows an honest empty state (no placeholder rows); no horizontal
 * overflow at 390.
 *
 * The specs do not assume how many players the board lists (the Docker seed chain lists ~20 opted-in DEMO personas, i.e.
 * more than one page of 15): a player's row is found by the rank the API reports for them.
 *
 * The privacy tests seed ONE settled DEMO win for the fresh player straight into the database (the engine's own row shape —
 * wins cannot be forced by playing) and REMOVE it again in beforeAll / afterAll (fx22, runner#2: the 6.8 billion payout used to
 * stay and made the admin statistics read GGR -6,796,228,247.40 for every later spec; helpers/scratch-fixtures.ts switches the
 * append-only guard on game_results off and on again inside one transaction). They need an explicit scratch database
 * (E2E_DATABASE_URL = globalpool_<key>, never the shared ones) so no other database is touched:
 *
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_<key> \
 *   E2E_BASE_URL=http://localhost:3128 E2E_API_URL=http://localhost:4228 \
 *     pnpm --filter @gp/web test:e2e -- e2e/community.spec.ts
 */
import { execFileSync } from 'node:child_process';

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

import { assertDemoDatabase } from './helpers/db-guard';
import { gameResultsGuardEnabled, removeSeededDemoWins, seedSettledDemoWin } from './helpers/scratch-fixtures';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
  handle: string;
  userId: string;
}

// ── database (scratch only) ─────────────────────────────────────────────────────────────────────

function psql(sql: string): string {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) {
    throw new Error(
      'e2e/community.spec.ts seeds one settled DEMO win and needs E2E_DATABASE_URL (a scratch database: globalpool_<key>) so the shared dev database is not touched',
    );
  }
  assertDemoDatabase(url);
  return execFileSync('psql', [url, '-At', '-X', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    encoding: 'utf8',
    input: sql,
  }).trim();
}

// ── boards ──────────────────────────────────────────────────────────────────────────────────────

/** Rows per leaderboard page (`BOARD_PAGE_SIZE` in components/community/format.ts). */
const BOARD_PAGE_SIZE = 15;

/**
 * Walks the leaderboard's pagination ("Next page") to the page that holds `rank`; the page lives in component state, not the
 * URL, so it cannot be opened by link. Works for any number of listed players (page 1 when the rank is ≤ 15).
 */
async function openBoardPageOf(page: Page, rank: number): Promise<void> {
  const target = Math.max(1, Math.ceil(rank / BOARD_PAGE_SIZE));
  for (let n = 1; n < target; n++) {
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByRole('button', { name: `Page ${n + 1}` })).toHaveAttribute('aria-current', 'page');
  }
}

// ── players ─────────────────────────────────────────────────────────────────────────────────────

async function createPlayer(request: APIRequestContext, needsUserId = false): Promise<Player> {
  const did = `did:privy:e2e-community-${uniq()}`;
  const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
  expect(tok.ok()).toBeTruthy();
  const { token } = (await tok.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  await request.post(`${API}/auth/session`, { headers });
  const handle = `e${uniq()}z`;
  const onboard = await request.post(`${API}/auth/onboarding`, {
    headers,
    data: {
      handle,
      country: 'PT',
      consents: {
        ageConfirmed: true,
        jurisdictionConfirmed: true,
        termsAccepted: true,
        privacyAccepted: true,
        marketingOptIn: false,
      },
    },
  });
  expect(onboard.ok()).toBeTruthy();
  const userId = needsUserId ? psql(`SELECT id FROM users WHERE handle = '${handle}'`) : '';
  return { did, token, handle, userId };
}

async function gate(page: Page) {
  const base = new URL(BASE);
  await page.context().addCookies([
    {
      name: 'gp_age_ok',
      value: `${Math.floor(Date.now() / 1000)}.PT`,
      domain: base.hostname,
      path: '/',
    },
  ]);
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'gp.cookieConsent',
      JSON.stringify({
        v: 1,
        at: '2026-12-01T00:00:00Z',
        functional: false,
        analytics: false,
        marketing: false,
      }),
    );
  });
}

async function signIn(page: Page, p: Player) {
  await gate(page);
  const base = new URL(BASE);
  await page
    .context()
    .addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem(
      'gp.devMockSession',
      JSON.stringify({ did, email: null, wallet: null }),
    );
  }, p.did);
  await page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

const publicJson = async (request: APIRequestContext, path: string) =>
  JSON.stringify(await (await request.get(`${API}${path}`)).json());

// ── tests ───────────────────────────────────────────────────────────────────────────────────────

test.describe('Winners Hall + Leaderboard — real settled results only', () => {
  test.setTimeout(180_000);

  test('a guest sees the latest round, real wins with a proof link on every row, URL filters and the verify page', async ({
    page,
  }) => {
    await gate(page);
    await page.goto('/winners');
    await expect(page.getByRole('heading', { name: 'Winners Hall', level: 1 })).toBeVisible();
    await expect(page.getByTestId('latest-round')).toContainText('Latest settled round');
    await expect(page.getByTestId('podium')).toBeVisible();
    await expect(page.getByTestId('stats-strip')).toContainText('Paid by the last');
    await expect(page.getByTestId('stats-strip')).toContainText('Draws you can re-compute');

    // every listed row is a real win with a proof link and a unit
    const rows = page.getByTestId('win-row');
    await expect(rows.first()).toBeVisible();
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    expect(await rows.getByTestId('proof-link').count()).toBe(n);
    await expect(page.getByTestId('wins-range')).toContainText(/Showing 1–\d+ of \d+ wins?/);
    await expect(page.getByTestId('wins')).toContainText('no cash value');

    // Global Pool scope → pool prizes in USDT of DEMO rounds, each with a link to its draw page
    await page.getByRole('tab', { name: 'Global Pool' }).click();
    await expect(page).toHaveURL(/scope=pool/);
    await page.getByRole('tab', { name: 'All time' }).click();
    await expect(page).toHaveURL(/period=all/);
    const poolRows = page.getByTestId('win-row');
    await expect(poolRows.first()).toContainText('USDT');
    await expect(poolRows.first().getByTestId('proof-link')).toHaveAttribute(
      'href',
      /\/pool\/rounds\/\d+\/verify$/,
    );
    const href = (await poolRows.first().getByTestId('proof-link').getAttribute('href'))!;
    const verify = await page.goto(href);
    expect(verify?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Games scope sorted by multiplier: every row is DEMO credits
    await page.goto('/winners?scope=games&period=all&sort=multiplier');
    const games = page.getByTestId('win-row');
    await expect(games.first()).toContainText('DEMO');
    const text = await page.getByTestId('wins-table').innerText();
    expect(text).not.toMatch(/\bUSDT\b/);
    // the Winners link in the sidebar is active and the leaderboard is one click away
    await expect(page.getByRole('link', { name: 'Leaderboards' }).first()).toBeVisible();
    await noOverflow(page);
  });

  test('the leaderboard ranks real aggregates; windows reset with a countdown, all time has none; metrics switch in the URL', async ({
    page,
  }) => {
    await gate(page);
    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Leaderboards', level: 1 })).toBeVisible();
    await expect(page.getByTestId('board-hero')).toContainText('Weekly board');
    await expect(page.getByRole('timer')).toBeVisible(); // a real reset time
    await expect(page.getByTestId('countdown')).toContainText('Resets in');
    const rows = page.getByTestId('board-row');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThan(0);
    await expect(page.getByTestId('standings')).toContainText('Ranked by wagered');
    // ranks are 1..n without gaps
    const ranks = (await rows.locator('td:first-child').allInnerTexts()).map(Number);
    expect(ranks).toEqual(ranks.map((_, i) => i + 1));

    await page.getByRole('tab', { name: 'Biggest win' }).click();
    await expect(page).toHaveURL(/metric=win/);
    await expect(page.getByTestId('standings')).toContainText('Ranked by biggest win');
    await expect(page.getByTestId('metric-help')).toContainText('payout includes the stake');

    await page.getByRole('tab', { name: 'All time' }).click();
    await expect(page).toHaveURL(/period=all/);
    await expect(page.getByTestId('board-hero')).toContainText('All time board');
    await expect(page.getByRole('timer')).toHaveCount(0); // no real end time → no countdown
    await expect(page.getByTestId('board-hero')).toContainText('Never resets');

    // the page is DEMO credits only
    expect(await page.getByTestId('community-page').innerText()).not.toMatch(/USDT/);
    await noOverflow(page);
  });
});

test.describe('Privacy: appear only by choice, hidden by default, gone at once when switched off', () => {
  test.setTimeout(240_000);

  // The huge settled win of the first test is a fixture, not history (fx22, runner#2): it belongs to this spec's own fresh player
  // and is removed again — before the run (a crashed earlier run) and after it — so the admin statistics and every later spec see the
  // database as they found it. The guard on game_results is switched off and on again inside ONE transaction (helpers/scratch-fixtures.ts).
  test.beforeAll(() => {
    removeSeededDemoWins();
  });
  test.afterAll(() => {
    removeSeededDemoWins();
    expect(gameResultsGuardEnabled(), 'the append-only guard on game_results is ON again').toBe(true);
  });

  test('a fresh player is hidden and unranked → opts in (masked, then handle) → appears → opts out → gone; the API never leaks the handle', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, true);
    const mask = `${p.handle[0]}****${p.handle[p.handle.length - 1]}`;
    // one huge settled win so the row is the first of "games, highest win first"
    const payout = (5_000_000_000 + Math.floor(Date.now() / 1000)).toFixed(2);
    // an integer-valued amount well inside double precision, formatted the way the page prints it
    const shown = Number(payout).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    seedSettledDemoWin(p.userId, '10.00', payout);
    await signIn(page, p);

    // 1) default OFF: the win is listed as "Hidden player" (amount public), the player is not ranked
    const top = () => page.getByTestId('win-row').first();
    await page.goto('/winners?scope=games&period=24h&sort=win');
    await expect(top()).toContainText('Hidden player');
    await expect(top().getByTestId('win-amount')).toHaveText(shown);
    // the shell shows the player's own handle to themselves; the board itself must not carry it
    expect(await page.getByTestId('community-page').getByTestId('wins').innerHTML()).not.toContain(
      p.handle,
    );
    await page.goto('/leaderboard?period=day');
    await expect(page.getByTestId('standing')).toContainText('not on the public board');
    await expect(page.getByTestId('standing-rank')).toHaveText('—');
    await expect(page.getByTestId('standing')).toContainText('visible only to you');
    await expect(page.getByTestId('standing')).toContainText('10.00'); // their own numbers, privately

    // 2) the setting: off, unchecked, the name choice disabled
    await page.goto('/account/notifications');
    const sw = page.locator('#show-on-boards');
    await expect(sw).toBeVisible({ timeout: 60_000 });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#name-style-handle')).toBeDisabled(); // the name choice is inert until the player opts in
    await expect(page.locator('#name-style-masked')).toBeDisabled();
    await expect(page.getByTestId('board-preview')).toContainText('not named on any public board');

    // 3) opt in → masked name (the safe style) on both boards
    const save = page.waitForResponse(
      (r) => r.url().includes('/community/preferences') && r.request().method() === 'PUT',
    );
    await sw.click();
    expect((await save).status()).toBe(200);
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('board-preview')).toContainText(`You appear as ${mask}`);
    await expect(page.locator('#name-style-masked')).toBeChecked();
    await page.goto('/winners?scope=games&period=24h&sort=win');
    await expect(top()).toContainText(mask);
    await expect(top()).not.toContainText('Hidden player');
    // the shell shows the player's own handle to themselves; the board itself must not carry it
    expect(await page.getByTestId('community-page').getByTestId('wins').innerHTML()).not.toContain(
      p.handle,
    );
    await page.goto('/leaderboard?period=day');
    await expect(page.getByTestId('standing-rank')).not.toHaveText('—');
    await expect(page.getByTestId('standing')).toContainText('on the public board');
    // The seeded daily board already lists ~20 opted-in DEMO personas, so a player with one small win is NOT on page 1
    // (verify2 runner#3). Never assume how many players are listed: take the rank from the API, check the "Your standing"
    // card says the same number, then open the page that holds it and look for the row there.
    const me = (await (
      await request.get(`${API}/community/leaderboard/me?period=day`, {
        headers: { authorization: `Bearer ${p.token}` },
      })
    ).json()) as { rank: number | null };
    expect(me.rank, 'an opted-in player with a settled win has a rank').not.toBeNull();
    await expect(page.getByTestId('standing-rank')).toContainText(String(me.rank));
    await openBoardPageOf(page, me.rank!);
    await expect(page.getByTestId('board-row').filter({ hasText: `${mask} (you)` })).toBeVisible();

    // 4) choose the handle explicitly → the handle is shown
    await page.goto('/account/notifications');
    await expect(page.locator('#show-on-boards')).toHaveAttribute('aria-checked', 'true', {
      timeout: 60_000,
    });
    const pick = page.waitForResponse(
      (r) => r.url().includes('/community/preferences') && r.request().method() === 'PUT',
    );
    await page.locator('label[for="name-style-handle"]').click();
    expect((await pick).status()).toBe(200);
    await expect(page.locator('#name-style-handle')).toBeChecked();
    await page.goto('/winners?scope=games&period=24h&sort=win');
    await expect(top()).toContainText(`@${p.handle}`);

    // 5) switch off → hidden again at once, on both boards and in the raw API answer
    await page.goto('/account/notifications');
    await expect(page.locator('#show-on-boards')).toHaveAttribute('aria-checked', 'true', {
      timeout: 60_000,
    });
    const off = page.waitForResponse(
      (r) => r.url().includes('/community/preferences') && r.request().method() === 'PUT',
    );
    await page.locator('#show-on-boards').click();
    expect((await off).status()).toBe(200);
    await expect(page.locator('#show-on-boards')).toHaveAttribute('aria-checked', 'false');
    await page.goto('/winners?scope=games&period=24h&sort=win');
    await expect(top()).toContainText('Hidden player');
    await page.goto('/leaderboard?period=day');
    await expect(page.getByTestId('standing')).toContainText('not on the public board');
    for (const path of [
      '/community/winners?scope=games&period=24h&sort=win&pageSize=50',
      '/community/winners/summary',
      '/community/leaderboard?period=day&metric=wagered&pageSize=50',
    ]) {
      const raw = await publicJson(request, path);
      expect(raw, path).not.toContain(p.handle);
      expect(raw, path).not.toContain(p.userId);
    }
  });

  test('a player on a break gets no play link, the boards stay readable, and they can still switch themselves off', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    const headers = { authorization: `Bearer ${p.token}` };
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers,
      data: { duration: '24h', confirm: true },
    });
    expect(brk.ok()).toBeTruthy();
    await signIn(page, p);
    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Leaderboards', level: 1 })).toBeVisible();
    await expect(page.getByTestId('board-optional')).toContainText(
      'You are on a break or self-excluded',
    );
    await expect(page.getByRole('link', { name: 'Play Orbit Rush' })).toHaveCount(0);
    await expect(page.getByTestId('board-row').first()).toBeVisible(); // still readable
    await expect(page.getByRole('link', { name: 'Set limits' })).toBeVisible();
    // opting in and out is never blocked by a break
    const on = await request.put(`${API}/community/preferences`, {
      headers,
      data: { showOnPublicBoards: true },
    });
    expect(on.status()).toBe(200);
    const off = await request.put(`${API}/community/preferences`, {
      headers,
      data: { showOnPublicBoards: false },
    });
    expect(off.status()).toBe(200);
    // and the API refuses an opt-in that is not explicit
    expect(
      (await request.put(`${API}/community/preferences`, { headers, data: {} })).status(),
    ).toBe(400);
  });
});

test.describe('States: error with retry, empty, rate limited, mobile', () => {
  test.setTimeout(180_000);

  test('a failing API shows an error with Try again (500, then recovery); an offline API says so', async ({
    page,
  }) => {
    await gate(page);
    let fail = true;
    await page.route('**/community/winners?*', (r) =>
      fail
        ? r.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                code: 'INTERNAL_ERROR',
                message: 'Something went wrong',
                statusCode: 500,
                requestId: 'req-e2e',
              },
            }),
          })
        : r.continue(),
    );
    await page.goto('/winners');
    await expect(page.getByTestId('latest-round')).toBeVisible(); // its own query is fine
    await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId('win-row')).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).first().click();
    await expect(page.getByTestId('win-row').first()).toBeVisible({ timeout: 60_000 });

    // offline: every community request aborts
    await page.unroute('**/community/winners?*');
    await page.route('**/community/leaderboard**', (r) => r.abort('connectionrefused'));
    await page.goto('/leaderboard');
    await expect(page.getByText(/offline/i).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
    await expect(page.getByTestId('board-row')).toHaveCount(0);
  });

  test('a 429 says so and counts down; an empty answer is an honest empty state with no placeholder rows', async ({
    page,
  }) => {
    await gate(page);
    await page.route('**/community/leaderboard**', (r) =>
      r.fulfill({
        status: 429,
        headers: { 'retry-after': '20' },
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests',
            statusCode: 429,
            requestId: 'req-429',
            details: { retryAfterSeconds: 20 },
          },
        }),
      }),
    );
    await page.goto('/leaderboard');
    await expect(page.getByText('Too many requests')).toBeVisible({ timeout: 60_000 });
    await page.unroute('**/community/leaderboard**');

    await page.route('**/community/winners?*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          serverTime: new Date().toISOString(),
          query: { scope: 'all', game: null, period: '7d', minPrize: '0', sort: 'newest' },
          from: null,
          total: 0,
          page: 1,
          pageSize: 12,
          rows: [],
        }),
      }),
    );
    await page.goto('/winners');
    await expect(page.getByTestId('wins-empty')).toContainText(
      'No settled wins in this period yet',
    );
    await expect(page.getByTestId('wins-empty')).toContainText('We never add placeholder rows');
    await expect(page.getByTestId('win-row')).toHaveCount(0);
    await expect(page.getByTestId('win-card')).toHaveCount(0);
  });

  test('mobile 390: no overflow, stacked cards, a Filters sheet that changes the URL, the boards and the setting', async ({
    browser,
    request,
  }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    const p = await createPlayer(request);
    await signIn(page, p);
    await page.goto('/winners');
    await expect(page.getByTestId('win-card').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('win-row').first()).toBeHidden(); // the table is the ≥ 1440 layout
    await noOverflow(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.getByTestId('filters-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('tab', { name: '30 days' }).click();
    await expect(page).toHaveURL(/period=30d/);
    await sheet.getByRole('button', { name: 'Pool Dice' }).click();
    await expect(page).toHaveURL(/game=pool-dice/);
    await sheet.getByRole('button', { name: /^Show / }).click();
    await expect(sheet).toBeHidden();
    // every tap target is at least 44 px tall (tabs, chips, buttons)
    for (const el of await page.getByRole('tab').all()) {
      if (await el.isVisible()) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    for (const el of await page.getByRole('button', { name: /^Filters/ }).all()) {
      expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.goto('/leaderboard');
    await expect(page.getByTestId('board-row-mobile').first()).toBeVisible({ timeout: 60_000 });
    await noOverflow(page);
    await page.goto('/account/notifications');
    await expect(page.locator('#show-on-boards')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#show-on-boards')).toHaveAttribute('aria-checked', 'false');
    await noOverflow(page);
    await ctx.close();
  });
});

test.describe('A member who has not finished onboarding (verify3 runner#0 / truth#0)', () => {
  test('/leaderboard shows the finish-setup prompt in "Your standing", never an empty skeleton, at 1440 / 768 / 390', async ({
    browser,
    request,
  }) => {
    const did = `did:privy:e2e-community-new-${uniq()}`;
    const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
    const { token } = (await tok.json()) as { token: string };
    await request.post(`${API}/auth/session`, { headers: { authorization: `Bearer ${token}` } }); // signed in, onboarding NOT done
    for (const width of [1440, 768, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1024 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await signIn(page, { did, token, handle: '', userId: '' });
      await page.goto('/leaderboard');
      await expect(page.getByTestId('standing-onboarding')).toContainText('Finish setting up your account to see your own standing');
      await expect(page.getByTestId('standing-onboarding').getByRole('link', { name: 'Finish setup' })).toHaveAttribute('href', '/onboarding');
      await expect(page.getByTestId('board-rules')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1000);
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      await noOverflow(page);
      await ctx.close();
    }
  });
});
