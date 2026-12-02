/**
 * Pinfall (GM-04) + Skyline (GM-05) against a running web (DEV MOCK auth) + API, with a fresh DEMO player each:
 * lobby tile → game (DEMO credits · no cash value, Fees 0.00, "You can lose your stake.") → one bet (real server side:
 * balance = 1,000.00 + net, USDT wallet untouched, fee 0.00) → result banner from the SETTLED bet only → a dropped
 * response replayed with the same idempotency key (exactly one bet) → auto-play guardrails (required stop-loss,
 * UNTICKED confirmation, constant stake) → history (filters by net result) → Fairness (rotate & reveal, browser
 * re-derivation, every Pinfall row decision, a tampered seed fails) → details page offers "Play (DEMO credits)".
 * Motion ON: the ball / rocket takes its time and balance, history and result stay hidden until it lands.
 * Blocked / error states: cooling-off (server 403 SELF_EXCLUDED + ERR-05 card), credits unavailable (503), insufficient
 * DEMO credits (no bet request leaves the page), invalid Skyline targets. REAL_MONEY_ENABLED=false → 403.
 *
 *   E2E_BASE_URL=http://localhost:3122 E2E_API_URL=http://localhost:4222 pnpm --filter @gp/web exec playwright test e2e/games-instant-a.spec.ts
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
  params: Record<string, unknown>;
  outcome: Record<string, unknown> & { bucket?: number; path?: number[]; result?: string; target?: string };
  fairness: { nonce: number };
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-ia-${uniq()}`;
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

const authHeaders = (p: Player) => ({ authorization: `Bearer ${p.token}` });
const betsOf = async (request: APIRequestContext, p: Player, slug: string): Promise<BetOut[]> =>
  ((await (await request.get(`${API}/games/${slug}/bets?pageSize=50`, { headers: authHeaders(p) })).json()) as { items: BetOut[] }).items;
const creditsOf = async (request: APIRequestContext, p: Player) =>
  (await (await request.get(`${API}/games/credits`, { headers: authHeaders(p) })).json()) as { balance: string; currency: string; cashValue: boolean };
const placeApi = (request: APIRequestContext, p: Player, slug: string, params: Record<string, unknown>, stake = '1.00') =>
  request.post(`${API}/games/${slug}/bets`, { headers: authHeaders(p), data: { stake, params, currency: 'DEMO', idempotencyKey: `e2e-${slug}-${uniq()}` } });

// ── Pinfall ────────────────────────────────────────────────────────────────────────────────────

test.describe('Pinfall — drop → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player drops balls with DEMO credits, replays a dropped response, auto-plays within the guardrails and verifies every row', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    const walletBefore: unknown = await (await request.get(`${API}/wallet/balances`, { headers: authHeaders(player) })).json();

    // Server-side guard: a real-money currency is impossible (REAL_MONEY_ENABLED=false).
    const realMoney = await request.post(`${API}/games/pinfall/bets`, {
      headers: authHeaders(player),
      data: { stake: '1.00', currency: 'USDT', params: { rows: 16, risk: 'medium' }, idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(((await realMoney.json()) as { error: { code: string } }).error.code).toBe('REAL_MONEY_DISABLED');
    expect(await betsOf(request, player, 'pinfall')).toHaveLength(0);

    await signIn(page, player);

    // lobby tile → Pinfall (a play screen exists, so the tile links to it)
    await page.goto('/games');
    await page.getByRole('link', { name: /^Pinfall — / }).first().click();
    await expect(page).toHaveURL(/\/games\/pinfall$/);

    // GM-04 bet interface
    await expect(page.getByRole('heading', { level: 1, name: 'Pinfall' })).toBeVisible();
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('Before you drop')).toBeVisible();
    await expect(page.getByText('Fees').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('You can lose your stake.').locator('visible=true').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your session' })).toBeVisible();
    const board = page.getByTestId('pinfall-board');
    await expect(board).toHaveAttribute('data-rows', '16');
    await expect(board.locator('[data-bucket]')).toHaveCount(17);
    await expect(board).toContainText('100×');
    await expect(page.getByTestId('pinfall-chances')).toContainText('100× 0.0015%');
    await expect(page.getByTestId('pinfall-chances')).toContainText('0.3× 19.64%');
    await expect(page.getByText('99.016%').first()).toBeVisible(); // exact RTP of the designed 16·Medium board
    await expect(page.getByTestId('pinfall-drop').locator('visible=true').first()).toHaveText('Drop ball · 1.00 DEMO');

    // rows + risk change the published board
    await page.getByTestId('pinfall-rows').click();
    await page.getByRole('option', { name: /^8\b/ }).click();
    await expect(board).toHaveAttribute('data-rows', '8');
    await expect(board.locator('[data-bucket]')).toHaveCount(9);
    await page.getByTestId('pinfall-risk-high').click();
    await expect(page.getByTestId('pinfall-risk-high')).toHaveAttribute('aria-checked', 'true');
    await expect(board).toContainText('9.4×');
    // keyboard: the Risk radiogroup moves with the arrow keys
    await page.getByTestId('pinfall-risk-high').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('pinfall-risk-medium')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('pinfall-risk-low')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('pinfall-risk-high').click();
    await page.getByTestId('pinfall-rows').click();
    await page.getByRole('option', { name: /^16\b/ }).click();
    await page.getByTestId('pinfall-risk-medium').click();
    await expect(board.locator('[data-bucket]')).toHaveCount(17);

    // drop one ball (reduced motion → instant landing)
    await page.getByTestId('pinfall-drop').locator('visible=true').first().click();
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    let bets = await betsOf(request, player, 'pinfall');
    expect(bets).toHaveLength(1);
    const bet = bets[0]!;
    expect(bet).toMatchObject({ fee: '0.00', currency: 'DEMO', stake: '1.00' });
    expect(bet.params).toMatchObject({ rows: 16, risk: 'medium' });
    expect(bet.outcome.path).toHaveLength(16);
    const net = Number(bet.net);
    // a bucket under 1× is "less than the bet", never "You won"
    await expect(banner).toHaveAttribute('data-result', net > 0 ? 'profit' : net === 0 ? 'even' : 'below');
    if (net <= 0) await expect(banner).not.toContainText('You won');
    // the ball rests in the bucket the server settled
    await expect(board.locator('[data-landed="true"]')).toHaveAttribute('data-bucket', String(bet.outcome.bucket));
    const credits = await creditsOf(request, player);
    expect(credits).toMatchObject({ currency: 'DEMO', cashValue: false });
    expect(Number(credits.balance)).toBeCloseTo(1000 + net, 2);
    await expect(balanceChip(page)).toContainText(Number(credits.balance).toLocaleString('en-US', { minimumFractionDigits: 2 }));
    expect(await (await request.get(`${API}/wallet/balances`, { headers: authHeaders(player) })).json()).toEqual(walletBefore);

    // connection lost: the response is dropped once → the retry reuses the SAME idempotency key → one bet
    const keys: string[] = [];
    let dropped = false;
    await page.route('**/games/pinfall/bets', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      if (!dropped) {
        dropped = true;
        await route.fetch(); // the server settles the ball …
        return route.abort('connectionreset'); // … but the browser never sees the answer
      }
      return route.continue();
    });
    await page.keyboard.press('Escape');
    await page.getByTestId('pinfall-drop').locator('visible=true').first().click();
    await expect(page.getByText(/Connection lost/).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await betsOf(request, player, 'pinfall')).length, { timeout: 60_000 }).toBe(2);
    await expect(page.getByTestId('pinfall-caption')).toContainText('No balls in play', { timeout: 60_000 });
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    expect(await betsOf(request, player, 'pinfall')).toHaveLength(2);
    await page.unroute('**/games/pinfall/bets');

    // auto-play: required stop-loss, UNTICKED confirmation, constant stake
    await page.getByRole('radio', { name: 'auto' }).click();
    const start = page.getByRole('button', { name: 'Start auto-play' });
    await expect(start).toBeDisabled();
    await page.getByLabel('Number of balls').fill('3');
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await page.getByLabel(/Stop-loss/).fill('20.00');
    await expect(start).toBeDisabled(); // still unticked
    await page.getByRole('checkbox').check();
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByTestId('auto-progress')).toContainText('3 balls', { timeout: 60_000 });
    bets = await betsOf(request, player, 'pinfall');
    expect(bets).toHaveLength(5);
    expect(new Set(bets.map((b) => b.stake))).toEqual(new Set(['1.00']));
    await page.getByRole('radio', { name: 'manual' }).click();

    // My balls (from "View all")
    await page.getByRole('link', { name: /View all/ }).click();
    await expect(page).toHaveURL(/\/games\/pinfall\/my-bets$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My balls' })).toBeVisible();
    const row = (ref: string) => page.getByRole('button', { name: `Verify ${ref}` });
    for (const b of bets) await expect(row(b.ref)).toBeVisible();
    // the outcome chips filter by NET result
    const below = bets.filter((b) => Number(b.net) < 0);
    const profit = bets.filter((b) => Number(b.net) > 0);
    await page.getByRole('button', { name: 'Less than bet' }).click();
    for (const b of below) await expect(row(b.ref)).toBeVisible();
    for (const b of [...profit, ...bets.filter((x) => Number(x.net) === 0)]) await expect(row(b.ref)).toHaveCount(0);
    await page.getByRole('button', { name: 'Less than bet' }).click();
    // search by reference
    await page.getByLabel('Search ball ID or nonce').fill(bets[0]!.ref);
    await expect(row(bets[0]!.ref)).toBeVisible();
    await expect(row(bets[1]!.ref)).toHaveCount(0, { timeout: 10_000 });
    await row(bets[0]!.ref).click();
    const detail = page.getByTestId('ball-detail');
    await expect(detail).toContainText(`bucket ${(bets[0]!.outcome.bucket ?? 0) + 1} of 17`);
    await expect(detail).toContainText('path');

    // Fairness: secret seed → rotate & reveal → every row decision recomputed → tamper → restore
    await page.getByRole('link', { name: 'Verify this ball' }).click();
    await expect(page).toHaveURL(new RegExp(`/games/pinfall/fairness\\?bet=${bets[0]!.id}`));
    await expect(page.getByText('The server seed of this pair is still secret.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();
    await expect(page.getByTestId('verify-computed')).toContainText(`bucket ${(bets[0]!.outcome.bucket ?? 0) + 1} of 17`);
    await expect(page.getByTestId('row-decisions')).toBeVisible();
    await expect(page.getByTestId('row-decisions-summary')).toHaveText('All 16 row decisions reproduce the recorded ball.');
    await expect(page.getByTestId('row-decisions').locator('tbody tr')).toHaveCount(16);
    const seed = page.getByTestId('verify-server-seed');
    const full = await seed.inputValue();
    expect(full).toMatch(/^[0-9a-f]{64}$/);
    await seed.fill(full.slice(0, 63));
    await expect(page.getByTestId('verify-failed')).toContainText('63 characters');
    await page.getByRole('button', { name: `Use the seeds of ${bets[0]!.ref}` }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();

    // Rules & payouts: the details page offers to play with DEMO credits
    await page.getByRole('link', { name: 'Rules & payouts' }).first().click();
    await expect(page).toHaveURL(/\/games\/pinfall\/details$/);
    await expect(page.getByText('Buckets 1 and 17').first()).toBeVisible(); // computed 16·Medium payout table
    await expect(page.getByText('0.0031%').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Play \(DEMO credits\)/ }).first()).toHaveAttribute('href', '/games/pinfall');
  });
});

