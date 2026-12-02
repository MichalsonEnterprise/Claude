/**
 * Promotions (key "promotions", PROMO-01…05) against a running web (DEV MOCK auth) + API, with fresh DEMO players.
 * Happy path: hub → daily reward claimed ONCE per UTC day (a second API claim is a 409 ALREADY_CLAIMED, the reload
 * keeps it claimed) → Pool Dice wager mission completed with real engine bets and claimed → rakeback computed from
 * those bets and claimed once → welcome offer (consent unticked, bonus apart from the play balance, forfeit leaves the
 * play balance alone) → tournament (public board, public display off by default). Blocked path: a break disables every
 * claim in the UI and the API refuses it (403 SELF_EXCLUDED). Also: DEMO credits only (the USDT wallet is untouched, no
 * USDT in the copy), a failing API shows an error with Try again, and no page overflows at 390.
 *
 *   E2E_BASE_URL=http://localhost:3125 E2E_API_URL=http://localhost:4225 pnpm --filter @gp/web test:e2e -- e2e/promotions.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-promo-${uniq()}`;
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
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  await page
    .context()
    .addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem(
      'gp.devMockSession',
      JSON.stringify({ did, email: null, wallet: null }),
    );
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
  }, p.did);
  await page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

const auth = (p: Player) => ({ authorization: `Bearer ${p.token}` });
const key = () => `e2e-${uniq()}${uniq()}`;

async function dice(request: APIRequestContext, p: Player, stake: string) {
  const res = await request.post(`${API}/games/pool-dice/bets`, {
    headers: auth(p),
    data: { stake, params: { target: '50.50', condition: 'over' }, idempotencyKey: key() },
  });
  expect(res.status()).toBe(201);
}

const balance = async (request: APIRequestContext, p: Player) =>
  (
    (await (await request.get(`${API}/games/credits`, { headers: auth(p) })).json()) as {
      balance: string;
    }
  ).balance;

async function noOverflow(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

test.describe('Promotions — DEMO credits only (daily · missions · rakeback · welcome · tournament)', () => {
  test.setTimeout(300_000);

  test('a new player claims the daily reward once, completes a mission, claims rakeback, opts in and forfeits the welcome bonus', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    const walletBefore: unknown = await (
      await request.get(`${API}/wallet/balances`, { headers: auth(p) })
    ).json();
    await signIn(page, p);

    // PROMO-01 hub
    await page.goto('/promotions');
    await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
    await expect(page.getByTestId('promo-balances')).toContainText('1,000.00');
    await expect(page.getByTestId('offer-welcome-offer')).toContainText('opt-in, never pre-ticked');
    await expect(page.getByRole('link', { name: 'Terms apply' }).first()).toBeVisible();
    await expect(page.getByTestId('stat-ready')).toContainText('0.50');

    // PROMO-02 daily reward — claimed once
    await page.goto('/promotions/daily');
    await expect(page.getByRole('heading', { name: 'Today’s reward' })).toBeVisible();
    await expect(page.getByTestId('daily-amount')).toContainText('0.50');
    await expect(page.getByTestId('daily-reset')).toContainText('server time');
    await page.getByTestId('claim-daily').click();
    await expect(page.getByTestId('claim-daily')).toBeDisabled();
    await expect(page.getByTestId('claim-daily')).toContainText('Already claimed today');
    await expect(page.getByTestId('promo-balances')).toContainText('1,000.50');
    expect(await balance(request, p)).toBe('1000.50');
    const again = await request.post(`${API}/promotions/daily/claim`, {
      headers: auth(p),
      data: { idempotencyKey: key() },
    });
    expect(again.status()).toBe(409);
    expect(
      ((await again.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe('ALREADY_CLAIMED');
    await page.reload();
    await expect(page.getByTestId('claim-daily')).toContainText('Already claimed today');
    expect(await balance(request, p)).toBe('1000.50');

    // missions + rakeback from REAL engine bets (Pool Dice wager mission: 100.00)
    for (let i = 0; i < 10; i++) await dice(request, p, '10.00');
    await page.reload();
    const mission = page.getByTestId('mission-pool-dice-wager-100');
    await expect(mission).toContainText('Completed');
    await mission.getByRole('button', { name: 'Claim 1.50' }).click();
    await expect(mission).toContainText('Claimed');
    const afterMission = await balance(request, p);

    await page.goto('/promotions/rakeback');
    await expect(page.getByTestId('rakeback-amount')).toContainText('0.05'); // 100.00 × 1.00 % × 5 %
    await expect(page.getByText('Total house edge × 5%')).toBeVisible();
    await page.getByTestId('claim-rakeback').click();
    await expect(page.getByTestId('claim-rakeback')).toContainText('Nothing to claim yet');
    expect(Number(await balance(request, p)) - Number(afterMission)).toBeGreaterThan(0);

    // PROMO-05 welcome offer: consent is never pre-ticked
    await page.goto('/promotions/welcome');
    const consent = page.getByTestId('welcome-consent');
    await expect(consent).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('welcome-opt-in')).toBeDisabled();
    await consent.click();
    await expect(consent).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('welcome-opt-in').click();
    await expect(page.getByTestId('welcome-active')).toBeVisible();
    await expect(page.getByTestId('bonus-balance')).toContainText('50.00');
    await expect(page.getByTestId('promo-balances')).toContainText('Bonus balance');
    // max bet 5.00 while the bonus is active — refused before it is placed
    const tooBig = await request.post(`${API}/games/pool-dice/bets`, {
      headers: auth(p),
      data: {
        stake: '5.01',
        params: { target: '50.50', condition: 'over' },
        idempotencyKey: key(),
      },
    });
    expect(tooBig.status()).toBe(400);
    expect(
      ((await tooBig.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe('BONUS_MAX_BET');
    await dice(request, p, '5.00');
    await page.reload();
    await expect(page.getByTestId('wagered')).toContainText('5.00');
    // forfeit: only the bonus is removed — the play balance is exactly what it was
    const beforeForfeit = await balance(request, p);
    await page.getByTestId('forfeit-open').click();
    await expect(page.getByRole('dialog')).toContainText('Your play balance is not changed');
    await page.getByTestId('forfeit-confirm').click();
    await expect(page.getByTestId('welcome-closed')).toContainText('Bonus forfeited');
    expect(await balance(request, p)).toBe(beforeForfeit);

    // PROMO-04 tournament: public board, display off by default
    await page.goto('/promotions/tournament');
    await expect(
      page.getByRole('heading', { name: 'Orbit Rush Sprint', exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('prize-pool')).toContainText('2,500.00');
    await expect(page.getByTestId('tour-countdown')).toBeVisible();
    const display = page.getByTestId('public-display');
    await expect(display).toHaveAttribute('aria-checked', 'false');
    await display.click();
    await expect(display).toHaveAttribute('aria-checked', 'true');
    const pref = (await (
      await request.get(`${API}/promotions/preferences`, { headers: auth(p) })
    ).json()) as { leaderboardPublic: boolean };
    expect(pref.leaderboardPublic).toBe(true);

    // DEMO only: the USDT wallet never moved and the copy never talks about USDT
    const walletAfter: unknown = await (
      await request.get(`${API}/wallet/balances`, { headers: auth(p) })
    ).json();
    expect(walletAfter).toEqual(walletBefore);
    for (const path of [
      '/promotions',
      '/promotions/daily',
      '/promotions/rakeback',
      '/promotions/welcome',
      '/promotions/tournament',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      const text = (await page.locator('main').innerText()).replace(
        'exchanged for USDT or anything else',
        '',
      );
      expect(text, path).not.toMatch(/USDT/);
      expect(text, path).toContain('DEMO');
    }
  });

  test('a break pauses every claim: the pages explain it, the buttons are disabled and the API answers 403', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    const br = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: auth(p),
      data: { duration: '24h', confirm: true },
    });
    expect(br.ok()).toBeTruthy();
    await signIn(page, p);

    await page.goto('/promotions/daily');
    await expect(page.getByTestId('promo-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('claim-daily')).toBeDisabled();
    await expect(page.getByTestId('claim-daily')).toContainText('Claims are paused');
    const claim = await request.post(`${API}/promotions/daily/claim`, {
      headers: auth(p),
      data: { idempotencyKey: key() },
    });
    expect(claim.status()).toBe(403);
    expect(((await claim.json()) as { error: { code: string } }).error.code).toBe('SELF_EXCLUDED');

    await page.goto('/promotions/welcome');
    await expect(page.getByTestId('promo-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('welcome-opt-in')).toBeDisabled();
    await expect(page.getByTestId('welcome-consent')).toBeDisabled();

    await page.goto('/promotions/rakeback');
    await expect(page.getByTestId('promo-blocked')).toBeVisible();
    expect(await balance(request, p)).toBe('1000.00');
  });

  test('a failing API shows an error with Try again (never an endless skeleton); a guest sees the public pages', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    await signIn(page, p);
    await page.route(`${API}/promotions/daily`, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 },
        }),
      }),
    );
    await page.goto('/promotions/daily');
    await expect(page.getByRole('button', { name: /Try again/i }).first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText('aria-busy')).toHaveCount(0);

    // guest: public tournament board and the welcome terms need no account
    const guest = await page
      .context()
      .browser()!
      .newContext({ viewport: { width: 1440, height: 1024 } });
    const gp = await guest.newPage();
    await gp.addInitScript(() => {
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
      // the PUB-22 age gate is a separate, already-tested interstitial: confirm it as a visitor would
      window.localStorage.setItem(
        'gp.ageGate',
        JSON.stringify({ confirmedAt: new Date().toISOString(), country: 'PT' }),
      );
    });
    await gp.goto((process.env.E2E_BASE_URL ?? 'http://localhost:3000') + '/promotions/tournament');
    await expect(gp.getByRole('heading', { name: 'Orbit Rush Sprint', exact: true })).toBeVisible();
    await expect(gp.getByText('Sign in to see your rank')).toBeVisible();
    await gp.goto((process.env.E2E_BASE_URL ?? 'http://localhost:3000') + '/promotions/welcome');
    await expect(gp.getByRole('heading', { name: 'Key terms' })).toBeVisible();
    await expect(gp.getByRole('button', { name: 'Sign in to opt in' })).toBeVisible();
    await gp.goto((process.env.E2E_BASE_URL ?? 'http://localhost:3000') + '/promotions/terms');
    await expect(gp.getByRole('heading', { name: 'Promotion terms', level: 1 })).toBeVisible();
    await expect(gp.getByTestId('promo-terms-headline')).toContainText('never bought, withdrawn or converted');
    await guest.close();
  });

  test('every promotions page fits a 390 px phone (no horizontal overflow)', async ({
    browser,
    request,
  }) => {
    const p = await createPlayer(request);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await signIn(page, p);
    for (const path of [
      '/promotions',
      '/promotions/daily',
      '/promotions/rakeback',
      '/promotions/tournament',
      '/promotions/welcome',
      '/promotions/terms',
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await noOverflow(page);
    }
    await ctx.close();
  });
});
