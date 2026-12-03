/**
 * Games close-out pass 4 (key "games") against a running web (DEV MOCK auth) + API:
 *  P4-Q28    Pool Dice (motion on): a Max stake never shows "Not enough DEMO credits" in the middle of a valid roll; the
 *            caption under the Roll button and the auto-play "N rolls · net" line change only when the marker lands —
 *            the same for the Double Side auto-play line when the coin lands
 *  P4-G01    Double Side with legacy DEMO history rows (no params, dice-shaped outcome): My flips expands them without
 *            crashing, the game page shows neutral discs — never "landed Tails"
 *  P4-G04    a player on a break whose account-status / responsible-gaming answers are late (or fail) is never told they are
 *            self-excluded "Permanently"; a Twenty-One move that adds a stake and is refused for a break uses the shared
 *            ERR-05 notice, not the raw server text
 *  P4-COPY-b the blocked notice never claims "withdrawals are not affected" next to a withdrawals hold
 *
 *   E2E_BASE_URL=http://localhost:3318 E2E_API_URL=http://localhost:4318 pnpm --filter @gp/web exec playwright test e2e/games-pass4.spec.ts
 */
import { expect, type APIRequestContext, type Page, type Response, type Route } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);
/** CORS headers for a stubbed API response (the web and the API are different origins). */
const CORS = { 'access-control-allow-origin': new URL(BASE).origin, 'access-control-allow-credentials': 'true' };

interface Player {
  did: string;
  token: string;
}

