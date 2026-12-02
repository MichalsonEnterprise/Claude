/**
 * Games close-out pass 2 (key "games") against a running web (DEV MOCK auth) + API:
 *  G02  guests get the sign-in prompt on every play screen at 1440 and 390 — no skeleton waits on member queries
 *  G03  /games/twenty-one/rules has no horizontal overflow at 390
 *  G04  a break shows the shared ERR-05 cooling-off state in Pool Dice (withdraw first)
 *  Q28  Pool Dice (motion on): while the marker rolls, the balance shows the pre-roll balance minus the locked stake —
 *       the settled balance appears only together with the result
 *
 *   E2E_BASE_URL=http://localhost:3318 E2E_API_URL=http://localhost:4318 pnpm --filter @gp/web exec playwright test e2e/games-pass2.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-gp2-${uniq()}`;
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

/** PUB-22: the state a visitor has after confirming 18+ (guests only; members never get the browser gate). */
async function presetAgeGate(page: Page) {
  await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
}

const visibleSkeletons = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('[data-slot="skeleton"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }).length,
  );

const GUEST_PAGES: [string, string][] = [
  ['/games/pool-dice', 'Pool Dice'],
  ['/games/double-side', 'Double Side'],
  ['/games/pool-roulette', 'Pool Roulette'],
  ['/games/twenty-one', 'Twenty-One'],
];

for (const width of [1440, 390]) {
  test.describe(`G02 · guest play screens at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1024 } });
    for (const [path, name] of GUEST_PAGES) {
      test(`${path}: sign-in prompt, no skeleton left after 10 s`, async ({ page }) => {
        await presetAgeGate(page);
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole('heading', { name: `Sign in to play ${name}` })).toBeVisible();
        await expect.poll(() => visibleSkeletons(page), { timeout: 10_000 }).toBe(0);
      });
    }
  });
}

test.describe('G03 · Twenty-One rules at 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the page does not scroll sideways (the payout table scrolls inside its card)', async ({ page }) => {
    await presetAgeGate(page);
    await page.goto('/games/twenty-one/rules');
    await expect(page.getByTestId('bj-payout-table')).toBeVisible({ timeout: 60_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('G04 · a break in Pool Dice uses the shared ERR-05 state', () => {
  test.setTimeout(180_000);
  test('cooling-off: ERR-05 card over the stage, withdraw first, rolling refused', async ({ page, request }) => {
    const player = await createPlayer(request);
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: { authorization: `Bearer ${player.token}` },
      data: { duration: '24h', confirm: true },
    });
    expect(brk.ok()).toBeTruthy();
    await signIn(page, player);
    await page.goto('/games/pool-dice');
    const card = page.locator('[data-regulatory-state="cooling_off"]');
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(card.getByRole('heading', { name: /^You’re on a break until / })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Withdraw your balance' })).toBeVisible();
    await expect(page.getByTestId('dice-roll').locator('visible=true').first()).toBeDisabled();
  });
});

test.describe('Q28 · Pool Dice reveals the result only when the marker lands (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(180_000);

  test('mid-roll the balance shows 1,000.00 − stake; the settled balance appears with the result', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/pool-dice');
    const balance = page.getByTestId('demo-credits-balance').locator('visible=true').first();
    await expect(balance).toContainText('1,000.00', { timeout: 60_000 });

    // roll over 2.00 → 98 % win chance, so the settled balance (1,000.10) differs from the locked one (990.00)
    const target = page.getByTestId('dice-target');
    await target.fill('2.00');
    await target.blur();
    const roll = page.getByTestId('dice-roll').locator('visible=true').first();
    await expect(roll).toHaveText(/Roll over 2\.00 · 10\.00 DEMO/);

    // record every balance the page shows (and whether the result is out yet) from the click on
    await page.evaluate(() => {
      const w = window as unknown as { __gpSeen: { t: number; bal: string; banner: boolean }[] };
      w.__gpSeen = [];
      const sample = () => {
        const el = [...document.querySelectorAll<HTMLElement>('[data-testid="demo-credits-balance"]')].find(
          (e) => e.offsetParent !== null,
        );
        const bal = el?.textContent?.match(/[\d,]+\.\d{2}/)?.[0] ?? '';
        const banner = !!document.querySelector('[data-testid="result-banner"]');
        const last = w.__gpSeen[w.__gpSeen.length - 1];
        if (!last || last.bal !== bal || last.banner !== banner) w.__gpSeen.push({ t: performance.now(), bal, banner });
      };
      new MutationObserver(sample).observe(document.body, { subtree: true, childList: true, characterData: true });
      sample();
    });
    let answeredAt = 0;
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().endsWith('/games/pool-dice/bets')) answeredAt = Date.now();
    });
    await roll.click();
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    expect(answeredAt).toBeGreaterThan(0);
    expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(500); // ROLL_MS = 800 ms of marker motion

    const won = (await banner.getAttribute('data-result')) === 'win';
    await expect(balance).toContainText(won ? '1,000.10' : '990.00');
    const seen = await page.evaluate(
      () => (window as unknown as { __gpSeen: { bal: string; banner: boolean }[] }).__gpSeen,
    );
    const beforeResult = seen.filter((s) => !s.banner).map((s) => s.bal);
    // only the pre-roll balance and the locked stake are ever shown before the result
    expect(beforeResult.every((b) => b === '1,000.00' || b === '990.00'), JSON.stringify(seen)).toBe(true);
    expect(beforeResult, JSON.stringify(seen)).toContain('990.00');
  });
});
