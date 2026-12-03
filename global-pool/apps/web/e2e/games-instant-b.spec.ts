/**
 * Fortune Ring (GM-06) + Pool Keno (GM-07) against a running web (DEV MOCK auth) + API, with a fresh DEMO player each:
 * lobby tile → game (DEMO credits · no cash value, Fees 0.00, "You can lose your stake.") → one real bet (server side:
 * balance = 1,000.00 + net, USDT wallet untouched, fee 0.00) → result banner from the SETTLED bet only → a dropped
 * response replayed with the same idempotency key (exactly one bet) → auto-play guardrails (required stop-loss,
 * UNTICKED confirmation, constant stake) → history (filters by net result) → Fairness (rotate & reveal, browser
 * re-derivation of the segment / of all 10 drawn numbers, a tampered seed fails) → details page offers "Play (DEMO credits)".
 * Motion ON: the ring turns 4.5 s and the 10 numbers appear one by one; balance, history and result stay hidden until
 * the last frame. Blocked / error states: cooling-off (server 403 SELF_EXCLUDED + ERR-05 card), credits unavailable (503),
 * insufficient DEMO credits (no bet request leaves the page), guest. REAL_MONEY_ENABLED=false → 403.
 *
 *   E2E_BASE_URL=http://localhost:3123 E2E_API_URL=http://localhost:4223 pnpm --filter @gp/web exec playwright test e2e/games-instant-b.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
}
interface BetOut {
  id: string;
  ref: string;
  win: boolean;
  net: string;
  payout: string;
  stake: string;
  fee: string;
  currency: string;
  multiplier: string;
  params: Record<string, unknown>;
  outcome: Record<string, unknown> & { segment?: number; segments?: number; multiplier?: string; picks?: number[]; drawn?: number[]; hits?: number[] };
  fairness: { nonce: number };
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-ib-${uniq()}`;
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
      consents: { ageConfirmed: true, jurisdictionConfirmed: true, termsAccepted: true, privacyAccepted: true, marketingOptIn: false },
    },
  });
  expect(onboard.ok()).toBeTruthy();
  return { did, token };
}

async function signIn(page: Page, p: Player) {
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  await page.context().addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem('gp.devMockSession', JSON.stringify({ did, email: null, wallet: null }));
  }, p.did);
  await page.route('**/auth/new-device-alerts', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

const visible = (page: Page, testId: string) => page.getByTestId(testId).locator('visible=true').first();
const balanceChip = (page: Page) => visible(page, 'demo-credits-balance');
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2 });

const authHeaders = (p: Player) => ({ authorization: `Bearer ${p.token}` });
const betsOf = async (request: APIRequestContext, p: Player, slug: string): Promise<BetOut[]> =>
  ((await (await request.get(`${API}/games/${slug}/bets?pageSize=50`, { headers: authHeaders(p) })).json()) as { items: BetOut[] }).items;
const creditsOf = async (request: APIRequestContext, p: Player) =>
  (await (await request.get(`${API}/games/credits`, { headers: authHeaders(p) })).json()) as { balance: string; currency: string; cashValue: boolean };
const placeApi = (request: APIRequestContext, p: Player, slug: string, params: Record<string, unknown>, stake = '1.00') =>
  request.post(`${API}/games/${slug}/bets`, { headers: authHeaders(p), data: { stake, params, currency: 'DEMO', idempotencyKey: `e2e-${slug}-${uniq()}` } });
const walletOf = async (request: APIRequestContext, p: Player): Promise<unknown> =>
  (await request.get(`${API}/wallet/balances`, { headers: authHeaders(p) })).json();

const board = (page: Page) => page.getByTestId('keno-board');
const cell = (page: Page, n: number) => board(page).locator(`[data-n="${n}"]`);
const pickNumbers = async (page: Page, nums: number[]) => {
  for (const n of nums) await cell(page, n).click();
};

// ── Fortune Ring ───────────────────────────────────────────────────────────────────────────────