async function createPlayer(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-gp4-${uniq()}`;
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

// ── a recorder of what the page shows, with timestamps ───────────────────────────────────────

interface Snap {
  t: number;
  banner: boolean;
  /** "Not enough DEMO credits" anywhere on screen. */
  notEnough: boolean;
  /** "Your bet is more than your DEMO balance (…)". */
  moreThan: boolean;
  /** An enabled "Reset to 1,000.00 DEMO" button. */
  resetEnabled: boolean;
  cta: string;
  caption: string;
  progress: string;
}

/** Samples the page on every DOM change; keeps a snapshot only when something it watches changed. */
async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __gpSeen: Snap[] };
    interface Snap {
      t: number;
      banner: boolean;
      notEnough: boolean;
      moreThan: boolean;
      resetEnabled: boolean;
      cta: string;
      caption: string;
      progress: string;
    }
    const visible = (sel: string) =>
      [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.offsetParent !== null || e.getClientRects().length > 0);
    w.__gpSeen = [];
    const sample = () => {
      const text = document.body.innerText;
      const snap: Snap = {
        t: performance.now(),
        banner: !!document.querySelector('[data-testid="result-banner"]'),
        notEnough: /Not enough DEMO credits/.test(text),
        moreThan: /more than your DEMO balance/.test(text),
        resetEnabled: [...document.querySelectorAll<HTMLButtonElement>('button')].some(
          (b) => /^\s*Reset to /.test(b.textContent ?? '') && !b.disabled && b.offsetParent !== null,
        ),
        cta: (visible('[data-testid="dice-roll"], [data-testid="coinflip-flip"]')?.textContent ?? '').trim(),
        caption: (visible('[data-testid="dice-caption"]')?.textContent ?? '').trim(),
        progress: (document.querySelector('[data-testid="auto-progress"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      };
      const last = w.__gpSeen[w.__gpSeen.length - 1];
      if (!last || (Object.keys(snap) as (keyof Snap)[]).some((k) => k !== 't' && snap[k] !== last[k])) w.__gpSeen.push(snap);
    };
    new MutationObserver(sample).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    sample();
  });
}

const seen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __gpSeen: Snap[] }).__gpSeen);

/** Times at which the result banner appeared (the marker / coin landed). */
function landings(s: Snap[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < s.length; i += 1) if (s[i]!.banner && !s[i - 1]!.banner) out.push(s[i]!.t);
  return out;
}

/** "2 rolls · net −2.00" out of the progress line ("Running · 2 rolls · net −2.00 DEMODEMO credits"). */
const core = (progress: string) => /\d+ (?:rolls|flips) · net \S+/.exec(progress)?.[0] ?? '';

/** The reveal of a roll is one React commit: allow a few frames between the banner and the other changes. */
const SLACK_MS = 150;

const BETS_POST = (url: string, slug: string) => url.endsWith(`/games/${slug}/bets`);

async function setTarget(page: Page, v: string) {
  const target = page.getByTestId('dice-target');
  await target.fill(v);
  await target.blur();
}

async function setStake(page: Page, v: string) {
  const stake = page.getByLabel('Bet amount in DEMO credits');
  await stake.fill(v);
  await stake.blur();
}

// ── P4-Q28 ────────────────────────────────────────────────────────────────────────────────────

for (const width of [1440, 390]) {
  test.describe(`P4-Q28 · Pool Dice Max stake at ${width} (motion on)`, () => {
    test.use({ reducedMotion: 'no-preference', viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(180_000);

    test('Max (all-in) never shows "Not enough DEMO credits" or an enabled reset mid-roll; the label stays "Rolling…"', async ({
      page,
      request,
    }) => {
      const player = await createPlayer(request);
      await signIn(page, player);
      await page.goto('/games/pool-dice');
      await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toContainText('1,000.00', {
        timeout: 60_000,
      });
      await setTarget(page, '2.00'); // 98 % to win
      await page.getByRole('button', { name: 'Maximum bet' }).click();
      await expect(page.getByLabel('Bet amount in DEMO credits')).toHaveValue('1000.00');
      const roll = page.getByTestId('dice-roll').locator('visible=true').first();
      await expect(roll).toHaveText(/Roll over 2\.00 · 1,000\.00 DEMO/);

      await record(page);
      let answeredAt = 0;
      page.on('response', (r) => {
        if (r.request().method() === 'POST' && BETS_POST(r.url(), 'pool-dice')) answeredAt = Date.now();
      });
      await roll.click();
      await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 30_000 });
      expect(answeredAt).toBeGreaterThan(0);
      expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(500); // the marker really took ~800 ms

      const s = await seen(page);
      const [landed] = landings(s);
      expect(landed, JSON.stringify(s)).toBeDefined();
      const mid = s.filter((x) => x.t < landed! - SLACK_MS);
      expect(mid.length).toBeGreaterThan(0);
      // while the marker rolls the stake is valid: no refusal wording, no enabled reset
      expect(mid.filter((x) => x.notEnough || x.moreThan || x.resetEnabled), JSON.stringify(mid)).toEqual([]);
      expect(mid.some((x) => /^Rolling/.test(x.cta)), JSON.stringify(mid.map((x) => x.cta))).toBe(true);
      expect(mid.filter((x) => /Not enough/.test(x.cta))).toEqual([]);
    });
  });
}

test.describe('P4-Q28 · Pool Dice reveals the outcome only when the marker lands (motion on)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(240_000);

  test('the caption under the Roll button flips with the result banner, not when the server answers', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/pool-dice');
    await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toContainText('1,000.00', {
      timeout: 60_000,
    });
    await setTarget(page, '98.00'); // roll over 98.00 → loses ~98 % of the time
    await setStake(page, '1');
    const roll = page.getByTestId('dice-roll').locator('visible=true').first();
    await expect(roll).toHaveText(/Roll over 98\.00 · 1\.00 DEMO/);
    const caption = page.getByTestId('dice-caption');

    let sawLoss = false;
    for (let n = 0; n < 6 && !sawLoss; n += 1) {
      const before = ((await caption.textContent()) ?? '').trim();
      await record(page);
      let answeredAt = 0;
      const onResponse = (r: Response) => {
        if (r.request().method() === 'POST' && BETS_POST(r.url(), 'pool-dice')) answeredAt = Date.now();
      };
      page.on('response', onResponse);
      await roll.click();
      await expect(page.getByTestId('result-banner')).toBeVisible({ timeout: 30_000 });
      page.off('response', onResponse);
      expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(500);

      const s = await seen(page);
      const [landed] = landings(s);
      expect(landed, JSON.stringify(s)).toBeDefined();
      // before the marker lands the caption is exactly what it was before this roll
      const mid = s.filter((x) => x.t < landed! - SLACK_MS);
      expect(mid.map((x) => x.caption).filter((c) => c !== before), JSON.stringify(mid)).toEqual([]);
      const lost = (await page.getByTestId('result-banner').getAttribute('data-result')) !== 'win';
      if (lost) {
        await expect(caption).toContainText('A loss doesn’t make a win “due”');
        sawLoss = true;
      } else {
        await expect(caption).not.toContainText('A loss doesn’t make a win');
      }
    }
    expect(sawLoss, 'six rolls over 98.00 in a row won').toBe(true);
  });
});

for (const width of [1440, 390]) {
  test.describe(`P4-Q28 · auto-play progress at ${width} (motion on)`, () => {
    test.use({ reducedMotion: 'no-preference', viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(240_000);

    test('Pool Dice: "N rolls · net" changes only when the marker lands', async ({ page, request }) => {
      const player = await createPlayer(request);
      await signIn(page, player);
      await page.goto('/games/pool-dice');
      await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toContainText('1,000.00', {
        timeout: 60_000,
      });
      await setTarget(page, '98.00');
      await setStake(page, '1');
      await page.getByRole('radio', { name: 'auto' }).click();
      await page.getByLabel('Number of rolls').fill('2');
      await page.getByPlaceholder('e.g. 20.00').fill('5.00');
      await page.getByRole('checkbox', { name: /I understand auto-play places up to 2 rolls/ }).check();

      await record(page);
      await page.getByRole('button', { name: 'Start auto-play' }).click();
      const progress = page.getByTestId('auto-progress');
      await expect(progress).toContainText('Auto-play finished all bets', { timeout: 60_000 });
      await expect(progress).toContainText('2 rolls');

      const s = await seen(page);
      const lands = landings(s);
      expect(lands.length, JSON.stringify(s)).toBeGreaterThanOrEqual(2);
      // every change of the "N rolls · net ±X" part of the progress line (after it first appears) coincides with a marker
      // landing — the status word in front of it ("Running" → "Auto-play finished…") follows after the pause
      const changes = s.filter((x, i) => i > 0 && core(x.progress) && core(s[i - 1]!.progress) && core(x.progress) !== core(s[i - 1]!.progress));
      expect(changes.filter((x) => /^[12] rolls/.test(core(x.progress))).length).toBeGreaterThanOrEqual(2);
      for (const c of changes) {
        const near = lands.some((l) => Math.abs(l - c.t) <= SLACK_MS);
        expect(near, `progress "${c.progress}" at ${Math.round(c.t)} ms; landings ${lands.map(Math.round).join(', ')}`).toBe(true);
      }
    });
  });
}

test.describe('P4-Q28 · Double Side auto-play progress (same rule: when the coin lands)', () => {
  test.use({ reducedMotion: 'no-preference' });
  test.setTimeout(240_000);

  test('"N flips · net" changes only when the coin has landed', async ({ page, request }) => {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.goto('/games/double-side');
    await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toContainText('1,000.00', {
      timeout: 60_000,
    });
    await page.getByLabel('Bet amount in DEMO credits').fill('1');
    await page.getByLabel('Bet amount in DEMO credits').blur();
    await page.getByRole('radio', { name: 'auto' }).click();
    await page.getByLabel('Number of flips').fill('2');
    await page.getByPlaceholder('e.g. 20.00').fill('5.00');
    await page.getByRole('checkbox', { name: /I understand auto-play places up to 2 flips/ }).check();

    await record(page);
    await page.getByRole('button', { name: 'Start auto-play' }).click();
    const progress = page.getByTestId('auto-progress');
    await expect(progress).toContainText('Auto-play finished all bets', { timeout: 90_000 });
    await expect(progress).toContainText('2 flips');

    const s = await seen(page);
    const lands = landings(s);
    expect(lands.length, JSON.stringify(s)).toBeGreaterThanOrEqual(2);
    const changes = s.filter((x, i) => i > 0 && core(x.progress) && core(s[i - 1]!.progress) && core(x.progress) !== core(s[i - 1]!.progress));
    expect(changes.filter((x) => /^[12] flips/.test(core(x.progress))).length).toBeGreaterThanOrEqual(2);
    for (const c of changes) {
      const near = lands.some((l) => Math.abs(l - c.t) <= SLACK_MS);
      expect(near, `progress "${c.progress}" at ${Math.round(c.t)} ms; landings ${lands.map(Math.round).join(', ')}`).toBe(true);
    }
  });
});

// ── P4-G01 ────────────────────────────────────────────────────────────────────────────────────

const SEED_HASH = 'a'.repeat(64);

/** A page of /games/double-side/bets as the API serves it: one real flip and legacy DEMO history rows (CF-21 … CF-26). */
function flipsPage() {
  const base = {
    game: { slug: 'double-side', name: 'Double Side' },
    status: 'settled',
    stake: '2.50',
    payout: '0.00',
    net: '-2.50',
    win: false,
    fee: '0.00',
    currency: 'DEMO',
    isDemo: true,
    settledAt: null,
  };
  const real = {
    ...base,
    id: '11111111-1111-4111-8111-111111111111',
    ref: 'CF-31',
    multiplier: '0.0000',
    params: { pick: 'heads' },
    outcome: { pick: 'heads', side: 'tails', u32: 3_000_000_000, win: false },
    fairness: { seedPairId: 'p1', serverSeedHash: SEED_HASH, clientSeed: 'c1', nonce: 4, revealed: true },
    rulesVersion: 'double-side/1',
    createdAt: new Date(Date.now() - 60_000).toISOString(),
  };
  const legacy = (n: number) => ({
    ...base,
    id: `2222222${n}-2222-4222-8222-222222222222`,
    ref: `CF-2${n}`,
    multiplier: null,
    params: null,
    outcome: { roll: '23.13', target: '49.00', condition: 'over', won: false, multiplier: '1.96' },
    fairness: { seedPairId: 'p2', serverSeedHash: SEED_HASH, clientSeed: `demo-history-v1-2-nova`, nonce: n, revealed: true },
    rulesVersion: null,
    createdAt: new Date(Date.now() - (n + 2) * 3_600_000).toISOString(),
  });
  const items = [real, legacy(6), legacy(5)];
  return {
    items,
    page: 1,
    pageSize: 10,
    total: items.length,
    totalPages: 1,
    summary: {
      bets: items.length,
      wagered: '7.50',
      returned: '0.00',
      net: '-7.50',
      wins: 0,
      losses: items.length,
      landed: { heads: 0, tails: 1 },
      outcomes: { win: 0, lose: items.length, push: 0 },
    },
    currency: 'DEMO',
    isDemo: true,
  };
}

async function stubFlips(page: Page) {
  await page.route(/\/games\/double-side\/bets(\?.*)?$/, (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(flipsPage()),
    });
  });
}

for (const width of [1440, 390]) {
  test.describe(`P4-G01 · legacy DEMO history rows in Double Side at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1024 } });
    test.setTimeout(180_000);

    test('My flips: expanding a legacy row says "not replayable" — no crash', async ({ page, request }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const player = await createPlayer(request);
      await signIn(page, player);
      await stubFlips(page);
      await page.goto('/games/double-side/my-flips');
      await page.getByRole('radio', { name: 'All', exact: true }).click();
      await expect(page.getByText('CF-26').first()).toBeVisible({ timeout: 60_000 });
      if (width === 1440) {
        await page.getByRole('button', { name: /Verify\s*CF-26/ }).click();
      } else {
        await page.getByRole('button', { name: /CF-26/ }).click();
      }
      const detail = page.getByTestId('flip-detail-CF-26');
      await expect(detail).toBeVisible();
      await expect(detail).toContainText('Not replayable (legacy demo record)');
      await expect(page.getByText('Application error')).toHaveCount(0);
      expect(errors, errors.join('\n')).toEqual([]);
      // the real flip next to it still shows its sides; the legacy rows never read "Tails"
      await expect(page.getByText('CF-31').first()).toBeVisible();
      const body = await page.locator('main').innerText();
      expect(body.match(/landed Tails/gi)?.length ?? 0).toBeLessThanOrEqual(1);
    });

    test('game page: legacy rows are neutral discs (no "landed Tails") and are not counted', async ({ page, request }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const player = await createPlayer(request);
      await signIn(page, player);
      await stubFlips(page);
      await page.goto('/games/double-side');
      const legacy = page.getByRole('button', { name: 'CF-26: Not replayable (legacy demo record) — verify' });
      await expect(legacy).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('button', { name: 'CF-31: landed Tails, lose — verify' })).toBeVisible();
      await expect(page.getByRole('button', { name: /CF-2[56]: landed/ })).toHaveCount(0);
      await expect(page.getByText('Heads 0 · Tails 1 (2 legacy demo records not counted)')).toBeVisible();
      expect(errors, errors.join('\n')).toEqual([]);
    });
  });
}

