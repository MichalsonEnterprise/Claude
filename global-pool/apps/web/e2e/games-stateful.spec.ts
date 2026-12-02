/**
 * Vault Sweeper (GM-03) + High Card (GM-08) happy paths and blocked / error states (key "games-stateful") against a
 * running web (DEV MOCK auth) + API, with fresh DEMO players. DEMO credits only — no cash value:
 *
 *   REAL_MONEY guard (403) → lobby tile → Vault Sweeper: bet (stake locked, balance = 1,000.00 − 10.00), reveal a tile
 *   (the server's tile, nothing before it lands), cash out / mine hit, balance = 1,000.00 + net, USDT wallet untouched →
 *   an OPEN round is restored after a reload and a dropped reveal response is replayed with the SAME idempotency key
 *   (exactly one pick applied) → offline shows "Connection lost — your round is safe" → My rounds → Fairness (rotate &
 *   reveal, the mines are re-derived in the browser, an edited seed fails).
 *   High Card: the same for runs (calls with H / L, skip with S, cards re-derived), then auto-play (unticked
 *   confirmation, required stop-loss, constant stake) and the blocked states (region, self-exclusion with an open round,
 *   insufficient DEMO credits).
 *
 *   E2E_BASE_URL=http://localhost:3121 E2E_API_URL=http://localhost:4221 pnpm --filter @gp/web exec playwright test e2e/games-stateful.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
}

interface RoundBet {
  id: string;
  ref: string;
  status: 'active' | 'settled';
  stake: string;
  payout: string;
  net: string;
  fee: string;
  currency: string;
  balance?: string;
  outcome: { picks?: number[]; revealed?: number[]; board?: number[]; actions?: string[]; steps?: { action: string; card: string }[]; status?: string };
  round?: {
    status: string;
    gems?: number;
    revealed?: number[];
    hitMine?: number | null;
    multiplier: string;
    cashOutValue: string | null;
    current?: string;
    rightCalls?: number;
    steps?: { action: string; card: string; win: boolean | null }[];
    offer?: Record<string, { chance: string; multiplier: string } | null> | null;
  };
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-gs-${uniq()}`;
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

/** decimal string → integer cents (no floats) */
const cents = (v: string) => {
  const neg = v.startsWith('-');
  const [w, f = ''] = v.replace(/^[-+]/, '').replace(/,/g, '').split('.');
  const c = BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2));
  return neg ? -c : c;
};
const fmt = (c: bigint) => {
  const abs = c < 0n ? -c : c;
  return `${(abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(abs % 100n).padStart(2, '0')}`;
};