test.describe('Fortune Ring — spin → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player spins with DEMO credits, replays a dropped response, auto-plays within the guardrails and verifies every spin', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    const walletBefore = await walletOf(request, player);

    // Server-side guard: a real-money currency is impossible (REAL_MONEY_ENABLED=false).
    const realMoney = await request.post(`${API}/games/fortune-ring/bets`, {
      headers: authHeaders(player),
      data: { stake: '1.00', currency: 'USDT', params: { risk: 'medium', segments: 30 }, idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(((await realMoney.json()) as { error: { code: string } }).error.code).toBe('REAL_MONEY_DISABLED');
    expect(await betsOf(request, player, 'fortune-ring')).toHaveLength(0);

    await signIn(page, player);

    // lobby tile → Fortune Ring (a play screen exists, so the tile links to it)
    await page.goto('/games');
    await page.getByRole('link', { name: /^Fortune Ring — / }).first().click();
    await expect(page).toHaveURL(/\/games\/fortune-ring$/);

    // GM-06 bet interface
    await expect(page.getByRole('heading', { level: 1, name: 'Fortune Ring' })).toBeVisible();
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('Before you spin')).toBeVisible();
    await expect(page.getByText('Fees').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('You can lose your stake.').locator('visible=true').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your session' })).toBeVisible();
    const ring = page.getByTestId('ring-wheel');
    await expect(ring.locator('[data-segment]')).toHaveCount(30);
    const legend = page.getByTestId('ring-legend');
    await expect(legend).toContainText('15 of 30 · 50.00%');
    await expect(legend).toContainText('6 of 30 · 20.00%');
    await expect(legend).toContainText('1 of 30 · 3.33%');
    await expect(legend).toContainText('5 of 30 · 16.67%');
    await expect(legend).toContainText('3 of 30 · 10.00%');
    await expect(page.getByText('3.00× · 10.00% chance').first()).toBeVisible();
    await expect(page.getByText('15 of 30 · 50.00%').first()).toBeVisible();
    await expect(page.getByText('99.000%').first()).toBeVisible(); // exact RTP of the ring
    const spinBtn = page.getByTestId('ring-spin').locator('visible=true').first();
    await expect(spinBtn).toHaveText('Spin · 10.00 DEMO');

    // risk + segments change the published ring
    await page.getByTestId('ring-risk-high').click();
    await expect(page.getByTestId('ring-risk-high')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('ring-segments').click();
    await page.getByRole('option', { name: /^50\b/ }).click();
    await expect(ring.locator('[data-segment]')).toHaveCount(50);
    await expect(legend).toContainText('49.50×');
    await expect(legend).toContainText('49 of 50 · 98.00%');
    // keyboard: the Risk radiogroup moves with the arrow keys
    await page.getByTestId('ring-risk-high').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('ring-risk-medium')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('ring-risk-low')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('ring-risk-medium').click();
    await page.getByTestId('ring-segments').click();
    await page.getByRole('option', { name: /^30\b/ }).click();
    await expect(ring.locator('[data-segment]')).toHaveCount(30);
    await expect(legend).toContainText('1.70×');

    // spin once (reduced motion → instant landing)
    await spinBtn.click();
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    let bets = await betsOf(request, player, 'fortune-ring');
    expect(bets).toHaveLength(1);
    const bet = bets[0]!;
    expect(bet).toMatchObject({ fee: '0.00', currency: 'DEMO', stake: '10.00' });
    expect(bet.params).toMatchObject({ risk: 'medium', segments: 30 });
    const net = Number(bet.net);
    // the banner and the wheel name the segment the server settled; nothing under 0× is called a win
    await expect(banner).toHaveAttribute('data-result', net > 0 ? 'profit' : net === 0 ? 'even' : 'none');
    if (net <= 0) await expect(banner).not.toContainText('You won');
    await expect(banner).toContainText(`segment ${(bet.outcome.segment ?? 0) + 1} of 30`);
    await expect(page.getByTestId('ring-stage')).toHaveAttribute('data-state', 'landed');
    await expect(page.getByTestId('ring-landed-segment')).toHaveCount(1);
    await expect(page.getByTestId('ring-pill')).toContainText(`Landed on segment ${(bet.outcome.segment ?? 0) + 1}`);
    await expect(page.getByTestId('ring-readout')).toContainText(`${Number(bet.outcome.multiplier).toFixed(2)}×`);
    const credits = await creditsOf(request, player);
    expect(credits).toMatchObject({ currency: 'DEMO', cashValue: false });
    expect(Number(credits.balance)).toBeCloseTo(1000 + net, 2);
    await expect(balanceChip(page)).toContainText(fmt(Number(credits.balance)));
    expect(await walletOf(request, player)).toEqual(walletBefore);

    // connection lost: the response is dropped once → the retry reuses the SAME idempotency key → one bet
    const keys: string[] = [];
    let dropped = false;
    await page.route('**/games/fortune-ring/bets', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      if (!dropped) {
        dropped = true;
        await route.fetch(); // the server settles the spin …
        return route.abort('connectionreset'); // … but the browser never sees the answer
      }
      return route.continue();
    });
    await spinBtn.click();
    await expect(page.getByText(/Connection lost/).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await betsOf(request, player, 'fortune-ring')).length, { timeout: 60_000 }).toBe(2);
    await expect(page.getByTestId('ring-caption')).toContainText('Ready for the next spin', { timeout: 60_000 });
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    expect(await betsOf(request, player, 'fortune-ring')).toHaveLength(2);
    await page.unroute('**/games/fortune-ring/bets');

    // auto-play: required stop-loss, UNTICKED confirmation, constant stake
    await page.getByRole('radio', { name: 'auto' }).click();
    const start = page.getByRole('button', { name: 'Start auto-play' });
    await expect(start).toBeDisabled();
    await page.getByLabel('Number of spins').fill('3');
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await page.getByLabel(/Stop-loss/).fill('100.00');
    await expect(start).toBeDisabled(); // still unticked
    await page.getByRole('checkbox').check();
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByTestId('auto-progress')).toContainText('3 spins', { timeout: 60_000 });
    bets = await betsOf(request, player, 'fortune-ring');
    expect(bets).toHaveLength(5);
    expect(new Set(bets.map((b) => b.stake))).toEqual(new Set(['10.00'])); // never raised after a loss
    await page.getByRole('radio', { name: 'manual' }).click();

    // My spins (from "View all")
    await page.getByRole('link', { name: /View all/ }).click();
    await expect(page).toHaveURL(/\/games\/fortune-ring\/my-bets$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My spins' })).toBeVisible();
    const row = (ref: string) => page.getByRole('button', { name: `Verify ${ref}` });
    for (const b of bets) await expect(row(b.ref)).toBeVisible();
    // the outcome chips filter by NET result
    const lost = bets.filter((b) => Number(b.net) < 0);
    const won = bets.filter((b) => Number(b.net) > 0);
    if (lost.length) {
      await page.getByRole('button', { name: 'No win' }).click();
      for (const b of lost) await expect(row(b.ref)).toBeVisible();
      for (const b of won) await expect(row(b.ref)).toHaveCount(0);
      await page.getByRole('button', { name: 'No win' }).click();
    }
    // search by reference
    await page.getByLabel('Search spin ID or nonce').fill(bets[0]!.ref);
    await expect(row(bets[0]!.ref)).toBeVisible();
    await expect(row(bets[1]!.ref)).toHaveCount(0, { timeout: 10_000 });
    await row(bets[0]!.ref).click();
    const detail = page.getByTestId('spin-detail');
    await expect(detail).toContainText(`segment ${(bets[0]!.outcome.segment ?? 0) + 1} of 30`);

    // Fairness: secret seed → rotate & reveal → the segment recomputed → tamper → restore
    await page.getByRole('link', { name: 'Verify this spin' }).click();
    await expect(page).toHaveURL(new RegExp(`/games/fortune-ring/fairness\\?bet=${bets[0]!.id}`));
    await expect(page.getByText('The server seed of this pair is still secret.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();
    await expect(page.getByTestId('verify-computed')).toContainText(`segment ${(bets[0]!.outcome.segment ?? 0) + 1}`);
    await expect(page.getByTestId('segment-derivation')).toBeVisible();
    await expect(page.getByTestId('segment-derivation-summary')).toContainText('reproduces the recorded spin');
    const seed = page.getByTestId('verify-server-seed');
    const full = await seed.inputValue();
    expect(full).toMatch(/^[0-9a-f]{64}$/);
    await seed.fill(full.slice(0, 63));
    await expect(page.getByTestId('verify-failed')).toContainText('63 characters');
    await page.getByRole('button', { name: `Use the seeds of ${bets[0]!.ref}` }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();

    // Rules & payouts: the details page offers to play with DEMO credits
    await page.getByRole('link', { name: 'Rules & payouts' }).first().click();
    await expect(page).toHaveURL(/\/games\/fortune-ring\/details$/);
    await expect(page.getByText('15 of 30').first()).toBeVisible(); // computed Medium · 30 table
    await expect(page.getByText('3.33%').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Play \(DEMO credits\)/ }).first()).toHaveAttribute('href', '/games/fortune-ring');
  });
});