// ── P4-G04 ────────────────────────────────────────────────────────────────────────────────────

/** Records every ERR-05 state / headline the page shows (with the time). */
async function recordRegulatory(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __gpReg: { t: number; state: string; text: string }[] };
    w.__gpReg = [];
    const sample = () => {
      const el = document.querySelector('[data-regulatory-state]');
      const state = el?.getAttribute('data-regulatory-state') ?? '';
      const text = (el?.querySelector('h2, h3, h1')?.textContent ?? '').trim();
      const last = w.__gpReg[w.__gpReg.length - 1];
      if (!last || last.state !== state || last.text !== text) w.__gpReg.push({ t: performance.now(), state, text });
    };
    const start = () => new MutationObserver(sample).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start);
  });
}
const regSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __gpReg: { t: number; state: string; text: string }[] }).__gpReg);

test.describe('P4-G04 · a break whose status is not known yet is never "Permanently"', () => {
  test.setTimeout(180_000);

  test('account-status and responsible-gaming answer 5 s late: neutral card first, then the break — never self-excluded', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: { authorization: `Bearer ${player.token}` },
      data: { duration: '24h', confirm: true },
    });
    expect(brk.ok()).toBeTruthy();
    await signIn(page, player);
    const late = async (route: Route) => {
      await new Promise((r) => setTimeout(r, 5_000));
      await route.continue().catch(() => undefined);
    };
    await page.route('**/auth/account-status', late);
    await page.route(/\/responsible-gaming(\?.*)?$/, late);
    await recordRegulatory(page);
    await page.goto('/games/pool-dice');
    const brkCard = page.locator('[data-regulatory-state="cooling_off"]');
    await expect(brkCard).toBeVisible({ timeout: 60_000 });
    await expect(brkCard.getByRole('heading', { name: /^You’re on a break until / })).toBeVisible();
    const states = await regSeen(page);
    expect(states.map((s) => s.state).filter(Boolean), JSON.stringify(states)).not.toContain('self_excluded');
    expect(JSON.stringify(states)).not.toMatch(/self-excluded|Permanently/i);
    // while it was unknown the card was the neutral one
    expect(states.map((s) => s.state)).toContain('paused_unknown');
    expect(states.find((s) => s.state === 'paused_unknown')?.text).toBe('Play is paused on your account');
  });

  test('both requests fail: the neutral card stays (with "Check again"), never "Permanently"', async ({ page, request }) => {
    const player = await createPlayer(request);
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: { authorization: `Bearer ${player.token}` },
      data: { duration: '24h', confirm: true },
    });
    expect(brk.ok()).toBeTruthy();
    await signIn(page, player);
    const fail = (route: Route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'try again' } }),
      });
    await page.route('**/auth/account-status', fail);
    await page.route(/\/responsible-gaming(\?.*)?$/, fail);
    await page.goto('/games/pool-dice');
    const card = page.locator('[data-regulatory-state="paused_unknown"]');
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(card.getByRole('heading', { name: 'Play is paused on your account' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Check again' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Open your wallet' })).toBeVisible();
    await expect(page.getByText(/Permanently|self-excluded/i)).toHaveCount(0);
  });
});