test.describe('Pinfall — the ball takes its time and nothing reveals it early (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(180_000);

  test('the ball drops ~1.9 s; balance, history and the result stay hidden until it lands', async ({ page, request }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/pinfall');
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('No balls yet — drop one and it appears here.')).toBeVisible();

    let answeredAt = 0;
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().endsWith('/games/pinfall/bets')) answeredAt = Date.now();
    });
    await page.getByTestId('pinfall-drop').locator('visible=true').first().click();
    await expect.poll(() => answeredAt, { timeout: 30_000 }).toBeGreaterThan(0);

    // mid-drop (the server already settled it): the stake is shown as locked, the outcome nowhere
    await expect(page.getByTestId('pinfall-board')).toHaveAttribute('data-state', 'dropping');
    await expect(page.getByTestId('pinfall-in-play')).toHaveText('1');
    await expect(balanceChip(page)).toContainText('999.00');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await expect(page.getByTestId('pinfall-board').locator('[data-landed="true"]')).toHaveCount(0);
    await expect(page.getByText('No balls yet — drop one and it appears here.')).toBeVisible();
    await expect(page.getByText(/Row \d+ of 16/).first()).toBeVisible();

    // landed: banner, real balance and the recent strip appear together
    await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(1_500); // 17 segments × 110 ms
    const [bet] = await betsOf(request, player, 'pinfall');
    await expect(balanceChip(page)).toContainText(Number(1000 + Number(bet!.net)).toLocaleString('en-US', { minimumFractionDigits: 2 }));
    await expect(page.getByText('No balls yet — drop one and it appears here.')).toHaveCount(0);
    await expect(page.getByTestId('pinfall-board')).toHaveAttribute('data-state', 'landed');
  });
});