test.describe('Fortune Ring — the ring turns for 4.5 s and nothing reveals the result early (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(180_000);

  test('balance, history and the banner stay hidden until the ring has stopped on the server’s segment', async ({ page, request }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/fortune-ring');
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('No spins yet — play one spin and it appears here.')).toBeVisible();

    let answeredAt = 0;
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().endsWith('/games/fortune-ring/bets')) answeredAt = Date.now();
    });
    await page.getByTestId('ring-spin').locator('visible=true').first().click();
    await expect.poll(() => answeredAt, { timeout: 30_000 }).toBeGreaterThan(0);

    // mid-spin (the server already settled it): the stake is shown as locked, the outcome nowhere
    await expect(page.getByTestId('ring-stage')).toHaveAttribute('data-state', 'spinning');
    await expect(page.getByTestId('ring-pill')).toContainText('Spinning · lands in');
    await expect(page.getByTestId('ring-status')).toHaveText('Spinning…');
    await expect(balanceChip(page)).toContainText('990.00');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await expect(page.getByTestId('ring-landed-segment')).toHaveCount(0);
    await expect(page.getByTestId('ring-readout')).toContainText('Result already fixed by your seeds');
    await expect(page.getByText('No spins yet — play one spin and it appears here.')).toBeVisible();

    // landed: banner, real balance and the recent strip appear together, after the full 4.5 s
    await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(4_000);
    const [bet] = await betsOf(request, player, 'fortune-ring');
    await expect(balanceChip(page)).toContainText(fmt(1000 + Number(bet!.net)));
    await expect(page.getByText('No spins yet — play one spin and it appears here.')).toHaveCount(0);
    await expect(page.getByTestId('ring-stage')).toHaveAttribute('data-state', 'landed');
    await expect(page.getByTestId('ring-pill')).toContainText(`Landed on segment ${(bet!.outcome.segment ?? 0) + 1}`);
  });
});