test.describe('P4-G04 · Twenty-One: a refused stake-adding move during an open hand uses the shared ERR-05 notice', () => {
  test.setTimeout(180_000);

  test('Double / insurance refused with SELF_EXCLUDED → "You’re on a break until …", not the raw message', async ({
    page,
    request,
  }) => {
    const player = await createPlayer(request);
    const headers = { authorization: `Bearer ${player.token}` };
    // an open hand on the server (naturals settle at once: deal again until one stays open)
    let open = false;
    for (let i = 0; i < 8 && !open; i += 1) {
      const dealt = await request.post(`${API}/games/twenty-one/hands`, {
        headers,
        data: { stake: '10.00', currency: 'DEMO', idempotencyKey: `e2e-gp4-${uniq()}` },
      });
      expect(dealt.ok(), await dealt.text()).toBeTruthy();
      const cur = await request.get(`${API}/games/twenty-one/hands/current`, { headers });
      const body = (await cur.json()) as { active?: unknown } | null;
      open = !!(body && (('active' in body && body.active) || (!('active' in body) && 'id' in body)));
    }
    expect(open, 'could not get an open Twenty-One hand').toBe(true);

    await signIn(page, player);
    await page.route(/\/games\/twenty-one\/hands\/[^/]+\/action$/, (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({
          error: {
            code: 'SELF_EXCLUDED',
            message: 'You are on a break — new stakes are refused',
            statusCode: 403,
            requestId: 'e2e-gp4',
            details: { kind: 'cooling_off', endsAt: new Date(Date.now() + 24 * 3_600_000).toISOString() },
          },
        }),
      }),
    );
    await page.goto('/games/twenty-one');
    const insurance = page.locator('[data-testid="bj-insurance-yes"]:not([disabled])').locator('visible=true').first();
    const double = page.getByTestId('bj-double').locator('visible=true').first();
    await expect(insurance.or(double)).toBeVisible({ timeout: 60_000 });
    await expect(insurance.or(double)).toBeEnabled();
    await insurance.or(double).click();
    await expect(page.getByText(/You’re on a break until/).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('You are on a break — new stakes are refused')).toHaveCount(0);
    await expect(page.getByText('That move wasn’t made')).toHaveCount(0);
  });
});

