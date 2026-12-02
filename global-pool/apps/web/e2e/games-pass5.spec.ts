/**
 * Games close-out pass 5 (key "games") against a running web (DEV MOCK auth) + API:
 *  P5-COPY-b  every page that mounts the GM-01 session bar — Pool Dice, Double Side (+ My flips, Fairness), Pool Roulette,
 *             Twenty-One (+ My hands), Orbit Rush (+ My bets) — never says "Your history and withdrawals stay available" /
 *             "aren't affected" next to a withdrawals hold, nor while the account status is unknown (the call fails);
 *             with a KNOWN-clear status the line is still there (positive control)
 *  P5-ORB     /games/orbit-rush with no live round (crash loop idle, socket silent): skeletons for the connecting window,
 *             then an explicit "Waiting for the next round" state with "Check again"; the check finds the round once there is one
 *
 *   E2E_BASE_URL=http://localhost:3318 E2E_API_URL=http://localhost:4318 pnpm --filter @gp/web exec playwright test e2e/games-pass5.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);
const CORS = { 'access-control-allow-origin': new URL(BASE).origin, 'access-control-allow-credentials': 'true' };

interface Player {
  did: string;
  token: string;
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-gp5-${uniq()}`;
  const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
  expect(tok.ok()).toBeTruthy();
  const { token } = (await tok.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  await request.post(`${API}/auth/session`, { headers });
  const onboard = await request.post(`${API}/auth/onboarding`, {
    headers,
    data: {
      handle: `e2e_${uniq()}`,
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
  return { did, token };
}

async function signIn(page: Page, p: Player) {
  const base = new URL(BASE);
  await page.context().addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem('gp.devMockSession', JSON.stringify({ did, email: null, wallet: null }));
  }, p.did);
  await page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

// ── P5-COPY-b ─────────────────────────────────────────────────────────────────────────────────

type Hold = 'held' | 'clear' | 'unknown';

/** What the page must never say next to a hold, or before the hold is known. */
const CLAIM = /withdrawals (are|aren’t) (not )?affected|withdrawals stay available|and withdrawals|Withdraw your balance|funds are not affected/i;

/**
 * A member whose daily DEMO loss limit (100.00) is reached, with the account-status answer controlled:
 * `held` = a withdrawals_frozen restriction, `clear` = the real (restriction-free) status, `unknown` = the call fails.
 */
async function lossLimited(page: Page, hold: Hold) {
  await page.route('**/games/credits', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const json = (await res.json()) as { session: { net: string; today: { net: string } } };
    json.session.net = '-1000.00';
    json.session.today.net = '-1000.00';
    return route.fulfill({ response: res, json });
  });
  // the API's GET /responsible-gaming only (not the web page of the same name, nor its RSC prefetches)
  await page.route((url) => url.origin === new URL(API).origin && url.pathname === '/responsible-gaming', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const json = (await res.json()) as { limits: unknown[] };
    json.limits = [
      {
        type: 'loss',
        period: 'day',
        limit: '100.00',
        minutes: null,
        used: '1000.00',
        remaining: '0.00',
        resetsAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
        pendingIncrease: null,
      },
    ];
    return route.fulfill({ response: res, json });
  });
  await page.route('**/auth/account-status', async (route) => {
    if (hold === 'unknown') {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'try again', statusCode: 503 } }),
      });
    }
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    if (hold === 'clear') return route.fulfill({ response: res, json });
    return route.fulfill({
      response: res,
      json: {
        ...json,
        gate: 'under_review',
        restrictions: [{ type: 'withdrawals_frozen', since: new Date().toISOString(), reference: 'RS-E2E-5' }],
        paused: { gaming: false, deposits: false, withdrawals: true },
      },
    });
  });
}

const PAGES: [string, string][] = [
  ['Pool Dice', '/games/pool-dice'],
  ['Double Side', '/games/double-side'],
  ['Double Side · My flips', '/games/double-side/my-flips'],
  ['Double Side · Fairness', '/games/double-side/fairness'],
  ['Pool Roulette', '/games/pool-roulette'],
  ['Twenty-One', '/games/twenty-one'],
  ['Twenty-One · My hands', '/games/twenty-one/my-hands'],
  ['Orbit Rush', '/games/orbit-rush'],
  ['Orbit Rush · My bets', '/games/orbit-rush/my-bets'],
];