// ── Pool Keno ──────────────────────────────────────────────────────────────────────────────────

test.describe('Pool Keno — pick → draw → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player picks numbers, bets DEMO credits, replays a dropped response, auto-plays within the guardrails and verifies the draw', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    const walletBefore = await walletOf(request, player);

    const realMoney = await request.post(`${API}/games/pool-keno/bets`, {
      headers: authHeaders(player),
      data: { stake: '1.00', currency: 'USDT', params: { picks: [1, 2, 3], risk: 'classic' }, idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(((await realMoney.json()) as { error: { code: string } }).error.code).toBe('REAL_MONEY_DISABLED');
    expect(await betsOf(request, player, 'pool-keno')).toHaveLength(0);

    await signIn(page, player);
    await page.goto('/games');
    await page.getByRole('link', { name: /^Pool Keno — / }).first().click();
    await expect(page).toHaveURL(/\/games\/pool-keno$/);

    // GM-07 interface: an empty board, no table claimed, the bet is not offered
    await expect(page.getByRole('heading', { level: 1, name: 'Pool Keno' })).toBeVisible();
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('Before you bet', { exact: true })).toBeVisible();
    await expect(page.getByText('You can lose your stake.').locator('visible=true').first()).toBeVisible();
    await expect(board(page).locator('[data-n]')).toHaveCount(40);
    await expect(page.getByTestId('keno-pick-count')).toHaveText('0 of 10');
    const bet = page.getByTestId('keno-bet').locator('visible=true').first();
    await expect(bet).toBeDisabled();
    await expect(bet).toHaveText('Pick 1–10 numbers to bet');
    await expect(page.getByTestId('keno-paytable')).toContainText('Pick 1–10 numbers to see what each number of hits pays');

    // picking: 6 numbers → the designed GM-07 table appears with exact chances
    await pickNumbers(page, [3, 11, 17, 24, 30, 38]);
    await expect(page.getByTestId('keno-pick-count')).toHaveText('6 of 10');
    await expect(page.getByTestId('keno-pick-list')).toHaveText('3 · 11 · 17 · 24 · 30 · 38');
    await expect(cell(page, 3)).toHaveAttribute('aria-pressed', 'true');
    const pay = page.getByTestId('keno-paytable');
    await expect(pay).toContainText('Payout for 6 picks · Classic risk');
    for (const t of ['0.00×', '1.10×', '2.50×', '9.00×', '45.00×', '300.00×', '15.47%', '37.13%', '32.13%', '12.69%', '2.38%', '0.197%', '0.0055%'])
      await expect(pay).toContainText(t);
    await expect(page.getByText('300.00× · 6 of 6 hits').first()).toBeVisible();
    await expect(page.getByText('With 6 picks, 0 or 1 hit (52.60% of draws) pays nothing.').first()).toBeVisible();
    await expect(page.getByText('98.997%').first()).toBeVisible(); // exact RTP of the table
    await expect(bet).toBeEnabled();
    await expect(bet).toHaveText('Bet 1.00 DEMO · 6 picks');

    // un-pick, the 10-number limit (refused, never swapped), Clear, Quick pick, keyboard
    await cell(page, 38).click();
    await expect(page.getByTestId('keno-pick-count')).toHaveText('5 of 10');
    await pickNumbers(page, [38, 1, 2, 4, 5]);
    await expect(page.getByTestId('keno-pick-count')).toHaveText('10 of 10');
    await cell(page, 40).click({ force: true });
    await expect(page.getByTestId('keno-pick-count')).toHaveText('10 of 10');
    await expect(cell(page, 40)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('keno-pick-note')).toContainText('You can pick up to 10 numbers');
    await page.getByTestId('keno-clear').click();
    await expect(page.getByTestId('keno-pick-count')).toHaveText('0 of 10');
    await page.getByTestId('keno-quick-pick').click();
    await expect(page.getByTestId('keno-pick-count')).toHaveText('6 of 10'); // the designed pick count
    await page.getByTestId('keno-clear').click();
    await cell(page, 20).focus();
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 21)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 29)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(cell(page, 29)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Home');
    await expect(cell(page, 1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('keno-pick-count')).toHaveText('2 of 10');
    await page.getByTestId('keno-clear').click();

    // the risk changes the published table
    await pickNumbers(page, [3, 11, 17, 24, 30, 38]);
    await page.getByTestId('keno-risk').click();
    await page.getByRole('option', { name: /^High/ }).click();
    await expect(pay).toContainText('Payout for 6 picks · High risk');
    await expect(pay).toContainText('9,140.00×');
    await page.getByTestId('keno-risk').click();
    await page.getByRole('option', { name: /^Classic/ }).click();
    await expect(pay).toContainText('300.00×');

    // one bet (reduced motion → instant)
    await bet.click();
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    let bets = await betsOf(request, player, 'pool-keno');
    expect(bets).toHaveLength(1);
    const b = bets[0]!;
    expect(b).toMatchObject({ fee: '0.00', currency: 'DEMO', stake: '1.00' });
    expect(b.params).toMatchObject({ risk: 'classic', picks: [3, 11, 17, 24, 30, 38] });
    const drawn = b.outcome.drawn ?? [];
    const hits = b.outcome.hits ?? [];
    expect(drawn).toHaveLength(10);
    const net = Number(b.net);
    await expect(banner).toHaveAttribute('data-result', net > 0 ? 'profit' : net === 0 ? 'even' : 'none');
    if (net <= 0) await expect(banner).not.toContainText('You won');
    // the board shows exactly what the server drew: every drawn number, every hit, every missed pick
    await expect(board(page)).toHaveAttribute('data-state', 'landed');
    for (const n of drawn) await expect(cell(page, n)).toHaveAttribute('data-state', hits.includes(n) ? 'hit' : 'drawn');
    for (const n of [3, 11, 17, 24, 30, 38].filter((x) => !drawn.includes(x))) await expect(cell(page, n)).toHaveAttribute('data-state', 'miss');
    await expect(page.getByTestId('keno-hits')).toHaveText(`${hits.length} of 6`);
    await expect(page.getByTestId('keno-paytable').locator('[data-landed="true"]')).toHaveAttribute('data-hits', String(hits.length));
    const credits = await creditsOf(request, player);
    expect(credits).toMatchObject({ currency: 'DEMO', cashValue: false });
    expect(Number(credits.balance)).toBeCloseTo(1000 + net, 2);
    await expect(balanceChip(page)).toContainText(fmt(Number(credits.balance)));
    expect(await walletOf(request, player)).toEqual(walletBefore);
    // changing a pick starts a new ticket: the drawn overlay and the old banner go away
    await cell(page, 38).click();
    await expect(board(page)).toHaveAttribute('data-state', 'picking');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await cell(page, 38).click();

    // connection lost: the response is dropped once → the retry reuses the SAME idempotency key → one bet
    const keys: string[] = [];
    let dropped = false;
    await page.route('**/games/pool-keno/bets', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      if (!dropped) {
        dropped = true;
        await route.fetch();
        return route.abort('connectionreset');
      }
      return route.continue();
    });
    await bet.click();
    await expect(page.getByText(/Connection lost/).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await betsOf(request, player, 'pool-keno')).length, { timeout: 60_000 }).toBe(2);
    await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 60_000 });
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    expect(await betsOf(request, player, 'pool-keno')).toHaveLength(2);
    await page.unroute('**/games/pool-keno/bets');

    // auto-play: required stop-loss, UNTICKED confirmation, constant stake, the same picks every draw
    await page.getByRole('radio', { name: 'auto' }).click();
    const start = page.getByRole('button', { name: 'Start auto-play' });
    await expect(start).toBeDisabled();
    await page.getByLabel('Number of draws').fill('3');
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await page.getByLabel(/Stop-loss/).fill('20.00');
    await expect(start).toBeDisabled();
    await page.getByRole('checkbox').check();
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByTestId('auto-progress')).toContainText('3 draws', { timeout: 60_000 });
    bets = await betsOf(request, player, 'pool-keno');
    expect(bets).toHaveLength(5);
    expect(new Set(bets.map((x) => x.stake))).toEqual(new Set(['1.00']));
    expect(new Set(bets.map((x) => JSON.stringify(x.params.picks)))).toEqual(new Set([JSON.stringify([3, 11, 17, 24, 30, 38])]));
    await page.getByRole('radio', { name: 'manual' }).click();

    // My draws
    await page.getByRole('link', { name: /View all/ }).click();
    await expect(page).toHaveURL(/\/games\/pool-keno\/my-bets$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My draws' })).toBeVisible();
    const row = (ref: string) => page.getByRole('button', { name: `Verify ${ref}` });
    for (const x of bets) await expect(row(x.ref)).toBeVisible();
    const lost = bets.filter((x) => Number(x.net) < 0);
    const won = bets.filter((x) => Number(x.net) > 0);
    if (lost.length) {
      await page.getByRole('button', { name: 'No win' }).click();
      for (const x of lost) await expect(row(x.ref)).toBeVisible();
      for (const x of won) await expect(row(x.ref)).toHaveCount(0);
      await page.getByRole('button', { name: 'No win' }).click();
    }
    await page.getByLabel('Search draw ID or nonce').fill(bets[0]!.ref);
    await expect(row(bets[0]!.ref)).toBeVisible();
    await expect(row(bets[1]!.ref)).toHaveCount(0, { timeout: 10_000 });
    await row(bets[0]!.ref).click();
    const detail = page.getByTestId('draw-detail');
    await expect(detail).toContainText('6 picks · Classic');
    await expect(detail).toContainText('Drawn, in draw order');

    // Fairness: rotate & reveal → all 10 drawn numbers recomputed from the shuffle → tamper → restore
    await page.getByRole('link', { name: 'Verify this draw' }).click();
    await expect(page).toHaveURL(new RegExp(`/games/pool-keno/fairness\\?bet=${bets[0]!.id}`));
    await expect(page.getByText('The server seed of this pair is still secret.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();
    await expect(page.getByTestId('draw-steps')).toBeVisible();
    await expect(page.getByTestId('draw-steps').locator('tbody tr')).toHaveCount(10);
    await expect(page.getByTestId('draw-steps-summary')).toContainText('All 10 drawn numbers reproduce the recorded draw');
    const seed = page.getByTestId('verify-server-seed');
    const full = await seed.inputValue();
    expect(full).toMatch(/^[0-9a-f]{64}$/);
    await seed.fill(full.slice(0, 63));
    await expect(page.getByTestId('verify-failed')).toContainText('63 characters');
    await page.getByRole('button', { name: `Use the seeds of ${bets[0]!.ref}` }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();

    await page.getByRole('link', { name: 'Rules & payouts' }).first().click();
    await expect(page).toHaveURL(/\/games\/pool-keno\/details$/);
    await expect(page.getByText('0.0055%').first()).toBeVisible(); // computed 6 picks · Classic table
    await expect(page.getByText('300.00×').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Play \(DEMO credits\)/ }).first()).toHaveAttribute('href', '/games/pool-keno');
  });
});