// ── P4-COPY-b ─────────────────────────────────────────────────────────────────────────────────

test.describe('P4-COPY-b · the blocked notice claims only what is true about withdrawals', () => {
  test.setTimeout(180_000);

  async function blockedPage(page: Page, request: APIRequestContext, withdrawalsFrozen: boolean) {
    const player = await createPlayer(request);
    await signIn(page, player);
    await page.route('**/auth/account-status', async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as Record<string, unknown>;
      const restrictions = [
        { type: 'gaming_blocked', since: new Date().toISOString(), reference: 'RS-E2E-1' },
        ...(withdrawalsFrozen ? [{ type: 'withdrawals_frozen', since: new Date().toISOString(), reference: 'RS-E2E-2' }] : []),
      ];
      await route.fulfill({
        response: res,
        json: { ...json, gate: 'under_review', restrictions, paused: { gaming: true, deposits: false, withdrawals: withdrawalsFrozen } },
      });
    });
    await page.goto('/games/pool-dice');
    const card = page.getByRole('alert').filter({ hasText: 'Games are paused on your account' });
    await expect(card).toBeVisible({ timeout: 60_000 });
    return card;
  }

  test('gaming block + withdrawals hold: says the hold, never "withdrawals are not affected"', async ({ page, request }) => {
    const card = await blockedPage(page, request, true);
    await expect(card).toContainText('Withdrawals are on hold as well');
    await expect(card).not.toContainText(/withdrawals are not affected|aren’t affected/i);
  });

  test('gaming block alone: the wallet really is untouched, and it says so', async ({ page, request }) => {
    const card = await blockedPage(page, request, false);
    await expect(card).toContainText('Your balance, history and withdrawals are not affected by this pause');
  });
});

