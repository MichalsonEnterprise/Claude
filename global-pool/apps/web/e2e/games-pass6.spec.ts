/**
 * Games close-out pass 6 (key "games") against a running web (DEV MOCK auth) + API:
 *  P6-ORBR  /games/orbit-rush, error state ("We couldn't load the live round"): with REST failing and the socket
 *           connected but silent, "Try again" must re-fetch the live state — it did nothing (CrashLiveClient.retryNow()
 *           returns early for a connected socket) even after REST had recovered. Stubbed in the browser (no back door).
 *
 *   E2E_BASE_URL=http://localhost:3318 E2E_API_URL=http://localhost:4318 pnpm --filter @gp/web exec playwright test e2e/games-pass6.spec.ts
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
  const did = `did:privy:e2e-gp6-${uniq()}`;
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

/**
 * REST `GET /games/orbit-rush/state` answers 500 until `rest.failing` is cleared (then the real API answers), and the
 * `/crash` socket connects but stays silent — every `crash:*` event (snapshot, phase, tick, bet …) is withheld, the
 * connection itself, pings and acks pass. `rest.calls` counts the REST requests the page made.
 */
async function failingRestSilentSocket(page: Page) {
  const rest = { failing: true, calls: 0 };
  await page.route(/\/games\/orbit-rush\/state(\?.*)?$/, async (route) => {
    rest.calls += 1;
    if (!rest.failing) return route.continue();
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', statusCode: 500 } }),
    });
  });
  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      if (typeof m === 'string' && m.startsWith('42/crash,["crash:')) return;
      ws.send(m);
    });
    ws.onClose((code, reason) => void server.close({ code, reason }));
    server.onClose((code, reason) => void ws.close({ code, reason }));
  });
  return rest;
}

for (const width of [1440, 390]) {
  test.describe(`P6-ORBR · /games/orbit-rush error state at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(180_000);

    test('REST failed + socket connected but silent: "Try again" re-fetches, and leaves the error state once REST recovers', async ({
      page,
      request,
    }) => {
      // a member: a guest sits behind the 18+ / jurisdiction interstitial, which makes the page inert
      await signIn(page, await createPlayer(request));
      const rest = await failingRestSilentSocket(page);
      await page.goto('/games/orbit-rush');
      const game = page.getByTestId('crash-game');

      // The first REST call fails. Depending on whether the socket connects before or after it, the stage is the error
      // state right away, or — the socket's connect clears the load error — the "no live round" state, whose "Check again"
      // re-fetches REST (still failing) and lands in the error state. Only an error state with the socket CONNECTED (and
      // silent) is the scenario: the error shown before the socket connects (link "connecting") is not.
      await expect
        .poll(
          async () => {
            const phase = await game.getAttribute('data-phase');
            const link = await game.getAttribute('data-link');
            if (phase === 'unavailable') {
              await page
                .getByTestId('crash-live-unavailable')
                .getByRole('button', { name: 'Check again' })
                .click({ timeout: 2_000 })
                .catch(() => undefined);
            }
            return phase === 'error' && link === 'live';
          },
          { timeout: 90_000, intervals: [500, 1_000], message: 'never reached the error state with a connected socket' },
        )
        .toBe(true);
      await expect(game).toHaveAttribute('data-phase', 'error');
      await expect(game).toHaveAttribute('data-link', 'live'); // the socket is connected (and silent)
      const tryAgain = game.getByRole('button', { name: 'Try again' });
      await expect(tryAgain).toBeVisible();

      // REST still failing: "Try again" does something — it asks the API again — and the error state stays
      let before = rest.calls;
      await tryAgain.click();
      await expect.poll(() => rest.calls, { message: '"Try again" never re-fetched the live state' }).toBeGreaterThan(before);
      await expect(game).toHaveAttribute('data-phase', 'error');

      // REST recovers: "Try again" gets the page out of the error state (it stayed stuck on the early return before)
      rest.failing = false;
      before = rest.calls;
      await tryAgain.click();
      await expect.poll(() => rest.calls).toBeGreaterThan(before);
      await expect(game).not.toHaveAttribute('data-phase', 'error', { timeout: 15_000 });
      await expect(game.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      // the answer is in: a round (loop on) or the explicit "no live round" state after the bounded wait (loop idle)
      await expect(game).toHaveAttribute('data-phase', /^(unavailable|betting|running|crashed)$/, { timeout: 30_000 });
    });
  });
}