test.describe('Pool Keno — the 10 numbers appear one by one and nothing reveals the result early (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(180_000);

  test('balance, history and the banner stay hidden until the last number is on the board', async ({ page, request }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/pool-keno');
    await expect(balanceChip(page)).toContainText('1,000.00');
    await pickNumbers(page, [3, 11, 17, 24, 30, 38]);
    await expect(page.getByText('No draws yet — play one draw and it appears here.')).toBeVisible();

    let answeredAt = 0;
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().endsWith('/games/pool-keno/bets')) answeredAt = Date.now();
    });
    await page.getByTestId('keno-bet').locator('visible=true').first().click();
    await expect.poll(() => answeredAt, { timeout: 30_000 }).toBeGreaterThan(0);

    // mid-draw (the server already settled it): the stake is locked, the result nowhere
    await expect(board(page)).toHaveAttribute('data-state', 'drawing');
    await expect(page.getByTestId('keno-hits')).toContainText(/ of 10$/);
    await expect(balanceChip(page)).toContainText('999.00');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await expect(board(page).locator('[data-state="miss"]')).toHaveCount(0); // "not drawn" is only said once the draw is complete
    await expect(page.getByText('No draws yet — play one draw and it appears here.')).toBeVisible();
    await expect(page.getByTestId('keno-pick-note')).toContainText('already fixed by your seeds');

    // landed: banner, real balance, the full board and the recent strip appear together
    await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(2_000); // 10 numbers × 240 ms
    const [b] = await betsOf(request, player, 'pool-keno');
    await expect(balanceChip(page)).toContainText(fmt(1000 + Number(b!.net)));
    await expect(board(page)).toHaveAttribute('data-state', 'landed');
    for (const n of b!.outcome.drawn ?? []) await expect(cell(page, n)).toHaveAttribute('data-state', (b!.outcome.hits ?? []).includes(n) ? 'hit' : 'drawn');
    await expect(page.getByText('No draws yet — play one draw and it appears here.')).toHaveCount(0);
  });
});