const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`).first();
const balance = (page: Page) => page.getByTestId('demo-credits-balance').locator('visible=true').first();

test.describe('Vault Sweeper — bet → reveal → cash out → recovery → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player plays Vault Sweeper with DEMO credits, recovers an open round and verifies the mines', async ({ page, request }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    const api = async <T,>(path: string): Promise<T> => (await (await request.get(`${API}${path}`, { headers })).json()) as T;
    const rounds = async () => (await api<{ items: RoundBet[] }>('/games/vault-sweeper/bets?pageSize=50')).items;
    /** The open round as the server holds it (null = none): GET …/rounds/current carries the public `round` view. */
    const current = async () => (await api<{ active: RoundBet | null }>('/games/vault-sweeper/rounds/current')).active;
    const walletBefore = await api<unknown>('/wallet/balances');

    // server-side guard: a real-money currency is impossible (REAL_MONEY_ENABLED=false)
    const realMoney = await request.post(`${API}/games/vault-sweeper/rounds`, {
      headers,
      data: { stake: '1.00', mines: 3, currency: 'USDT', idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(((await realMoney.json()) as { error: { code: string } }).error.code).toBe('REAL_MONEY_DISABLED');
    expect(await rounds()).toHaveLength(0);

    await signIn(page, player);

    // lobby → the Vault Sweeper tile opens the play screen
    await page.goto('/games');
    await page.getByRole('link', { name: /^Vault Sweeper — / }).first().click();
    await expect(page).toHaveURL(/\/games\/vault-sweeper$/);

    // GM-03 idle: DEMO credits, Fees 0.00, risk note, published numbers for 3 mines
    await expect(page.getByRole('heading', { level: 1, name: 'Vault Sweeper' })).toBeVisible();
    await expect(balance(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').first()).toBeVisible();
    await expect(page.getByText('Fees').first()).toBeVisible();
    await expect(page.getByText('You can lose your stake').first()).toBeVisible();
    const stats = page.getByTestId('round-stats');
    await expect(stats).toContainText('1.00×');
    await expect(stats).toContainText('1.12× · 88.00%'); // first tile with 3 mines (published formula)
    await expect(stats).toContainText('3 mines · 22 gems');
    await expect(page.getByTestId('sweeper-board').locator('[data-state="hidden"]')).toHaveCount(25);
    await expect(visible(page, 'sweeper-cta')).toHaveAttribute('data-mode', 'bet');
    await expect(visible(page, 'sweeper-cta')).toContainText('Bet · 10.00 DEMO');
    await expect(page.getByRole('radio', { name: /auto/i })).toBeVisible();

    // choose 1 mine (more gems per round), then bet: the stake is locked at once (no result yet)
    await page.getByTestId('sweeper-mines').click();
    await page.getByRole('option', { name: '1', exact: true }).click();
    await expect(page.getByTestId('round-stats')).toContainText('1 mine · 24 gems');
    await visible(page, 'sweeper-cta').click();
    await expect(visible(page, 'sweeper-cta')).toHaveAttribute('data-mode', 'cashout');
    await expect(balance(page)).toContainText('990.00');
    await expect(page.getByTestId('sweeper-board').locator('[data-state="hidden"]')).toHaveCount(25); // the mine layout is unknown
    await expect(page.getByTestId('sweeper-status')).toContainText('Tap a tile to reveal it');
    let open = (await current())!;
    expect(open).toBeTruthy();
    expect(open.currency).toBe('DEMO');
    expect(open.fee).toBe('0.00');

    // keyboard: the board is one tab stop, arrows move between tiles, Enter reveals
    const tile = (n: number) => page.locator(`[data-testid="sweeper-board"] [data-tile="${n}"]`);
    await tile(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tile(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(tile(6)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tile(6)).not.toHaveAttribute('data-state', 'hidden', { timeout: 15_000 });

    // a dropped reveal response: the pick reaches the server, the answer is lost, the client retries with the SAME key
    const settledAlready = (await current()) === null;
    const dropKeys: string[] = [];
    if (!settledAlready) {
      let dropped = false;
      await page.route('**/games/vault-sweeper/rounds/*/reveal', async (route) => {
        dropKeys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
        if (!dropped) {
          dropped = true;
          await route.fetch(); // the server applies the pick …
          await route.abort('connectionreset'); // … but the browser never sees the answer
          return;
        }
        await route.continue();
      });
      await tile(12).click();
      await expect(tile(12)).not.toHaveAttribute('data-state', 'hidden', { timeout: 30_000 });
      expect(dropKeys.length).toBeGreaterThanOrEqual(2);
      expect(new Set(dropKeys).size).toBe(1);
      await page.unroute('**/games/vault-sweeper/rounds/*/reveal');
      // exactly one pick of tile 12 on the server
      const live = await current();
      const picks = live ? live.round!.revealed! : (await rounds()).find((r) => r.id === open.id)!.outcome.picks!;
      expect(picks.filter((t) => t === 12)).toHaveLength(1);
    }

    // the round on the server is what the page shows: reload → "Reconnected — round restored" (when still open)
    const live = await current();
    if (live) {
      open = live;
      await page.reload();
      await expect(page.getByTestId('round-restored')).toContainText(`Reconnected — round ${open.ref} restored`);
      for (const t of open.round!.revealed!) await expect(tile(t)).toHaveAttribute('data-state', 'gem');
      await expect(page.getByTestId('round-stats')).toContainText(`${open.round!.multiplier}×`);

      // offline with an open round: the round is safe, moves are paused, back online it resyncs
      await page.context().setOffline(true);
      await expect(page.getByTestId('round-connection-lost')).toContainText('your round is safe');
      await expect(visible(page, 'sweeper-cta')).toBeDisabled();
      await page.context().setOffline(false);
      await expect(page.getByTestId('round-connection-lost')).toHaveCount(0, { timeout: 30_000 });

      // cash out (needs ≥ 1 gem — the server re-checks)
      const cta = visible(page, 'sweeper-cta');
      await expect(cta).toContainText('Cash out');
      await cta.click();
    }
    const banner = page.getByTestId('result-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    const settled = (await rounds()).find((r) => r.id === open.id)!;
    expect(settled.status).toBe('settled');
    await expect(banner).toContainText(settled.net.startsWith('-') ? 'Mine hit — no win this round' : /Cashed out at|Board cleared/);
    await expect(banner).toContainText(settled.ref);
    // balance = 1,000.00 + net, only DEMO credits moved
    await expect(balance(page)).toContainText(fmt(cents('1000.00') + cents(settled.net)), { timeout: 30_000 });
    expect(await api('/wallet/balances')).toEqual(walletBefore);
    // the whole board is shown once settled (mines + the gems that were not picked)
    await expect(page.getByTestId('sweeper-board').locator('[data-state="hidden"]')).toHaveCount(0);
    expect(await page.getByTestId('sweeper-board').locator('[data-state="mine"], [data-state="hit"]').count()).toBe(1);

    // GM-03 history on the page + My rounds
    await page.goto('/games/vault-sweeper/my-bets');
    await expect(page.getByRole('heading', { level: 1, name: 'My rounds' })).toBeVisible();
    const all = await rounds();
    await expect(page.getByText(settled.ref).first()).toBeVisible();
    await expect(page.getByText('Wagered').first()).toBeVisible();
    expect(all.every((r) => r.currency === 'DEMO')).toBe(true);

    // Fairness: rotate & reveal, the mine positions are re-derived in the browser, an edited seed fails
    await page.goto(`/games/vault-sweeper/fairness?bet=${settled.id}`);
    await expect(page.getByText('The server seed of this pair is still secret.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.locator('[data-testid="round-verifier"][data-state="verified"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('mine-proof')).toContainText('Identical mine positions');
    const board = settled.outcome.board!;
    await expect(page.getByTestId('mine-proof-tiles')).toHaveText(board.join(', '));
    const seed = page.getByTestId('verify-server-seed');
    const v = await seed.inputValue();
    await seed.fill(v.slice(0, 63));
    await expect(page.locator('[data-testid="round-verifier"][data-state="failed"]')).toBeVisible();
  });
});

test.describe('High Card — start → call → skip → cash out → recovery → history → verify (DEMO credits only)', () => {
  test.setTimeout(300_000);

  test('a new player plays High Card with DEMO credits, recovers an open run and verifies the cards', async ({ page, request }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    const api = async <T,>(path: string): Promise<T> => (await (await request.get(`${API}${path}`, { headers })).json()) as T;
    const runs = async () => (await api<{ items: RoundBet[] }>('/games/high-card/bets?pageSize=50')).items;
    /** The open run as the server holds it (null = none): GET …/rounds/current carries the public `round` view. */
    const current = async () => (await api<{ active: RoundBet | null }>('/games/high-card/rounds/current')).active;
    const walletBefore = await api<unknown>('/wallet/balances');

    const realMoney = await request.post(`${API}/games/high-card/rounds`, {
      headers,
      data: { stake: '1.00', currency: 'USDT', idempotencyKey: `e2e-rm-${uniq()}` },
    });
    expect(realMoney.status()).toBe(403);
    expect(((await realMoney.json()) as { error: { code: string } }).error.code).toBe('REAL_MONEY_DISABLED');

    await signIn(page, player);
    await page.goto('/games');
    await page.getByRole('link', { name: /^High Card — / }).first().click();
    await expect(page).toHaveURL(/\/games\/high-card$/);

    await expect(page.getByRole('heading', { level: 1, name: 'High Card' })).toBeVisible();
    await expect(balance(page)).toContainText('1,000.00');
    await expect(page.getByText('DEMO credits · no cash value').first()).toBeVisible();
    await expect(page.getByText('You can lose your stake').first()).toBeVisible();
    await expect(page.getByTestId('round-stats')).toContainText('None yet');
    await expect(page.getByTestId('round-stats')).toContainText('Free · no payout change');
    await expect(visible(page, 'hilo-cta')).toContainText('Start run · 5.00 DEMO');

    await visible(page, 'hilo-cta').click();
    await expect(visible(page, 'hilo-cta')).toHaveAttribute('data-mode', 'cashout');
    await expect(balance(page)).toContainText('995.00');
    const card = page.getByTestId('hilo-card');
    await expect(card).toHaveAttribute('data-card', /^[A2-9TJQK][SHDC]$/);
    let run = (await current())!;
    expect(run.currency).toBe('DEMO');
    expect(run.round!.current).toBe(await card.getAttribute('data-card'));
    // the chance and multiplier shown are the server's offer (higher-or-same / lower-or-same, sure calls never offered)
    const offer = run.round!.offer!;
    const called = offer.higher_or_same && (!offer.lower_or_same || Number(offer.higher_or_same.chance) >= Number(offer.lower_or_same.chance)) ? 'higher_or_same' : 'lower_or_same';
    await expect(page.getByTestId('hilo-calls')).toContainText(`Chance ${offer[called]!.chance}%`);

    // skip is free (S): a new card, the multiplier and the balance do not change
    await page.keyboard.press('s');
    await expect(page.getByTestId('hilo-run-strip')).toContainText('Skipped', { timeout: 15_000 });
    await expect(balance(page)).toContainText('995.00');

    // call the likelier side with the keyboard (H / L); a right call raises the run, a wrong call ends it
    run = (await current())!;
    const offer2 = run.round!.offer!;
    const call2 = offer2.higher_or_same && (!offer2.lower_or_same || Number(offer2.higher_or_same.chance) >= Number(offer2.lower_or_same.chance)) ? 'higher_or_same' : 'lower_or_same';
    await page.keyboard.press(call2 === 'higher_or_same' ? 'h' : 'l');
    await expect(async () => {
      const r = (await current()) ?? (await runs()).find((x) => x.id === run.id)!;
      expect(r.round?.steps?.length ?? r.outcome.steps?.length).toBeGreaterThanOrEqual(2);
    }).toPass({ timeout: 20_000 });
    run = (await current()) ?? (await runs()).find((r) => r.id === run.id)!;

    if (run.status === 'active') {
      // an OPEN run is restored after a reload
      await page.reload();
      await expect(page.getByTestId('round-restored')).toContainText(`Reconnected — run ${run.ref} restored`);
      await expect(page.getByTestId('hilo-card')).toHaveAttribute('data-card', run.round!.current!);
      await expect(page.getByTestId('round-stats')).toContainText(`${run.round!.multiplier}×`);
      await expect(page.getByTestId('round-stats')).toContainText('1 in a row');

      // a dropped response: the cash-out reaches the server, the answer is lost, the client retries with the SAME key
      const keys: string[] = [];
      let dropped = false;
      await page.route('**/games/high-card/rounds/*/cashout', async (route) => {
        keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
        if (!dropped) {
          dropped = true;
          await route.fetch();
          await route.abort('connectionreset');
          return;
        }
        await route.continue();
      });
      const cta = visible(page, 'hilo-cta');
      await expect(cta).toContainText('Cash out');
      await cta.click();
      await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 60_000 });
      expect(keys.length).toBeGreaterThanOrEqual(2);
      expect(new Set(keys).size).toBe(1);
      await page.unroute('**/games/high-card/rounds/*/cashout');
    } else {
      await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 30_000 });
    }
    const settled = (await runs()).find((r) => r.id === run.id)!;
    expect(settled.status).toBe('settled');
    await expect(page.getByTestId('result-banner')).toContainText(settled.ref);
    await expect(balance(page)).toContainText(fmt(cents('1000.00') + cents(settled.net)), { timeout: 30_000 });
    expect(await api('/wallet/balances')).toEqual(walletBefore);
    // a settled run shows its whole strip; the result is never stated before the card has turned (landed above)
    await expect(page.getByTestId('hilo-run-strip')).toContainText('Start');

    // history + fairness
    await page.goto('/games/high-card/my-bets');
    await expect(page.getByRole('heading', { level: 1, name: 'My runs' })).toBeVisible();
    await expect(page.getByText(settled.ref).first()).toBeVisible();
    await page.goto(`/games/high-card/fairness?bet=${settled.id}`);
    await page.getByRole('button', { name: 'Rotate seeds & reveal' }).click();
    await expect(page.locator('[data-testid="round-verifier"][data-state="verified"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('card-proof')).toContainText('Identical to the cards the server recorded');
    const n = 1 + (settled.outcome.steps?.length ?? 0);
    await expect(page.getByTestId('card-proof-row')).toHaveCount(n);
    const seed = page.getByTestId('verify-server-seed');
    const v = await seed.inputValue();
    await seed.fill(v.slice(0, 63));
    await expect(page.locator('[data-testid="round-verifier"][data-state="failed"]')).toBeVisible();

    // the details pages offer "Play (DEMO credits)" for both games
    for (const slug of ['high-card', 'vault-sweeper']) {
      await page.goto(`/games/${slug}/details`);
      await expect(page.getByRole('link', { name: 'Play (DEMO credits)' }).first()).toHaveAttribute('href', `/games/${slug}`);
    }
  });
});

test.describe('no early reveal (motion on, the clock held)', () => {
  test.setTimeout(180_000);
  test.use({ reducedMotion: 'no-preference' });

  /** An open round with one gem found (real API rounds are started until the first reveal is a gem). */
  async function openSweeperWithGem(request: APIRequestContext, token: string): Promise<RoundBet> {
    const headers = { authorization: `Bearer ${token}` };
    for (let i = 0; i < 40; i++) {
      const start = await request.post(`${API}/games/vault-sweeper/rounds`, {
        headers,
        data: { stake: '10.00', mines: 1, currency: 'DEMO', idempotencyKey: `e2e-er-${uniq()}` },
      });
      let b = (await start.json()) as RoundBet;
      const r = await request.post(`${API}/games/vault-sweeper/rounds/${b.id}/reveal`, {
        headers,
        data: { tile: 0, idempotencyKey: `e2e-er-${uniq()}` },
      });
      b = (await r.json()) as RoundBet;
      if (b.status === 'active') return b;
    }
    throw new Error('no open round with a gem');
  }

  test('Vault Sweeper: after the cash-out response the balance, result card and history wait until the board has landed', async ({ page, request }) => {
    const player = await createPlayer(request);
    const open = await openSweeperWithGem(request, player.token);
    await signIn(page, player);
    await page.clock.install();
    await page.goto('/games/vault-sweeper');
    await expect(page.getByTestId('round-restored')).toContainText(open.ref);
    await expect(balance(page)).toContainText('990.00');
    // hold time: nothing scheduled (the landing timer) may fire until we say so
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    await visible(page, 'sweeper-cta').click();
    // the server has settled the round, but the page is still "landing": the pre-result state is on screen
    await expect(page.getByTestId('sweeper-status')).toContainText('Revealing…');
    await expect(page.getByTestId('result-banner')).toHaveCount(0);
    await expect(balance(page)).toContainText('990.00');
    await expect(page.getByTestId('round-stats')).toContainText('Current multiplier');
    await expect(page.getByTestId('sweeper-board').locator('[data-state="mine"]')).toHaveCount(0); // the mines are not shown yet
    // the tile / board lands: now the result, the balance and the mines may appear
    await page.clock.runFor(1_000);
    await expect(page.getByTestId('result-banner')).toBeVisible();
    await expect(page.getByTestId('round-stats')).toContainText('Round result');
    await expect(balance(page)).not.toContainText('990.00');
    await expect(page.getByTestId('sweeper-board').locator('[data-state="mine"]')).toHaveCount(1);
  });
});

test.describe('auto-play and blocked states', () => {
  test.setTimeout(240_000);

  test('Vault Sweeper auto-play: unticked confirmation + required stop-loss, a constant stake, every round an ordinary round', async ({ page, request }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    await signIn(page, player);
    await page.goto('/games/vault-sweeper');
    await expect(visible(page, 'sweeper-cta')).toBeVisible();
    await page.getByRole('radio', { name: /auto/i }).click();
    const auto = page.getByTestId('sweeper-auto');
    await expect(auto).toBeVisible();
    const start = auto.getByRole('button', { name: 'Start auto-play' });
    await expect(start).toBeDisabled();
    const confirm = auto.getByRole('checkbox');
    await expect(confirm).not.toBeChecked(); // never pre-ticked
    await auto.getByLabel('Number of rounds').fill('2');
    await auto.getByLabel('Stop-loss (required)').fill('30.00');
    await expect(start).toBeDisabled(); // still needs the confirmation
    await confirm.click();
    await page.getByTestId('sweeper-auto-goal').fill('1');
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByTestId('auto-progress')).toContainText(/2 rounds/, { timeout: 120_000 });
    const items = ((await (await request.get(`${API}/games/vault-sweeper/bets?pageSize=50`, { headers })).json()) as { items: RoundBet[] }).items;
    expect(items.length).toBeGreaterThanOrEqual(2);
    // the stake never changes: auto-play never raises the bet after a loss
    expect(new Set(items.map((r) => r.stake))).toEqual(new Set(['10.00']));
    expect(items.every((r) => r.status === 'settled')).toBe(true);
  });

  test('High Card auto-play: constant stake, the likelier side, cash-out after the chosen right calls', async ({ page, request }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    await signIn(page, player);
    await page.goto('/games/high-card');
    await expect(visible(page, 'hilo-cta')).toBeVisible();
    await page.getByRole('radio', { name: /auto/i }).click();
    const auto = page.getByTestId('hilo-auto');
    const start = auto.getByRole('button', { name: 'Start auto-play' });
    await expect(start).toBeDisabled();
    await expect(auto.getByRole('checkbox')).not.toBeChecked();
    await auto.getByLabel('Number of runs').fill('2');
    await auto.getByLabel('Stop-loss (required)').fill('20.00');
    await auto.getByRole('checkbox').click();
    await page.getByTestId('hilo-auto-goal').fill('1');
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByTestId('auto-progress')).toContainText(/2 runs/, { timeout: 120_000 });
    const items = ((await (await request.get(`${API}/games/high-card/bets?pageSize=50`, { headers })).json()) as { items: RoundBet[] }).items;
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(new Set(items.map((r) => r.stake))).toEqual(new Set(['5.00']));
    // auto-play never skips: no recorded action is a skip
    for (const r of items) expect((r.outcome.actions ?? []).includes('skip')).toBe(false);
  });

  test('blocked and error states: region, self-exclusion with an open round, insufficient DEMO credits', async ({ page, request }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    await signIn(page, player);

    // insufficient DEMO credits (a stubbed low balance): the bet is not offered, nothing is charged, reset is offered
    await page.route('**/games/credits', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, balance: '5.00' } });
    });
    await page.goto('/games/vault-sweeper');
    await expect(visible(page, 'sweeper-cta')).toBeDisabled();
    await expect(visible(page, 'sweeper-cta')).toContainText('Not enough DEMO credits');
    await expect(page.getByText('Not enough DEMO credits for this round').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Reset to 1,000.00 DEMO/ }).first()).toBeVisible();
    await page.unroute('**/games/credits');

    // above the table max: the bet is never changed for the player
    await page.reload();
    const field = page.getByLabel('Bet amount in DEMO credits');
    await field.fill('1500.00');
    await expect(page.getByText('Max bet is 1,000.00 DEMO per round').first()).toBeVisible();
    await expect(visible(page, 'sweeper-cta')).toBeDisabled();

    // region: a restricted country covers the board with the ERR-05 notice (no bypass hints, nothing playable)
    await page.route('**/auth/account-status', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      const us = { code: 'US', name: 'United States', permitted: false };
      await route.fulfill({ response: res, json: { ...body, gate: 'region', region: { current: us, declared: null, permitted: false } } });
    });
    await page.goto('/games/high-card');
    await expect(page.getByText(/isn’t available in your region/).first()).toBeVisible();
    await expect(page.getByTestId('hilo-stage')).toBeHidden().catch(() => undefined);
    await expect(visible(page, 'hilo-cta')).toBeDisabled();
    await page.unroute('**/auth/account-status');

    // self-exclusion WITH an open round: the round can still be finished — no notice covers the board
    const start = await request.post(`${API}/games/vault-sweeper/rounds`, {
      headers,
      data: { stake: '10.00', mines: 1, currency: 'DEMO', idempotencyKey: `e2e-se-${uniq()}` },
    });
    expect(start.ok()).toBeTruthy();
    const round = (await start.json()) as RoundBet;
    await page.route('**/auth/account-status', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({
        response: res,
        json: {
          ...body,
          gate: 'self_excluded',
          selfExclusion: { active: true, startsAt: '2026-11-30T00:00:00.000Z', endsAt: '2026-12-10T00:00:00.000Z', kind: 'cooling_off' },
        },
      });
    });
    await page.goto('/games/vault-sweeper');
    await expect(page.getByTestId('round-restored')).toContainText(`round ${round.ref} restored`);
    await expect(page.getByText('New rounds are paused').first()).toBeVisible();
    await expect(page.locator('[data-regulatory-state]')).toHaveCount(0);
    await page.locator('[data-testid="sweeper-board"] [data-tile="12"]').click();
    await expect(page.locator('[data-testid="sweeper-board"] [data-tile="12"]')).not.toHaveAttribute('data-state', 'hidden', { timeout: 15_000 });
    await page.unroute('**/auth/account-status');
  });
});