for (const width of [1440, 390]) {
  test.describe(`P5-COPY-b · loss limit reached on every game page at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(420_000);

    for (const hold of ['held', 'unknown', 'clear'] as Hold[]) {
      test(`withdrawals status: ${hold}`, async ({ page, request }) => {
        const player = await createPlayer(request);
        await signIn(page, player);
        await lossLimited(page, hold);
        for (const [name, path] of PAGES) {
          await page.goto(path);
          // the session bar's loss-limit-reached line (a reached limit shows on every page that mounts the bar)
          const line = page.getByText(/^New bets are paused\. Your history/).locator('visible=true').first();
          await expect(line, `${name}: the session bar never reached the loss-limit state`).toBeVisible({ timeout: 60_000 });
          const text = await page.locator('main').innerText();
          if (hold === 'clear') {
            // positive control: with a KNOWN-clear status the bar may still name withdrawals
            await expect(line, name).toHaveText('New bets are paused. Your history and withdrawals stay available.');
          } else {
            await expect(line, name).toHaveText('New bets are paused. Your history stays available.');
            const claim = CLAIM.exec(text);
            expect(claim ? text.slice(Math.max(0, claim.index - 80), claim.index + 120) : null, `${name} (${hold})`).toBeNull();
          }
        }
      });
    }
  });
}

// ── P5-ORB ────────────────────────────────────────────────────────────────────────────────────

/**
 * "No live round": the REST state answers with no round and the socket stays connected but silent — exactly what a
 * stopped crash loop looks like, stubbed in the browser (no back door). `serveReal()` then lets the REST call through.
 */
async function noLiveRound(page: Page) {
  const state = { real: false };
  await page.route(/\/games\/orbit-rush\/state(\?.*)?$/, async (route) => {
    if (state.real) return route.continue();
    const res = await route.fetch();
    const json = (await res.json()) as Record<string, unknown>;
    return route.fulfill({ response: res, json: { ...json, round: null, multiplier: '1.00', elapsedMs: 0, bets: [], history: [] } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    // every `/crash` event (snapshot, phase, tick, bet …) is withheld; the connection itself, pings and acks pass
    server.onMessage((m) => {
      if (typeof m === 'string' && m.startsWith('42/crash,["crash:')) return;
      ws.send(m);
    });
    ws.onClose((code, reason) => void server.close({ code, reason }));
    server.onClose((code, reason) => void ws.close({ code, reason }));
  });
  return { serveReal: () => void (state.real = true) };
}

for (const width of [1440, 390]) {
  test.describe(`P5-ORB · /games/orbit-rush with no live round at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(180_000);

    test('skeletons for the connecting window, then an explicit state with "Check again" that finds the round', async ({
      page,
      request,
    }) => {
      // a member: a guest sits behind the 18+ / jurisdiction interstitial, which makes the page inert
      await signIn(page, await createPlayer(request));
      const loop = await noLiveRound(page);
      const t0 = Date.now();
      await page.goto('/games/orbit-rush');
      const game = page.getByTestId('crash-game');
      const unavailable = page.getByTestId('crash-live-unavailable');

      // the normal connecting window: the stage is skeletons, nothing explains anything yet
      await expect(game).toHaveAttribute('data-phase', 'loading', { timeout: 30_000 });
      await expect(game.locator('[data-slot="skeleton"]').first()).toBeVisible();
      await expect(unavailable).toHaveCount(0);

      // ~8 s without a round: the explicit state, no skeletons left in the stage, no invented data
      await expect(unavailable).toBeVisible({ timeout: 30_000 });
      const waited = Date.now() - t0;
      expect(waited, 'the explicit state appeared before the connecting window was over').toBeGreaterThanOrEqual(7_000);
      expect(waited, 'the explicit state took too long to appear').toBeLessThan(25_000);
      await expect(game).toHaveAttribute('data-phase', 'unavailable');
      await expect(unavailable).toHaveAttribute('data-state', 'waiting');
      await expect(unavailable).toContainText('Waiting for the next round');
      await expect(unavailable.getByRole('button', { name: 'Check again' })).toBeVisible();
      await expect(game.locator('[data-slot="skeleton"]')).toHaveCount(0);
      await expect(unavailable).not.toContainText(/\d\.\d\d×/);
      // nothing to bet on: the primary action says so and is disabled
      const cta = page.getByRole('button', { name: 'Waiting for the next round' }).locator('visible=true').first();
      await expect(cta).toBeDisabled();

      // the loop has started a round since: "Check again" finds it
      loop.serveReal();
      await unavailable.getByRole('button', { name: 'Check again' }).click();
      await expect(unavailable).toHaveCount(0, { timeout: 30_000 });
      await expect(game).toHaveAttribute('data-phase', /^(betting|running|crashed)$/);
    });
  });
}

test.describe('P5-ORB · a round that arrives inside the window never shows the explicit state', () => {
  test.setTimeout(120_000);

  test('the live API (crash loop on): the stage goes skeleton → round, never "Waiting for the next round"', async ({ page, request }) => {
    await signIn(page, await createPlayer(request));
    await page.goto('/games/orbit-rush');
    const game = page.getByTestId('crash-game');
    await expect(game).toHaveAttribute('data-phase', /^(betting|running|crashed)$/, { timeout: 30_000 });
    await expect(page.getByTestId('crash-live-unavailable')).toHaveCount(0);
    // and it stays that way past the wait
    await page.waitForTimeout(9_000);
    await expect(page.getByTestId('crash-live-unavailable')).toHaveCount(0);
  });
});