// ── blocked / error states (both games) ───────────────────────────────────────────────────────

for (const g of [
  { slug: 'fortune-ring', title: 'Fortune Ring', cta: 'ring-spin', params: { risk: 'medium', segments: 30 }, ctaText: /Spin · 10\.00 DEMO/, prepare: () => Promise.resolve() },
  {
    slug: 'pool-keno',
    title: 'Pool Keno',
    cta: 'keno-bet',
    params: { picks: [3, 11, 17], risk: 'classic' },
    ctaText: /Bet 1\.00 DEMO · 3 picks/,
    prepare: async (page: Page) => pickNumbers(page, [3, 11, 17]),
  },
]) {
  test.describe(`${g.title} — responsible gaming and error states`, () => {
    test.setTimeout(180_000);

    test('a break (cooling-off) blocks new bets on the server and in the game; history stays readable', async ({ page, request }) => {
      const player = await createPlayer(request);
      const before = await placeApi(request, player, g.slug, g.params);
      expect(before.ok()).toBeTruthy();
      const ref = ((await before.json()) as BetOut).ref;
      const brk = await request.post(`${API}/responsible-gaming/cooling-off`, { headers: authHeaders(player), data: { duration: '24h', confirm: true } });
      expect(brk.ok()).toBeTruthy();
      const refused = await placeApi(request, player, g.slug, g.params);
      expect(refused.status()).toBe(403);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('SELF_EXCLUDED');

      await signIn(page, player);
      await page.goto(`/games/${g.slug}`);
      await expect(page.getByRole('heading', { name: /^You’re on a break until / })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Withdraw your balance' }).first()).toBeVisible();
      await expect(page.getByTestId(g.cta).locator('visible=true').first()).toBeDisabled();
      await page.goto(`/games/${g.slug}/my-bets`);
      await expect(page.getByRole('button', { name: `Verify ${ref}` })).toBeVisible();
    });

    test('DEMO credits that fail to load pause the game until a retry succeeds', async ({ page, request }) => {
      const player = await createPlayer(request);
      await signIn(page, player);
      let down = true;
      await page.route('**/games/credits', (r) =>
        down
          ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable', statusCode: 503 } }) })
          : r.continue(),
      );
      const cta = page.getByTestId(g.cta).locator('visible=true').first();
      await page.goto(`/games/${g.slug}`);
      await expect(page.getByRole('heading', { name: 'Connection lost' })).toBeVisible({ timeout: 60_000 });
      await expect(cta).toBeDisabled();
      down = false;
      await page.getByRole('button', { name: 'Retry now' }).click();
      await g.prepare(page);
      await expect(cta).toBeEnabled({ timeout: 30_000 });
      await expect(cta).toHaveText(g.ctaText);
    });

    test('insufficient DEMO credits: the panel says so, offers a reset and no bet request leaves the page', async ({ page, request }) => {
      const player = await createPlayer(request);
      await signIn(page, player);
      await page.route('**/games/credits', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const res = await route.fetch();
        const json = (await res.json()) as Record<string, unknown>;
        return route.fulfill({ response: res, json: { ...json, balance: '0.50' } });
      });
      let posted = 0;
      await page.route(`**/games/${g.slug}/bets`, (r) => {
        if (r.request().method() === 'POST') posted += 1;
        return r.continue();
      });
      await page.goto(`/games/${g.slug}`);
      await expect(page.getByText('Not enough DEMO credits').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('button', { name: /Reset to 1,000\.00 DEMO|Reset available hourly/ }).first()).toBeVisible();
      await g.prepare(page);
      const cta = page.getByTestId(g.cta).locator('visible=true').first();
      await expect(cta).toBeDisabled();
      expect(posted).toBe(0);
    });

    test('guests see the game with a sign-in prompt, never a playable bet', async ({ page }) => {
      const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
      await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, domain: base.hostname, path: '/' }]);
      await page.goto(`/games/${g.slug}`);
      await expect(page.getByRole('heading', { level: 1, name: g.title })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in to play' }).first()).toBeVisible();
      await expect(page.getByTestId(g.cta)).toHaveCount(0);
    });
  });
}