// ── Skyline ────────────────────────────────────────────────────────────────────────────────────

test.describe('Skyline — bet → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player bets on a target with DEMO credits and verifies the result in the browser', async ({ page, request }) => {
    const player = await createPlayer(request);
    const walletBefore: unknown = await (await request.get(`${API}/wallet/balances`, { headers: authHeaders(player) })).json();

    const realMoney = await request.post(`${API}/games/skyline/bets`, {
      headers: authHeaders(player),
      data: { stake: '1.00', currency: 'USDT', params: { target: '2.00' }, idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(await betsOf(request, player, 'skyline')).toHaveLength(0);

    await signIn(page, player);
    await page.goto('/games');
    await page.getByRole('link', { name: /^Skyline — / }).first().click();
    await expect(page).toHaveURL(/\/games\/skyline$/);

    await expect(page.getByRole('heading', { level: 1, name: 'Skyline' })).toBeVisible();
    await expect(balanceChip(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').locator('visible=true').first()).toBeVisible();
    await expect(page.getByText('You can lose your stake.').locator('visible=true').first()).toBeVisible();
    const target = page.getByTestId('skyline-target');
    const chance = page.getByTestId('skyline-chance');
    const bet = page.getByTestId('skyline-bet').locator('visible=true').first();
    await expect(target).toHaveValue('2.00');
    await expect(chance).toHaveValue('49.50');
    await expect(bet).toHaveText('Bet 10.00 DEMO');

    // live win chance = 99 ÷ target, payout = bet × target; invalid targets block the bet with a reason
    await target.fill('10');
    await expect(chance).toHaveValue('9.90');
    await expect(page.getByText('10.00× wins 9.90% of the time').first()).toBeVisible();
    await target.fill('1000');
    await expect(chance).toHaveValue('0.099');
    await target.fill('1.00');
    await expect(page.getByText('The lowest target is 1.01×.')).toBeVisible();
    await expect(chance).toHaveValue('—');
    await expect(bet).toBeDisabled();
    await expect(bet).toHaveText('Set a target from 1.01× to bet');
    await target.fill('1000.01');
    await expect(page.getByText('The highest target is 1,000.00×.')).toBeVisible();
    await expect(bet).toBeDisabled();
    await target.fill('2');
    await target.focus();
    await page.keyboard.press('ArrowUp');
    await expect(target).toHaveValue('2.10');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(target).toHaveValue('1.90');
    await target.fill('2.00');
    await target.blur();
    await expect(chance).toHaveValue('49.50');

    // one bet (reduced motion → instant)
    await bet.click();
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    const bets = await betsOf(request, player, 'skyline');
    expect(bets).toHaveLength(1);
    const b = bets[0]!;
    expect(b).toMatchObject({ fee: '0.00', currency: 'DEMO', stake: '10.00' });
    expect(b.params).toMatchObject({ target: '2.00' });
    expect(b.win).toBe(Number(b.outcome.result) >= 2);
    await expect(banner).toHaveAttribute('data-result', b.win ? 'win' : 'lose');
    await expect(page.getByTestId('skyline-scene')).toHaveAttribute('data-state', b.win ? 'win' : 'lose');
    await expect(page.getByTestId('skyline-readout')).toContainText(`${b.outcome.result}×`);
    await expect(page.getByTestId('skyline-scene')).toContainText(b.win ? 'Target 2.00× reached' : 'Below your 2.00× target · stake lost');
    const credits = await creditsOf(request, player);
    expect(credits).toMatchObject({ currency: 'DEMO', cashValue: false });
    expect(credits.balance).toBe(b.win ? '1010.00' : '990.00');
    await expect(balanceChip(page)).toContainText(b.win ? '1,010.00' : '990.00');
    expect(await (await request.get(`${API}/wallet/balances`, { headers: authHeaders(player) })).json()).toEqual(walletBefore);

    // a second round through the API so the history has a win and a loss most of the time
    for (const t of ['1.50', '3.00', '1.20']) expect((await placeApi(request, player, 'skyline', { target: t }, '2.00')).ok()).toBeTruthy();
    const all = await betsOf(request, player, 'skyline');
    expect(all).toHaveLength(4);

    // My rounds
    await page.getByRole('link', { name: /View all/ }).click();
    await expect(page).toHaveURL(/\/games\/skyline\/my-bets$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My rounds' })).toBeVisible();
    const row = (ref: string) => page.getByRole('button', { name: `Verify ${ref}` });
    for (const x of all) await expect(row(x.ref)).toBeVisible();
    const wins = all.filter((x) => x.win);
    const losses = all.filter((x) => !x.win);
    if (wins.length) {
      await page.getByRole('button', { name: 'Wins' }).click();
      for (const x of wins) await expect(row(x.ref)).toBeVisible();
      for (const x of losses) await expect(row(x.ref)).toHaveCount(0);
      await page.getByRole('button', { name: 'Wins' }).click();
    }
    await row(all[0]!.ref).click();
    await expect(page.getByTestId('round-detail')).toContainText(`target ${all[0]!.outcome.target}×`);

    // Fairness
    await page.getByRole('link', { name: 'Verify this round' }).click();
    await expect(page).toHaveURL(new RegExp(`/games/skyline/fairness\\?bet=${all[0]!.id}`));
    await expect(page.getByText('The server seed of this pair is still secret.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();
    await expect(page.getByTestId('verify-computed')).toContainText(`${all[0]!.outcome.result}×`);
    const seed = page.getByTestId('verify-server-seed');
    const full = await seed.inputValue();
    await seed.fill(full.slice(0, 63));
    await expect(page.getByTestId('verify-failed')).toContainText('63 characters');
    await page.getByRole('button', { name: `Use the seeds of ${all[0]!.ref}` }).click();
    await expect(page.getByTestId('verify-ok')).toBeVisible();
    await expect(page.getByText('Take 52 bits')).toBeVisible();

    await page.getByRole('link', { name: 'Rules & payouts' }).first().click();
    await expect(page).toHaveURL(/\/games\/skyline\/details$/);
    await expect(page.getByText('1,000.00×').first()).toBeVisible(); // computed target table
    await expect(page.getByText('0.099%').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Play \(DEMO credits\)/ }).first()).toHaveAttribute('href', '/games/skyline');
  });
});

test.describe('Skyline — the rocket takes its time and nothing reveals it early (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(180_000);

  test('the readout counts up for ~1.4 s; balance, history and the banner stay hidden until it lands', async ({ page, request }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/skyline');
    await expect(balanceChip(page)).toContainText('1,000.00');
    let answeredAt = 0;
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().endsWith('/games/skyline/bets')) answeredAt = Date.now();
    });
    await page.getByTestId('skyline-bet').locator('visible=true').first().click();
    await expect.poll(() => answeredAt, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('skyline-scene')).toHaveAttribute('data-state', 'rolling');
    await expect(balanceChip(page)).toContainText('990.00');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await expect(page.getByText('No rounds yet — place a bet and it appears here.')).toBeVisible();
    await expect(page.getByTestId('skyline-scene')).not.toContainText(/stake lost|reached/);
    await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(1_100);
    const [b] = await betsOf(request, player, 'skyline');
    await expect(balanceChip(page)).toContainText(b!.win ? '1,010.00' : '990.00');
    await expect(page.getByTestId('skyline-readout')).toContainText(`${b!.outcome.result}×`);
  });
});

// ── blocked / error states (both games) ───────────────────────────────────────────────────────

for (const g of [
  { slug: 'pinfall', title: 'Pinfall', cta: 'pinfall-drop', params: { rows: 16, risk: 'medium' }, ctaText: /Drop ball · 1\.00 DEMO/ },
  { slug: 'skyline', title: 'Skyline', cta: 'skyline-bet', params: { target: '2.00' }, ctaText: /Bet 10\.00 DEMO/ },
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