// ── P5-Q28 ────────────────────────────────────────────────────────────────────────────────────
// The first bet of every page load sends the RG heartbeat, and its answer invalidates `/games/credits`: the refetch lands
// ~100 ms into the roll / flip, while the marker / coin is still moving. If the stake is validated against those LIVE
// credits, a Max stake that LOST (post-bet balance 0.00) flips to "Not enough DEMO credits" + an enabled "Reset to …"
// before the result — an early reveal of the outcome. The P4 Max test above rolls over 2.00 (a 98 % WIN), so it never
// reached this path. These tests force a loss at Max and prove the refetch really landed mid-animation.

/** Times (page clock) at which a GET /games/credits answer arrived. */
async function trackCreditsAnswers(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __gpCreditsAt: number[] };
    w.__gpCreditsAt = [];
    const orig = window.fetch.bind(window);
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await orig(...args);
      const req = args[0];
      const url = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
      const method = (args[1]?.method ?? (typeof req === 'object' && 'method' in req ? req.method : 'GET')).toUpperCase();
      if (method === 'GET' && /\/games\/credits(\?|$)/.test(url)) w.__gpCreditsAt.push(performance.now());
      return res;
    };
  });
}
const creditsAnswers = (page: Page) =>
  page.evaluate(() => (window as unknown as { __gpCreditsAt: number[] }).__gpCreditsAt);

/** The balance chip shows an empty balance (a loss at Max leaves exactly 0.00). */
const ZERO_BALANCE = /(^|[^\d,.])0\.00(\D|$)/;

interface MaxCase {
  slug: 'pool-dice' | 'double-side';
  noun: string;
  /** Prepares the bet that is placed after "Max" (the target for Pool Dice). */
  prepare: (page: Page) => Promise<void>;
  cta: RegExp;
  /** Wins (a refetch cannot leak anything) — the attempt is repeated with a fresh player. */
  attempts: number;
}

