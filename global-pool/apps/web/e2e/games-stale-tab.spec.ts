/**
 * A round finished somewhere else (another tab / device) while this tab still shows it open — Vault Sweeper and High Card.
 *
 * Finding from the independent merged-tree verification of wave 1: the next move in the stale tab was refused (409), the
 * table resynced from `GET /games/bets/:id`, which carries no `round` view, so the board stayed all-hidden / the run strip
 * empty and the stats read "1.00x" under a "Cashed out at 1.12x" banner, plus a notice with a raw internal UUID.
 *
 * Expected now: the table is rebuilt from the stored settled outcome (same story as the banner), the notice says the round
 * is already over, and no internal id is printed. DEMO credits only — no cash value.
 *
 *   E2E_BASE_URL=http://localhost:3131 E2E_API_URL=http://localhost:4231 pnpm --filter @gp/web exec playwright test e2e/games-stale-tab.spec.ts
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const uniq = () => Math.random().toString(36).slice(2, 10);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

interface Player {
  did: string;
  token: string;
}
interface RoundBet {
  id: string;
  ref: string;
  status: 'active' | 'settled';
  round?: { status: string; current?: string; offer?: Record<string, { chance: string } | null> | null; multiplier: string };
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-st-${uniq()}`;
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

const post = async <T,>(request: APIRequestContext, p: Player, path: string, data: Record<string, unknown>): Promise<T> => {
  const res = await request.post(`${API}${path}`, { headers: { authorization: `Bearer ${p.token}` }, data: { ...data, idempotencyKey: `e2e-st-${uniq()}` } });
  expect(res.ok(), `${path} → ${res.status()}`).toBeTruthy();
  return (await res.json()) as T;
};

test.describe('a round finished in another tab: the stale tab ends up coherent (DEMO credits only)', () => {
  test.setTimeout(180_000);

  test('Vault Sweeper: the board shows how the round ended; the notice names no internal id', async ({ page, request }) => {
    const player = await createPlayer(request);

    // one gem found, then the round stays open on the server: the stale tab will show it as open
    let id = '';
    for (let attempt = 0; attempt < 8 && !id; attempt++) {
      const start = await post<RoundBet>(request, player, '/games/vault-sweeper/rounds', { stake: '10.00', mines: 1, currency: 'DEMO' });
      const tile = 12;
      const r = await post<RoundBet>(request, player, `/games/vault-sweeper/rounds/${start.id}/reveal`, { tile });
      if (r.round?.status === 'active') id = start.id; // 1 mine in 25: the chosen tile is a gem 24 times out of 25
    }
    expect(id, 'a round with one gem').not.toBe('');

    await signIn(page, player);
    await page.goto('/games/vault-sweeper');
    await expect(page.getByTestId('round-restored')).toBeVisible();
    await expect(page.getByTestId('sweeper-board').locator('[data-state="gem"]')).toHaveCount(1);

    // the round is cashed out elsewhere (another tab / device) — this tab does not know yet
    const cashed = await post<RoundBet>(request, player, `/games/vault-sweeper/rounds/${id}/cashout`, {});
    expect(cashed.round?.status).toBe('cashed_out');
    const multiplier = cashed.round!.multiplier;

    // the next move in the stale tab is refused: the table must now tell the same story as the server
    await page.getByTestId('sweeper-board').locator('[data-state="hidden"]').first().click();
    const board = page.getByTestId('sweeper-board');
    await expect(page.getByText('That round is already over')).toBeVisible();
    await expect(board.locator('[data-state="gem"]')).not.toHaveCount(0);
    await expect(board.locator('[data-state="mine"], [data-state="gem-dim"]').first()).toBeVisible(); // the settled layout is shown
    await expect(page.getByTestId('round-stats')).toContainText(`${multiplier}×`);
    await expect(page.getByTestId('round-stats')).not.toContainText('Current multiplier');
    expect(await page.locator('body').innerText()).not.toMatch(UUID);
    await expect(page.getByText(/cashed out at/i).first()).toBeVisible();
  });

  test('High Card: the card, the run strip and the stats show how the run ended; no internal id', async ({ page, request }) => {
    const player = await createPlayer(request);

    // a run with one right call, left open on the server
    let id = '';
    for (let attempt = 0; attempt < 12 && !id; attempt++) {
      const start = await post<RoundBet>(request, player, '/games/high-card/rounds', { stake: '5.00', currency: 'DEMO' });
      const offer = start.round?.offer ?? {};
      const chance = (c: string) => Number(offer[c]?.chance ?? '0');
      const call = chance('higher_or_same') >= chance('lower_or_same') ? 'higher_or_same' : 'lower_or_same';
      const r = await post<RoundBet>(request, player, `/games/high-card/rounds/${start.id}/action`, { action: call });
      if (r.round?.status === 'active') id = start.id;
    }
    expect(id, 'a run with one right call').not.toBe('');

    await signIn(page, player);
    await page.goto('/games/high-card');
    await expect(page.getByTestId('round-restored')).toBeVisible();

    const cashed = await post<RoundBet>(request, player, `/games/high-card/rounds/${id}/cashout`, {});
    expect(cashed.round?.status).toBe('cashed_out');

    // a free move in the stale tab is refused
    await page.getByTestId('hilo-skip').click();
    await expect(page.getByText('That run is already over')).toBeVisible();
    await expect(page.getByTestId('hilo-run-strip')).not.toContainText('No card yet');
    await expect(page.getByTestId('round-stats')).not.toContainText('Run multiplier1.00×');
    await expect(page.getByText(/cashed out at/i).first()).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(UUID);
  });
});
