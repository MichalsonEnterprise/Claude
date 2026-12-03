/**
 * fx20 — wave-4 fix round (public web) in a real browser, against a running web (API data source) + API. Nothing here writes to the
 * database except two fresh DEV MOCK players (High Card test) and, for web#4, the pool round that `ensureOpenRound()` makes enterable
 * (needs E2E_DATABASE_URL, the caller's own DEMO database; fx26 runner#10: that test used to SKIP itself when no round was open).
 * Finding ids refer to docs/reports-p1-interfaces-verify-all.json.
 *
 *   E2E_BASE_URL=http://localhost:3302 E2E_API_URL=http://localhost:4402 \
 *     pnpm --filter @gp/web exec playwright test e2e/fx20-public-wave4.spec.ts --output /tmp/gp-fx20/pw-out
 *
 * Screenshots (home 1440 / 768 / 390, banner, /games) go to apps/web/test-results/visual/fx20/ (git-ignored).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { ensureOpenRound, releaseEnsuredRounds } from './helpers/open-round';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx20');
mkdirSync(SHOTS, { recursive: true });
const uniq = () => Math.random().toString(36).slice(2, 10);

const CONSENT = JSON.stringify({ v: 1, at: '2026-12-01T00:00:00Z', functional: false, analytics: false, marketing: false });

async function guest(page: Page, opts: { consent?: boolean } = {}) {
  const base = test.info().project.use.baseURL ?? 'http://localhost:3000';
  await page.context().addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: base }]);
  if (opts.consent !== false) await page.addInitScript((c) => window.localStorage.setItem('gp.cookieConsent', c), CONSENT);
}

const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'page scrolls sideways').toBeLessThanOrEqual(0);

// ── web#7 + runner#5: promo tiles ──────────────────────────────────────────────────────────────────────────────────
test.describe('web#7 — promo tiles: art never covers copy, the DEMO badge or "Terms apply"', () => {
  for (const [w, h] of [
    [1440, 900],
    [1280, 800],
    [768, 1024],
    [390, 844],
  ] as const) {
    test(`at ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await guest(page);
      await page.goto('/');
      const cards = page.getByTestId('promo-card');
      await expect(cards.first()).toBeVisible();
      expect(await cards.count()).toBe(3);
      const hits = await page.evaluate(() => {
        const rect = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        };
        const out: string[] = [];
        document.querySelectorAll('[data-testid=promo-card]').forEach((card, i) => {
          const art = [...card.querySelectorAll('[data-testid=promo-art] svg')].filter((s) => getComputedStyle(s).display !== 'none').map(rect);
          // every text-bearing element outside the art column: headings, paragraphs, spans, links, the DEMO badge
          const text = [...card.querySelectorAll('h3, p, a, span, [data-slot=demo-badge]')].filter(
            (e) => !e.closest('[data-testid=promo-art]') && (e.textContent ?? '').trim() && e.children.length === 0,
          );
          for (const t of text) {
            const r = rect(t);
            if (r.w === 0 || r.h === 0) continue;
            for (const a of art) {
              const ox = Math.min(r.x + r.w, a.x + a.w) - Math.max(r.x, a.x);
              const oy = Math.min(r.y + r.h, a.y + a.h) - Math.max(r.y, a.y);
              if (ox > 1 && oy > 1) out.push(`card ${i}: "${(t.textContent ?? '').trim().slice(0, 30)}" is covered by art (${Math.round(ox)}×${Math.round(oy)} px)`);
            }
          }
        });
        return out;
      });
      expect(hits).toEqual([]);
      // "Terms apply" (a required disclosure) is a visible, clickable link inside its card
      const terms = page.getByRole('link', { name: 'Terms apply' }).first();
      await terms.scrollIntoViewIfNeeded();
      await expect(terms).toBeVisible();
      const tb = (await terms.boundingBox())!;
      const top = await page.evaluate(([x, y]) => (document.elementFromPoint(x!, y!) as HTMLElement | null)?.closest('a')?.textContent ?? null, [tb.x + tb.width / 2, tb.y + tb.height / 2]);
      expect(top, 'the element at the centre of "Terms apply" is the link').toContain('Terms apply');
      await noHorizontalScroll(page);
      await page.getByTestId('promo-card').first().locator('xpath=..').screenshot({ path: path.join(SHOTS, `home-promo-${w}.png`) });
    });
  }
});

// ── runner#1 + ds#7: the cookie banner ─────────────────────────────────────────────────────────────────────────────
test.describe('runner#1 ds#7 — first-visit cookie banner', () => {
  test('390: compact (≤ 25 % of the viewport), first in the focus order, reserves its space, never pre-checks', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await guest(page, { consent: false });
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    const box = (await banner.boundingBox())!;
    expect(box.height, 'banner height').toBeLessThan(844 * 0.25);
    // one row of three equal buttons
    const buttons = banner.getByRole('button');
    await expect(buttons).toHaveText(['Accept all', 'Reject non-essential', 'Preferences']);
    const bb = await buttons.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    expect(new Set(bb.map((b) => Math.round(b.y))).size, 'buttons share one row').toBe(1);
    expect(Math.max(...bb.map((b) => b.width)) - Math.min(...bb.map((b) => b.width)), 'equal width').toBeLessThan(2);
    for (const b of bb) expect(b.height, 'each button is a 44 px target').toBeGreaterThanOrEqual(44);
    // landmark, rendered first in <body>: the first Tab stop is inside it
    await expect(page.getByRole('region', { name: 'Cookie consent' })).toBeVisible();
    expect(await page.evaluate(() => document.body.firstElementChild?.querySelector('[data-testid=cookie-banner]') !== null)).toBe(true);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=cookie-banner]'))).toBe(true);
    // nothing pre-checked / stored before a choice
    expect(await page.evaluate(() => window.localStorage.getItem('gp.cookieConsent'))).toBeNull();
    // it reserves its height: --gp-cookie-h is the banner height + 16, the tab bar offset grows by it
    const space = await page.evaluate(() => ({
      cookieH: Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gp-cookie-h'), 10),
      attr: document.documentElement.getAttribute('data-gp-cookie'),
    }));
    expect(space.attr).toBe('open');
    expect(space.cookieH).toBeGreaterThanOrEqual(box.height);
    await page.screenshot({ path: path.join(SHOTS, 'banner-390-top.png') });
    // the footer's 18+ / licence line is never under the banner once the page is scrolled to the end
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    const covered = await page.evaluate(() => {
      const b = document.querySelector('[data-testid=cookie-banner]')!.getBoundingClientRect();
      const age = [...document.querySelectorAll('footer *')].find((e) => e.children.length === 0 && (e.textContent ?? '').trim() === '18+');
      if (!age) return 'no 18+ element';
      const r = age.getBoundingClientRect();
      return r.bottom <= b.top + 1 ? null : `18+ at y=${Math.round(r.top)}–${Math.round(r.bottom)} is under the banner (top ${Math.round(b.top)})`;
    });
    expect(covered).toBeNull();
    await page.screenshot({ path: path.join(SHOTS, 'banner-390-bottom.png') });
    // a choice stores exactly that choice and gives the space back
    await banner.getByRole('button', { name: 'Reject non-essential' }).click();
    await expect(banner).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-gp-cookie'))).toBeNull();
    const stored = JSON.parse((await page.evaluate(() => window.localStorage.getItem('gp.cookieConsent'))) ?? '{}') as Record<string, unknown>;
    expect(stored).toMatchObject({ functional: false, analytics: false, marketing: false });
  });

  for (const w of [768, 1023, 1280, 1440]) {
    test(`${w}: the footer's 18+ line stays above the banner`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await guest(page, { consent: false });
      await page.goto('/');
      await expect(page.getByTestId('cookie-banner')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(400);
      const covered = await page.evaluate(() => {
        const b = document.querySelector('[data-testid=cookie-banner]')!.getBoundingClientRect();
        const age = [...document.querySelectorAll('footer *')].find((e) => e.children.length === 0 && (e.textContent ?? '').trim() === '18+');
        if (!age) return 'no 18+ element';
        const r = age.getBoundingClientRect();
        return r.bottom <= b.top + 1 ? null : `18+ bottom ${Math.round(r.bottom)} > banner top ${Math.round(b.top)}`;
      });
      expect(covered).toBeNull();
      await noHorizontalScroll(page);
    });
  }

  test('768 keeps the wave-4 layout: three buttons in a row inside a card', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await guest(page, { consent: false });
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    const bb = await banner.getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    expect(bb).toHaveLength(3);
    expect(new Set(bb.map((b) => Math.round(b.y))).size).toBe(1);
    await page.screenshot({ path: path.join(SHOTS, 'banner-768.png') });
  });
});

// ── web#8: 44 px hit areas ─────────────────────────────────────────────────────────────────────────────────────────
test.describe('web#8 — touch targets below 1024 px', () => {
  for (const [w, h] of [
    [390, 844],
    [768, 1024],
  ] as const) {
    test(`at ${w}px every size-s / size-m button and icon button on the lobby is ≥ 44 px, nothing overflows`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await guest(page);
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Sign up', exact: true }).first()).toBeVisible();
      await page.waitForTimeout(600);
      const small = await page.evaluate(() => {
        const out: string[] = [];
        const els = [...document.querySelectorAll<HTMLElement>('[data-slot=button], button, a[class*="h-8"], a[class*="h-10"]')];
        for (const e of els) {
          const cs = getComputedStyle(e);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const r = e.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          // only the Button / IconButton family (it carries the focus-visible outline utility), not tabs / chips / inline text links
          if (!/focus-visible:outline-2/.test(e.className) || !/(^|\s)(h-8|h-10|size-8|size-10)(\s|$)/.test(e.className)) continue;
          if (r.height < 43.5) out.push(`${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 30)} → ${Math.round(r.width)}×${Math.round(r.height)}`);
        }
        return out;
      });
      expect(small).toEqual([]);
      const signUp = (await page.getByRole('button', { name: 'Sign up', exact: true }).first().boundingBox())!;
      expect(signUp.height).toBeGreaterThanOrEqual(44);
      await noHorizontalScroll(page);
      await page.screenshot({ path: path.join(SHOTS, `home-top-${w}.png`) });
    });
  }

  test('1440: desktop density is unchanged (Sign up stays 40 px, the carousel arrows 32 px)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await guest(page);
    await page.goto('/');
    const signUp = (await page.getByRole('button', { name: 'Sign up', exact: true }).first().boundingBox())!;
    expect(Math.round(signUp.height)).toBe(40);
    const prev = page.getByRole('button', { name: /^Previous — / }).first();
    await prev.scrollIntoViewIfNeeded();
    expect(Math.round((await prev.boundingBox())!.height)).toBe(32);
  });
});

// ── web#10 / web#13 ────────────────────────────────────────────────────────────────────────────────────────────────
test.describe('web#10 web#13 — /status banner and guest headings', () => {
  test('/status carries no global DEMO bar (its rows are measured) but keeps its own DEMO chip', async ({ page }) => {
    await guest(page);
    await page.goto('/status');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('[data-slot=demo-bar]')).toHaveCount(0);
    await expect(page.getByText(/^demo data$/i).first()).toBeVisible();
    // other pages keep the bar
    await page.goto('/faq');
    await expect(page.locator('[data-slot=demo-bar]')).toHaveCount(1);
  });

  for (const route of ['/account', '/account/referrals', '/account/referrals/earnings', '/dashboard', '/notifications', '/wallet', '/wallet/withdraw']) {
    test(`a guest on ${route} has exactly one <h1>`, async ({ page }) => {
      await guest(page);
      await page.goto(route);
      await expect(page.getByText(/Sign in to (see|view)/i).first()).toBeVisible();
      const h1 = page.locator('h1');
      await expect(h1).toHaveCount(1);
      await expect(h1).toHaveText(/^Sign in to view /);
    });
  }

  test('/account/vip keeps its own heading (no second <h1>)', async ({ page }) => {
    await guest(page);
    await page.goto('/account/vip');
    await expect(page.locator('h1')).toHaveCount(1);
  });
});

// ── web#2 / games#6 / web#3: lobby truthfulness against the real API ───────────────────────────────────────────────
test.describe('web#2 web#3 web#0 — the lobby claims only what the platform has', () => {
  test('home: coming-soon tiles have no counts or LIVE/HOT/NEW tags; category chips count playable titles; the Security section is honest', async ({ page, request }) => {
    await guest(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
    // tiles: the six non-playable tiles of the two rails say Coming soon and show no count
    for (const name of ['Live Pool Roulette', 'Mega Ring Show', 'Baccarat Lounge', 'Speed Twenty-One', 'Sic Bo Triad']) {
      const tile = page.getByRole('link', { name: new RegExp(`^${name} — .*Coming soon$`) }).first();
      await expect(tile, name).toBeVisible();
      await expect(tile).not.toHaveAttribute('aria-label', /players/);
      await expect(tile).toHaveAttribute('href', /\/details$/);
    }
    await expect(page.locator('#games li a span', { hasText: /^hot$/i })).toHaveCount(0);
    await expect(page.locator('#games li a span', { hasText: /^new$/i })).toHaveCount(0);
    const orbit = page.getByRole('link', { name: /^Orbit Rush — / }).first();
    const state = (await (await request.get(`${API}/games/orbit-rush/state`)).json()) as { round: unknown; bets: unknown[] };
    // Orbit Rush shows its REAL live count (the number of bets in the current round) or none — never the 1,062 fixture
    await expect(orbit).not.toContainText('1,062');
    if (state.round) await expect(orbit).toHaveAttribute('aria-label', /\d+ players now/);
    await expect(page.locator('#games')).toContainText('9 playable');
    // Security section
    const sec = page.locator('#security');
    await sec.scrollIntoViewIfNeeded();
    await expect(sec).toContainText('Unaudited contracts — testnet only');
    await expect(sec).toContainText('No audit yet');
    await expect(sec).not.toContainText(/segregated|every hour|v1\.3\.0|\bAudited contracts/i);
    await expect(sec.getByRole('link', { name: 'View contract status' })).toHaveAttribute('href', '/security#contract');
    await sec.screenshot({ path: path.join(SHOTS, 'home-security-1440.png') });
    // the anchor exists on /security
    await page.goto('/security#contract');
    await expect(page.locator('#contract')).toBeVisible();
  });

  test('home: planned networks state no fees; the draw card is the real latest round (or an example, labelled)', async ({ page, request }) => {
    await guest(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const nets = page.locator('#networks');
    await nets.scrollIntoViewIfNeeded();
    await expect(nets.locator('[data-enabled=false]')).toHaveCount(4);
    await expect(nets.locator('[data-enabled=false]').first()).toContainText('Planned. Not available — no fees or times are stated.');
    await expect(nets.locator('[data-enabled=false]').first()).not.toContainText('Withdrawal network fee');
    const list = (await (await request.get(`${API}/pool/rounds?status=settled&pageSize=1`)).json()) as { items: { number: number }[] };
    const card = page.getByTestId('draw-randomness-card');
    await card.scrollIntoViewIfNeeded();
    if (list.items[0]) {
      const v = (await (await request.get(`${API}/pool/rounds/${list.items[0].number}/verify`)).json()) as { randomness: { provider: string; requestId: string } | null };
      if (v.randomness) {
        await expect(card).toContainText(v.randomness.requestId);
        if (v.randomness.provider === 'mock') await expect(card).toContainText('DEV mock randomness (not Chainlink)');
        await expect(card).toContainText(`Round #${list.items[0].number.toLocaleString('en-US')}`);
      }
    }
    await expect(card).not.toContainText(/Arbitrum One|verified on-chain|0x4b7e/);
    await card.screenshot({ path: path.join(SHOTS, 'home-draw-card.png') });
  });

  test('/games: only playable titles are playable; one "Soon" label per non-playable tile; the sort says it is a DEMO sample', async ({ page }) => {
    await guest(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/games');
    await expect(page.getByRole('heading', { name: 'Games lobby' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Sort games' })).toContainText('Popular (DEMO)');
    const tile = page.getByRole('link', { name: /^Baccarat Lounge — .*Coming soon$/ }).first();
    await expect(tile).not.toHaveAttribute('aria-label', /players/);
    await expect(page.getByText(/ playable now \(incl\. Global Pool\) · \d+ coming soon/)).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'games-1440.png') });
  });

  test('a catalogue-only title still has a details page (Baccarat Lounge, Global Pool)', async ({ page }) => {
    await guest(page);
    for (const slug of ['baccarat-lounge', 'global-pool']) {
      await page.goto(`/games/${slug}/details`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Couldn’t load this game')).toHaveCount(0);
    }
  });

  test('a playable title shows its figure as a "DEMO sample", never "playing now"; Orbit Rush shows the live feed', async ({ page }) => {
    await guest(page);
    await page.goto('/games/vault-sweeper/details');
    const pill = page.getByTestId('game-presence');
    await expect(pill).toContainText('DEMO sample');
    await expect(pill).not.toContainText(/playing now/i);
    await page.goto('/games/orbit-rush/details');
    await expect(page.getByTestId('game-presence')).toContainText(/bets in this round · live/);
  });
});

// ── web#4: the server clock ────────────────────────────────────────────────────────────────────────────────────────
test.describe('web#4 — the hero countdown ignores a wrong device clock', () => {
  // a proving test must not skip itself when the database has no open round (fx26, runner#10 / webSkeptic#18): make one enterable
  test.beforeAll(async () => {
    await ensureOpenRound();
  });
  test.afterAll(() => releaseEnsuredRounds());
  for (const skewMin of [10, 8 * 60]) {
    test(`a device clock ${skewMin} min fast still counts down to the API's close time`, async ({ page, request }) => {
      await guest(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      // the visitor's clock: Date.now() / new Date() run `skewMin` minutes ahead
      await page.addInitScript((skew) => {
        const R = Date;
        const offset = skew * 60_000;
        class SkewedDate extends R {
          constructor(...args: unknown[]) {
            if (args.length === 0) super(R.now() + offset);
            else super(...(args as [number]));
          }
          static override now() {
            return R.now() + offset;
          }
        }
        window.Date = SkewedDate as unknown as DateConstructor;
      }, skewMin);
      const [current, health] = await Promise.all([
        request.get(`${API}/pool/rounds/current`).then((r) => r.json() as Promise<{ status: string; closesAt: string }>),
        request.get(`${API}/health`).then((r) => r.json() as Promise<{ time: string }>),
      ]);
      expect(current.status, 'ensureOpenRound() left no open round for the hero countdown to count down to').toBe('open');
      await page.goto('/');
      const timer = page.getByRole('timer').first();
      await expect(timer).toBeVisible();
      await page.waitForTimeout(1500); // the clock probe + the first tick
      const label = (await timer.getAttribute('aria-label')) ?? '';
      const m = /Closes in (\d+) hours (\d+) minutes/.exec(label);
      expect(m, `timer label: ${label}`).not.toBeNull();
      const shownMin = Number(m![1]) * 60 + Number(m![2]);
      const expectedMin = Math.floor((Date.parse(current.closesAt) - Date.parse(health.time)) / 60_000);
      // server-aligned: within a minute of the truth (the device clock error — 10 min / 8 h — must not show)
      expect(Math.abs(shownMin - expectedMin), `shown ${shownMin} min, API says ${expectedMin} min`).toBeLessThanOrEqual(2);
      if (skewMin === 480) await expect(page.getByText('Round open — refresh to enter')).toHaveCount(0);
    });
  }
});

// ── games#0 (web half) ─────────────────────────────────────────────────────────────────────────────────────────────
async function newPlayer(request: APIRequestContext) {
  const did = `did:privy:e2e-fx20-${uniq()}`;
  const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
  expect(tok.ok()).toBeTruthy();
  const { token } = (await tok.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  await request.post(`${API}/auth/session`, { headers });
  const onboard = await request.post(`${API}/auth/onboarding`, {
    headers,
    data: { handle: `e2e_${uniq()}`, country: 'PT', consents: { ageConfirmed: true, jurisdictionConfirmed: true, termsAccepted: true, privacyAccepted: true, marketingOptIn: false } },
  });
  expect(onboard.ok()).toBeTruthy();
  return { did, token, headers };
}

test.describe('games#0 — High Card: a refused move and the card limit', () => {
  test.setTimeout(180_000);

  test('a refused move says "not allowed right now" (never "already over"), and at the card limit Skip is closed but calls stay', async ({ page, request }) => {
    const p = await newPlayer(request);
    // start a real run (DEMO credits) so the page has an open run to restore
    const start = await request.post(`${API}/games/high-card/rounds`, { headers: p.headers, data: { stake: '1.00', currency: 'DEMO', idempotencyKey: `fx20-${uniq()}` } });
    expect(start.ok(), await start.text()).toBeTruthy();
    await guest(page);
    const base = test.info().project.use.baseURL ?? 'http://localhost:3000';
    await page.context().addCookies([{ name: 'privy-token', value: p.token, url: base }]);
    await page.addInitScript((did) => window.localStorage.setItem('gp.devMockSession', JSON.stringify({ did, email: null, wallet: null })), p.did);
    await page.route('**/auth/new-device-alerts', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

    // the server says the run has drawn 200 cards: skipping is closed (what fx19's engine ships)
    await page.route('**/games/high-card/rounds/current', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { active?: { round?: Record<string, unknown> } | null };
      if (body.active?.round) Object.assign(body.active.round, { cardsDrawn: 200, maxCards: 200, skipAllowed: false });
      await route.fulfill({ response: res, json: body });
    });
    // and a move that is refused while the run is open and the stake held
    await page.route('**/games/high-card/rounds/*/action', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'CONFLICT', message: 'Card limit reached — skipping is closed, make a call or cash out', statusCode: 409, requestId: 'req-e2e', details: { reason: 'ACTION_NOT_ALLOWED' } } }),
      }),
    );

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/games/high-card');
    const skip = page.locator('[data-testid=hilo-skip]:visible').first();
    await expect(skip).toBeVisible({ timeout: 60_000 });
    await expect(skip).toBeDisabled();
    await expect(skip).toContainText('Skipping closed — card limit');
    await expect(page.getByTestId('hilo-card-limit')).toContainText('Card limit reached — skipping is closed');
    await expect(page.getByTestId('hilo-card-limit')).toContainText('your stake is still held');
    await page.screenshot({ path: path.join(SHOTS, 'high-card-card-limit-1440.png') });

    // a call is still offered; the server refuses this one → the honest notice, not "already over"
    // (a King offers no "higher", an Ace no "lower": click whichever call is offered)
    const call = page.locator('[data-testid^=hilo-panel-]:visible:not([disabled])').first();
    await call.click();
    await expect(page.getByText('That move is not allowed right now')).toBeVisible();
    await expect(page.getByText(/already over|nothing was charged/i)).toHaveCount(0);
    await expect(page.getByText('your stake is still held').first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'high-card-refused-1440.png') });
  });
});