const MAX_CASES: MaxCase[] = [
  {
    slug: 'pool-dice',
    noun: 'roll',
    prepare: (page) => setTarget(page, '98.00'), // roll over 98.00 → a 2 % chance to win: Max loses 98 % of the time
    cta: /Roll over 98\.00 · 1,000\.00 DEMO/,
    attempts: 6,
  },
  {
    slug: 'double-side',
    noun: 'flip',
    prepare: () => Promise.resolve(), // Heads, 50 %
    cta: /Flip for Heads · 1,000\.00 DEMO/,
    attempts: 12,
  },
];

for (const c of MAX_CASES) {
  for (const width of [1440, 390]) {
    test.describe(`P5-Q28 · ${c.slug} Max stake that LOSES at ${width} (motion on)`, () => {
      test.setTimeout(420_000);

      test(`no "Not enough DEMO credits", amount error, enabled Reset or changed button label before the result banner`, async ({
        browser,
        request,
      }) => {
        let proved = false;
        for (let attempt = 0; attempt < c.attempts && !proved; attempt += 1) {
          const context = await browser.newContext({
            baseURL: BASE,
            viewport: { width, height: width === 390 ? 844 : 1024 },
            reducedMotion: 'no-preference',
          });
          const page = await context.newPage();
          try {
            const player = await createPlayer(request);
            await signIn(page, player);
            await page.goto(`/games/${c.slug}`);
            await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toContainText('1,000.00', {
              timeout: 60_000,
            });
            await c.prepare(page);
            await page.getByRole('button', { name: 'Maximum bet' }).click();
            await expect(page.getByLabel('Bet amount in DEMO credits')).toHaveValue('1000.00');
            const action = page.locator('[data-testid="dice-roll"], [data-testid="coinflip-flip"]').locator('visible=true').first();
            await expect(action).toHaveText(c.cta);

            await record(page);
            await trackCreditsAnswers(page);
            let answeredAt = 0;
            page.on('response', (r) => {
              if (r.request().method() === 'POST' && BETS_POST(r.url(), c.slug)) answeredAt = Date.now();
            });
            await action.click();
            const banner = page.getByTestId('result-banner');
            await expect(banner).toBeVisible({ timeout: 30_000 });
            expect(answeredAt).toBeGreaterThan(0);
            expect(Date.now() - answeredAt).toBeGreaterThanOrEqual(500); // the animation really took time

            if ((await banner.getAttribute('data-result')) === 'win') continue; // a win cannot leak: next fresh player

            const s = await seen(page);
            const [landed] = landings(s);
            expect(landed, JSON.stringify(s)).toBeDefined();
            const mid = s.filter((x) => x.t < landed! - SLACK_MS);
            expect(mid.length).toBeGreaterThan(0);
            // the credits refetch really landed while the animation was running (the path that used to leak)
            const answers = (await creditsAnswers(page)).filter((t) => t < landed! - SLACK_MS);
            expect(answers.length, `no /games/credits answer before the ${c.noun} landed`).toBeGreaterThan(0);

            // …and nothing on screen reacted to it before the result: no refusal wording, no enabled Reset, same label
            expect(mid.filter((x) => x.notEnough || x.moreThan || x.resetEnabled), JSON.stringify(mid)).toEqual([]);
            expect(mid.filter((x) => /Not enough/.test(x.cta)), JSON.stringify(mid.map((x) => x.cta))).toEqual([]);
            expect(mid.some((x) => /^(Rolling|Flipping)/.test(x.cta)), JSON.stringify(mid.map((x) => x.cta))).toBe(true);
            const labels = [...new Set(mid.map((x) => x.cta))];
            expect(labels.every((l) => c.cta.test(l) || /^(Rolling|Flipping)/.test(l)), JSON.stringify(labels)).toBe(true);

            // after the reveal the REAL balance is on screen (the refetch is not suppressed, only held back)
            await expect(page.getByTestId('demo-credits-balance').locator('visible=true').first()).toHaveText(ZERO_BALANCE, {
              timeout: 15_000,
            });
            proved = true;
          } finally {
            await context.close();
          }
        }
        expect(proved, `${c.attempts} fresh players in a row won a Max ${c.noun} (a ${c.slug === 'pool-dice' ? '2' : '50'} % chance each)`).toBe(true);
      });
    });
  }
}
