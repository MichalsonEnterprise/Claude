/**
 * VIP Club (key "vip", PUB-10 + USR-V1…V4) against a running web (DEV MOCK auth) + API, with fresh DEMO players.
 * Happy path: a new player starts at Bronze I → real settled DEMO bets earn points (1 per 1.00 credit) → levels and
 * level-up rewards appear → the points history lists the bets and the level-up → a reward is claimed ONCE from the
 * Rewards page (DEMO credits to the play balance; a second API claim is a 409 ALREADY_CLAIMED) → "Claim all" pays the rest
 * → the claimed rewards are in the history. Blocked path: a break pauses every claim (disabled buttons, the page explains
 * it, the API answers 403 SELF_EXCLUDED, nothing is lost). Also: the public programme for guests (identical table, example
 * tier), the USDT wallet untouched, no USDT in the copy, a failing API shows an error with Try again, no overflow at 390.
 *
 *   E2E_BASE_URL=http://localhost:3126 E2E_API_URL=http://localhost:4226 pnpm --filter @gp/web test:e2e -- e2e/vip.spec.ts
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
  const did = `did:privy:e2e-vip-${uniq()}`;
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

test.describe('VIP Club — DEMO credits only (programme · level · points · rewards · benefits)', () => {
  test.setTimeout(300_000);

  test('a new player earns points from real bets, levels up, claims once and claims the rest', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    const walletBefore: unknown = await (
      await request.get(`${API}/wallet/balances`, { headers: auth(p) })
    ).json();
    await signIn(page, p);

    // USR-V1: a new player starts at Bronze I with nothing to claim
    await page.goto('/account/vip');
    await expect(page.getByRole('heading', { name: 'VIP Club', level: 1 })).toBeVisible();
    await expect(page.getByTestId('vip-level-label')).toHaveText('Bronze I');
    await expect(page.getByTestId('vip-status-points')).toHaveText('0');
    await expect(page.getByTestId('vip-weekly-card')).toContainText('Weekly rewards start at Silver');
    await expect(page.getByTestId('ladder-1')).toContainText('Starting level');

    // two real, settled DEMO bets of 500 → 1,000 points → levels 2 and 3 (0.50 + 0.75)
    await dice(request, p, '500.00');
    await dice(request, p, '500.00');

    await page.goto('/account/vip');
    await expect(page.getByTestId('vip-level-label')).toHaveText('Bronze III', { timeout: 60_000 });
    await expect(page.getByTestId('vip-status-points')).toHaveText('1,000');
    await expect(page.getByTestId('vip-progress-text')).toContainText('500 points to Level 4');
    await expect(page.getByRole('link', { name: /Rewards/ }).first()).toBeVisible();

    // USR-V2: the history lists the bets and the level-ups, newest first, with the running balance
    await page.getByRole('link', { name: 'Points', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Status points', level: 1 })).toBeVisible();
    await expect(page.getByTestId('kpi-status')).toContainText('1,000');
    await expect(page.getByTestId('kpi-week')).toContainText('+1,000');
    await expect(page.getByTestId('vip-history')).toContainText('Pool Dice');
    await expect(page.getByTestId('vip-history')).toContainText('500.00 DEMO credits staked');
    await expect(page.getByTestId('vip-history')).toContainText('Level up — Bronze III (Level 3)');
    await expect(page.getByTestId('vip-history-range')).toContainText('1–4 of 4');
    await page.getByTestId('vip-filter-vip').click();
    await expect(page.getByTestId('vip-history-range')).toContainText('1–2 of 2');
    await page.getByTestId('vip-filter-table').click();
    await expect(page.getByText('No results').or(page.getByText('Nothing in this view yet'))).toBeVisible();
    await page.getByTestId('vip-filter-all').click();

    // USR-V3: two rewards are ready — claim ONE, then claim all
    await page.getByRole('link', { name: /^Rewards/ }).first().click();
    await expect(page.getByRole('heading', { name: 'VIP rewards', level: 1 })).toBeVisible();
    await expect(page.getByTestId('vip-claimable-total')).toContainText('1.25');
    await expect(page.getByTestId('vip-claim')).toHaveCount(2);
    await expect(page.getByTestId('vip-ready')).toContainText('never expires');
    await expect(page.getByTestId('vip-ready')).toContainText('no cash value');
    const walletMid = await balance(request, p);
    const lvl2 = page.getByTestId('reward-level_up').filter({ hasText: /Level 2\)/ });
    await lvl2.getByTestId('vip-claim').click();
    await expect(page.getByTestId('vip-claimable-total')).toContainText('0.75', { timeout: 30_000 });
    await expect(page.getByTestId('vip-reward-table')).toContainText('Bronze II');
    expect(Number(await balance(request, p))).toBeCloseTo(Number(walletMid) + 0.5, 2);

    // the claimed reward cannot be claimed again (the API refuses a second claim)
    const ids = (
      (await (await request.get(`${API}/vip/rewards`, { headers: auth(p) })).json()) as {
        history: { items: { id: string }[] };
      }
    ).history.items;
    const dup = await request.post(`${API}/vip/rewards/${ids[0]!.id}/claim`, {
      headers: auth(p),
      data: { idempotencyKey: key() },
    });
    expect(dup.status()).toBe(409);
    expect(((await dup.json()) as { error: { details: { reason: string } } }).error.details.reason).toBe(
      'ALREADY_CLAIMED',
    );

    // one reward left: claiming it empties the list (a single reward has no "Claim all" button)
    await expect(page.getByTestId('vip-claim-all')).toHaveCount(0);
    await page.getByTestId('vip-claim').click();
    await expect(page.getByText('Nothing to claim right now')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('vip-reward-row')).toHaveCount(2);
    expect(Number(await balance(request, p))).toBeCloseTo(Number(walletMid) + 1.25, 2);

    // the USDT wallet is untouched by any of it
    const walletAfter: unknown = await (
      await request.get(`${API}/wallet/balances`, { headers: auth(p) })
    ).json();
    expect(walletAfter).toEqual(walletBefore);

    // USR-V4: the tier table with the player's own tier marked, identical to the public one
    await page.getByRole('link', { name: 'Benefits' }).first().click();
    await expect(page.getByRole('heading', { name: 'Tiers & benefits', level: 1 })).toBeVisible();
    await expect(page.locator('[data-testid="tier-card-bronze"][data-current="true"]')).toBeVisible();
    await expect(page.getByTestId('cmp-weekly').first()).toContainText('2.00 per 1,000 pts');
    await expect(page.getByTestId('same-odds').first()).toContainText('Identical for every player');
    await expect(page.getByTestId('vip-never-changes')).toContainText('never');

    // no screen mentions USDT or promises a withdrawal
    for (const path of ['/account/vip', '/account/vip/points', '/account/vip/rewards', '/account/vip/benefits']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      // USDT is only named to say that Global Pool (a USDT product) earns no VIP points
      const text = (await page.locator('main').innerText())
        .replace(/\s+/g, ' ')
        .replace(/Global Pool entries[^.]*?in this build/g, '');
      expect(text, path).toContain('DEMO');
      expect(text, path).not.toMatch(/USDT/);
      expect(text, path).not.toMatch(/you can withdraw|withdraw your/i);
    }
  });

  test('claim all pays every ready reward once with one confirmation', async ({ page, request }) => {
    const p = await createPlayer(request);
    await dice(request, p, '500.00');
    await dice(request, p, '500.00');
    await signIn(page, p);
    await page.goto('/account/vip/rewards');
    await expect(page.getByTestId('vip-claim-all')).toContainText('Claim all · 1.25 DEMO credits', {
      timeout: 60_000,
    });
    const before = Number(await balance(request, p));
    await page.getByTestId('vip-claim-all').click();
    await expect(page.getByText('Nothing to claim right now')).toBeVisible({ timeout: 30_000 });
    expect(Number(await balance(request, p))).toBeCloseTo(before + 1.25, 2);
    await expect(page.getByTestId('vip-reward-row')).toHaveCount(2);
  });

  test('a break pauses points and every claim: the pages explain it, the buttons are disabled and the API answers 403', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    await dice(request, p, '600.00');
    // rewards exist before the break; then the player starts a break
    const before = (await (await request.get(`${API}/vip/rewards`, { headers: auth(p) })).json()) as {
      claimable: { id: string }[];
    };
    expect(before.claimable).toHaveLength(1);
    const br = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: auth(p),
      data: { duration: '24h', confirm: true },
    });
    expect(br.ok()).toBeTruthy();
    await signIn(page, p);

    await page.goto('/account/vip/rewards');
    await expect(page.getByTestId('vip-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('vip-claim')).toBeDisabled();
    await expect(page.getByTestId('vip-claims-paused')).toContainText('Your rewards are kept');
    // the break notice no longer promises the tier is kept: points are a rolling 365-day total (verify2 truth#4)
    const notice = page.getByTestId('vip-blocked');
    await expect(notice).toContainText('Unclaimed rewards are kept');
    await expect(notice).toContainText('older points still roll off');
    await expect(notice).toContainText('your tier can drop');
    await expect(notice).not.toContainText('tier, level and unclaimed rewards are kept');
    const claim = await request.post(`${API}/vip/rewards/${before.claimable[0]!.id}/claim`, {
      headers: auth(p),
      data: { idempotencyKey: key() },
    });
    expect(claim.status()).toBe(403);
    expect(((await claim.json()) as { error: { code: string } }).error.code).toBe('SELF_EXCLUDED');

    await page.goto('/account/vip');
    await expect(page.getByTestId('vip-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('vip-level-label')).toHaveText('Bronze II');
    await page.goto('/account/vip/points');
    await expect(page.getByTestId('vip-blocked')).toBeVisible();
  });

  test('guests see the public programme: the same table for everyone, an example tier, and a sign-in gate on the member pages', async ({
    browser,
    request,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    await ctx.addCookies([
      { name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE },
    ]);
    await ctx.addInitScript(() => {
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
    const guest = await ctx.newPage();
    await guest.goto('/vip');
    await expect(
      guest.getByRole('heading', { name: 'Every settled bet moves you closer to your next reward', level: 1 }),
    ).toBeVisible();
    await expect(guest.getByTestId('vip-cta-guest')).toBeVisible();
    await expect(guest.getByTestId('vip-hero-preview')).toContainText('Example tier');
    for (const tier of ['bronze', 'silver', 'gold', 'platinum', 'diamond']) {
      await expect(guest.getByTestId(`tier-card-${tier}`).first()).toBeVisible();
    }
    await expect(guest.locator('[data-testid^="level-row-"]')).toHaveCount(29);
    await expect(guest.getByTestId('weekly-example-amount')).toContainText('5.30');
    await expect(guest.getByTestId('worked-example-total')).toHaveText('+500 pts');
    await expect(guest.getByTestId('vip-terms')).toContainText('VIP programme terms');
    await expect(guest.getByTestId('vip-terms')).toContainText('never expire');
    const text = (await guest.locator('main').innerText()).replace(/\s+/g, ' ');
    expect(text).not.toMatch(/VPN|proxy|bypass/i);

    // the page shows exactly what the API publishes
    const programme = (await (await request.get(`${API}/vip/programme`)).json()) as {
      tiers: { tier: string; minPoints: number }[];
      levels: unknown[];
    };
    expect(programme.levels).toHaveLength(29);
    expect(programme.tiers.map((t) => t.minPoints)).toEqual([0, 2500, 8000, 20000, 50000]);

    for (const path of ['/account/vip', '/account/vip/points', '/account/vip/rewards', '/account/vip/benefits']) {
      await guest.goto(path);
      await expect(guest.getByTestId('vip-signin-gate')).toBeVisible();
    }
    await ctx.close();
  });

  test('the seeded persona\'s history says "nothing credited" only for rows that were not credited — a reward the tester really claimed is credited (verify2 runner#5)', async ({
    page,
    request,
  }) => {
    const nova = await (await request.post(`${API}/auth/dev/token`, { data: { did: 'did:privy:demo-nova-k' } })).json() as { token: string };
    const nv: Player = { did: 'did:privy:demo-nova-k', token: nova.token };
    // really claim whatever the seed left claimable (a no-op on a re-run: nothing is claimable any more)
    const open = (await (await request.get(`${API}/vip/rewards`, { headers: auth(nv) })).json()) as {
      claimable: { id: string }[];
    };
    for (const r of open.claimable) {
      const res = await request.post(`${API}/vip/rewards/${r.id}/claim`, { headers: auth(nv), data: { idempotencyKey: key() } });
      expect([201, 200, 409]).toContain(res.status());
    }
    const hist = (await (await request.get(`${API}/vip/rewards?limit=60`, { headers: auth(nv) })).json()) as {
      history: { items: { id: string; credited: boolean; source: string; state: string }[] };
    };
    const items = hist.history.items.filter((i) => i.state === 'claimed');
    expect(items.length).toBeGreaterThan(0);
    await signIn(page, nv);
    await page.goto('/account/vip/rewards');
    await expect(page.getByTestId('vip-reward-table')).toBeVisible({ timeout: 60_000 });
    // every shown row: the label and the "Paid to" cell follow `credited`
    const rows = page.getByTestId('vip-reward-row');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const credited = (await row.locator('[data-credited]').getAttribute('data-credited')) === 'true';
      const text = await row.innerText();
      if (credited) {
        expect(text).not.toContain('nothing credited');
        expect(text).toContain('Play balance');
      } else if (/Claimed/.test(text)) {
        expect(text).toContain('nothing credited');
      }
    }
    // a seeded-source reward that was claimed for real is among the credited rows (the seed leaves two claimable)
    const seededCredited = hist.history.items.filter((i) => i.source === 'demo_seed' && i.credited);
    if (seededCredited.length > 0) {
      await expect(page.locator('[data-credited="true"]').first()).toBeVisible();
    }
  });

  test('the public hero\'s chip sits clear of the info row at 1440, 768 and 390 (verify2 runner#12) and nothing scrolls sideways', async ({
    browser,
  }) => {
    for (const width of [1440, 768, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
      await ctx.addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
      await ctx.addInitScript(() => {
        window.localStorage.setItem(
          'gp.cookieConsent',
          JSON.stringify({ v: 1, at: '2026-12-01T00:00:00Z', functional: false, analytics: false, marketing: false }),
        );
      });
      const guest = await ctx.newPage();
      await guest.goto('/vip');
      const info = guest.getByTestId('vip-hero-info');
      await expect(info).toBeVisible();
      const chip = guest.getByTestId('vip-hero-chip');
      if (await chip.isVisible()) {
        const a = (await chip.boundingBox())!;
        const b = (await info.boundingBox())!;
        const overlap = !(a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5);
        expect(overlap, `chip ${JSON.stringify(a)} overlaps info ${JSON.stringify(b)} at ${width}`).toBe(false);
      }
      await noOverflow(guest);
      await ctx.close();
    }
  });

  test('the tier carousel is a focusable labelled region and its arrows jump (no glide) for a visitor who asked for reduced motion (verify2 truth#21)', async ({
    browser,
    request,
  }) => {
    const p = await createPlayer(request);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await signIn(page, p);
    await page.goto('/account/vip/benefits');
    const region = page.getByRole('region', { name: 'Tier cards, scroll sideways' });
    await expect(region).toBeVisible({ timeout: 60_000 });
    await expect(region).toHaveAttribute('tabindex', '0');
    await region.focus();
    await expect(region).toBeFocused();
    const moved = await page.evaluate(() => {
      const el = document.querySelector('[aria-label="Tier cards, scroll sideways"]') as HTMLElement;
      const before = el.scrollLeft;
      (document.querySelector('button[aria-label="Next tiers"]') as HTMLButtonElement).click();
      // a smooth scroll has not moved yet in the same task; an instant one has
      return el.scrollLeft - before;
    });
    expect(moved).toBeGreaterThan(0);
    await ctx.close();
  });

  test('a failing API shows an error with Try again (never an endless skeleton) and recovers', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request);
    await signIn(page, p);
    let fail = true;
    await page.route(`${API}/vip/rewards*`, (r) =>
      fail
        ? r.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 } }),
          })
        : r.continue(),
    );
    await page.goto('/account/vip/rewards');
    await expect(page.getByRole('button', { name: /Try again/i }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: /Try again/i }).first().click();
    await expect(page.getByText('Nothing to claim right now')).toBeVisible({ timeout: 30_000 });
  });

  test('every VIP page fits a 390 px phone (no horizontal overflow) and the sub-nav stays usable', async ({
    browser,
    request,
  }) => {
    const p = await createPlayer(request);
    await dice(request, p, '600.00');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await signIn(page, p);
    for (const path of ['/vip', '/account/vip', '/account/vip/points', '/account/vip/rewards', '/account/vip/benefits']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await noOverflow(page);
    }
    await page.goto('/account/vip');
    await page.getByRole('link', { name: 'Rewards' }).first().click();
    await expect(page).toHaveURL(/\/account\/vip\/rewards$/);
    // every control a thumb has to hit is at least 44 px tall
    for (const name of ['Level', 'Points', 'Rewards', 'Benefits']) {
      const box = await page.getByRole('navigation', { name: 'VIP sections' }).getByRole('link', { name: new RegExp(`^${name}`) }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    await ctx.close();
  });
});

test.describe('a member who has not finished onboarding (verify3 runner#0 / truth#0)', () => {
  test('/vip says "finish setting up" instead of "Loading your level…" and keeps the published tiers; no skeleton is left at 1440 / 768 / 390', async ({
    browser,
    request,
  }) => {
    const did = `did:privy:e2e-vip-new-${uniq()}`;
    const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
    const { token } = (await tok.json()) as { token: string };
    await request.post(`${API}/auth/session`, { headers: { authorization: `Bearer ${token}` } }); // signed in, onboarding NOT done
    for (const width of [1440, 768, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1024 }, reducedMotion: 'reduce' });
      await ctx.addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
      const page = await ctx.newPage();
      await signIn(page, { did, token });
      await page.goto('/vip');
      await expect(page.getByTestId('vip-onboarding')).toContainText('Finish setting up your account to see your own level');
      await expect(page.getByTestId('vip-hero-info')).not.toContainText('Loading your level');
      await expect(page.getByTestId('vip-cta-onboarding')).toHaveAttribute('href', '/onboarding');
      await expect(page.getByTestId('tier-card-gold').first()).toBeVisible();
      await page.waitForTimeout(800);
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      await noOverflow(page);
      await ctx.close();
    }
  });
});
