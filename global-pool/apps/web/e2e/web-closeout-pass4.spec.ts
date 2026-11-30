/**
 * Web close-out pass 4 against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + API, fresh DEMO players:
 *  P4-R38b  signing out / another account taking over the tab never leaves the previous player's browser storage behind:
 *           A types a withdrawal address, signs out, B signs in on the same tab → the address field is empty and
 *           `gp.withdrawDraft` (and every other player-scoped key) is gone; the same when B signed in from a second tab
 *           and this tab is only reloaded. Needs no open round.
 *  P4-OVF   the lobby's "Draw threshold" marker label never leaves its bar (pool at / below the minimum ⇒ marker 100 %),
 *           and no page — the lobby, /onboarding, /2fa/setup, /2fa/challenge for a never-onboarded player — scrolls
 *           sideways at 390 and 1440.
 *  P4-Q15b  a member on a break never sees an enabled "Enter round" / "Add entries" / "Participate" CTA on a direct load of
 *           `/`, even while GET /auth/account-status is slow; a failed status check keeps the documented behaviour.
 *  P4-COPY-a /restricted/self-excluded for a player whose withdrawals are ALSO frozen never says "withdraw at any time".
 *
 *   E2E_BASE_URL=http://localhost:3312 E2E_API_URL=http://localhost:4312 E2E_DATABASE_URL=… \
 *     pnpm --filter @gp/web test:e2e -- e2e/web-closeout-pass4.spec.ts
 */
import type { Page } from '@playwright/test';

import { ensureOpenRound, releaseEnsuredRounds } from './helpers/open-round';
import {
  API,
  BASE,
  bearer,
  createPlayer,
  expect,
  mockDidForEmail,
  presetAgeGate,
  test,
  uniq,
} from './integration/_journey';

const noDeviceAlerts = (page: Page) =>
  page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );

/** DEV MOCK session for an API-created player, set ONCE (no init script that re-applies it on every load). */
async function signInOnce(page: Page, did: string, email: string | null = null) {
  await noDeviceAlerts(page);
  await page.goto('/legal/cookies');
  await page.evaluate(
    ([d, e]) => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did: d, email: e, wallet: null }),
      );
    },
    [did, email] as const,
  );
}

/** The GLOBAL POOL dialog's email → code sign-in (DEV MOCK: any 6 digits work). */
async function dialogSignIn(page: Page, email: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email address').fill(email);
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await dialog.getByLabel('Verification code').fill('135790');
  const cont = dialog.getByRole('button', { name: 'Continue', exact: true });
  await expect(cont).toBeEnabled({ timeout: 30_000 });
  await cont.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

async function logOut(page: Page) {
  await page.getByRole('button', { name: /Account menu for/ }).click();
  await page.getByRole('menuitem', { name: /Log out/ }).click();
  await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible({
    timeout: 30_000,
  });
}

const ADDRESS_A = '0x2222222222222222222222222222222222222222';

/** Player-scoped sessionStorage keys of the registry (src/lib/auth/player-storage.ts) that a real session can hold. */
const SEEDED = {
  'gp.roulette.lastBets': JSON.stringify([{ type: 'straight', numbers: [17], amount: '1.00' }]),
  'gp.stepUp.withdrawal': JSON.stringify({
    stepUpToken: 'x',
    expiresAt: new Date(Date.now() + 240_000).toISOString(),
  }),
  'gp.newDeviceDismissed': JSON.stringify(['session-of-a']),
};

async function typeWithdrawalAddress(page: Page, address: string) {
  await page.goto('/wallet/withdraw');
  await expect(page.getByRole('heading', { name: 'What do you want to withdraw?' })).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Choose the network' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Where should we send it?' })).toBeVisible();
  const fresh = page.getByRole('radio', { name: /Use a new address/ });
  if ((await fresh.count()) > 0 && !(await fresh.isChecked()))
    await page.getByText('Use a new address', { exact: true }).click();
  await page.getByLabel('Withdrawal address').fill(address);
}

const stored = (page: Page, key: string) =>
  page.evaluate((k) => window.sessionStorage.getItem(k), key);

test.describe('web close-out pass 4', () => {
  test.setTimeout(240_000);

  test('P4-R38b · A types a withdrawal address, signs out, B signs in on the same tab → nothing of A is left', async ({
    page,
    request,
  }) => {
    const a = await createPlayer(request, 'p4r38a', { deposit: '50.00' });
    const emailB = `p4r38b-${uniq()}@example.com`;
    await createPlayer(request, 'p4r38b', { email: emailB, deposit: '10.00' });
    expect(mockDidForEmail(emailB)).toMatch(/^did:privy:mock-/);

    await signInOnce(page, a.did);
    await typeWithdrawalAddress(page, ADDRESS_A);
    // A's draft is in the tab (this is what used to be handed to the next account) …
    await expect.poll(() => stored(page, 'gp.withdrawDraft')).toContain(ADDRESS_A);
    // … together with the other per-player keys, plus a device-level one that must survive.
    await page.evaluate(
      ([seed]) => {
        for (const [k, v] of Object.entries(seed as Record<string, string>))
          window.sessionStorage.setItem(k, v);
        window.localStorage.setItem('gp.sidebar', 'collapsed');
      },
      [SEEDED] as const,
    );

    await logOut(page);
    for (const key of ['gp.withdrawDraft', ...Object.keys(SEEDED)])
      expect(await stored(page, key), `${key} after sign-out`).toBeNull();
    // Device state is not player state: it stays.
    expect(await page.evaluate(() => window.localStorage.getItem('gp.sidebar'))).toBe('collapsed');

    // B signs in on the same tab (no reload) and lands on the same withdraw step.
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await dialogSignIn(page, emailB);
    await expect(page).toHaveURL(/\/wallet\/withdraw/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Where should we send it?' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByLabel('Withdrawal address')).toHaveValue('');
    await expect(page.getByText(ADDRESS_A.slice(0, 8))).toHaveCount(0);
    const draft = await stored(page, 'gp.withdrawDraft');
    expect(draft ?? '').not.toContain(ADDRESS_A);
    for (const key of Object.keys(SEEDED)) expect(await stored(page, key)).toBeNull();
  });

  test('P4-R38b · a tab that still holds A’s storage while B is the signed-in account (B signed in from a second tab) starts empty', async ({
    page,
    request,
  }) => {
    const a = await createPlayer(request, 'p4r38c', { deposit: '50.00' });
    const b = await createPlayer(request, 'p4r38d', { deposit: '10.00' });
    await signInOnce(page, a.did);
    await typeWithdrawalAddress(page, ADDRESS_A);
    await expect.poll(() => stored(page, 'gp.withdrawDraft')).toContain(ADDRESS_A);
    expect(await stored(page, 'gp.playerStorageOwner')).toBe(a.did);

    // Another tab signed A out and B in (the shared localStorage session now names B); this tab only reloads.
    await page.evaluate((did) => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did, email: null, wallet: null }),
      );
    }, b.did);
    await page.reload();
    // B lands on A's step of the flow (the URL is the tab's), with nothing of A's in the form
    await expect(page.getByRole('heading', { name: 'Where should we send it?' })).toBeVisible({
      timeout: 60_000,
    });
    await expect.poll(() => stored(page, 'gp.playerStorageOwner')).toBe(b.did);
    await expect(page.getByLabel('Withdrawal address')).toHaveValue('');
    await expect(page.getByText(ADDRESS_A.slice(0, 8))).toHaveCount(0);
    expect(await stored(page, 'gp.withdrawDraft')).toBeNull();
  });

  // ── P4-OVF ───────────────────────────────────────────────────────────────────────────────────

  /** Nothing in the page may stick out sideways. */
  const overflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  /**
   * The lobby's pool at the minimum (a freshly opened round: marker = 100 %), deterministic whatever the database holds:
   * the snapshot's own 30 s refetch is fast-forwarded with the page clock and answered with a low pool.
   */
  async function lowPoolOnLobby(page: Page, width: number) {
    await page.route('**/pool/rounds/current', async (route) => {
      const res = await route.fetch();
      const round = (await res.json()) as Record<string, unknown>;
      await route.fulfill({
        response: res,
        json: { ...round, poolBalance: '180.00', participants: 12, entries: 18 },
      });
    });
    await page.clock.install();
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('#pool-live')).toBeVisible({ timeout: 90_000 });
    await page.clock.runFor(31_000);
    await expect(page.locator('#pool-live').getByText('180.00 USDT').first()).toBeVisible({
      timeout: 30_000,
    });
  }

  for (const width of [390, 1440]) {
    test(`P4-OVF · lobby at ${width} px with the pool at the minimum: the "Min …" label stays inside its bar`, async ({
      page,
      context,
    }) => {
      await presetAgeGate(context);
      await lowPoolOnLobby(page, width);
      const labels = page.locator('#pool-live [data-marker-label]');
      await expect(labels).toHaveCount(2);
      // pool at the minimum ⇒ the pool marker sits at the far end: its label is anchored to the end edge
      await expect(labels.first()).toHaveAttribute('data-marker-label', 'end');
      for (let i = 0; i < 2; i += 1) {
        const label = labels.nth(i);
        const inside = await label.evaluate((el) => {
          const bar = el.parentElement!.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return r.left >= bar.left - 0.5 && r.right <= bar.right + 0.5;
        });
        expect(inside, `label ${i} is inside its bar`).toBe(true);
      }
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }

  for (const width of [390, 1440]) {
    test(`P4-OVF · a never-onboarded player: the lobby, /onboarding, /2fa/setup and /2fa/challenge do not scroll sideways at ${width} px`, async ({
      page,
      context,
    }) => {
      await presetAgeGate(context);
      // The crawler's "new-player": a fresh DID that has no API session yet (the app creates it on the first load).
      const stamp = uniq();
      const email = `p4ovf-${stamp}@example.com`;
      await signInOnce(page, `did:privy:qa-p4ovf-${stamp}`, email);
      await lowPoolOnLobby(page, width);
      for (const route of [
        '/',
        '/onboarding',
        '/2fa/setup',
        '/2fa/challenge?purpose=withdrawal',
        '/onboarding?next=%2Fwallet%2Fwithdraw',
      ]) {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        await page.clock.runFor(31_000); // the pool snapshot's own refetch → the low-pool answer
        await page.waitForTimeout(1500);
        expect(await overflow(page), `horizontal overflow on ${route} at ${width} px`).toBeLessThanOrEqual(0);
      }
    });
  }

  // ── P4-Q15b ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Instant (non-retrying) count of ENABLED member gambling CTAs on the page. The member's CTAs are links to /pool
   * ("Enter round" · "Add entries" · "Participate"); a guest's are buttons that open the sign-up dialog (and a "Participate"
   * link in the hero) — what everybody sees in the few ms before the stored session is read, so they are not counted until
   * the page has switched to the member view (a neutral `[data-gaming]` CTA exists). "Enter round" / "Add entries" links
   * exist only for members, so those are counted from the first sample.
   */
  const enabledCtas = (page: Page) =>
    page.evaluate(() => {
      const memberView = document.querySelector('[data-gaming]') !== null;
      const re = memberView ? /^(Enter round|Add entries|Participate)$/ : /^(Enter round|Add entries)$/;
      const nodes = [...document.querySelectorAll<HTMLElement>('main a[href="/pool"], main button')];
      return nodes.filter((el) => {
        const text = (el.textContent ?? '').trim();
        if (!re.test(text)) return false;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        if (el instanceof HTMLAnchorElement) return true;
        // a button counts only with the member-only label; a guest's "Enter round" is the sign-up button
        return text === 'Add entries' && !(el as HTMLButtonElement).disabled;
      }).length;
    });

  async function playerOnABreak(request: Parameters<typeof createPlayer>[0], key: string) {
    const p = await createPlayer(request, key, { deposit: '20.00' });
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: bearer(p.token),
      data: { duration: '24h', confirm: true },
    });
    expect(brk.status(), await brk.text()).toBeLessThan(300);
    return p;
  }

  async function delayAccountStatus(page: Page, ms: number) {
    await page.route('**/auth/account-status', async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      await route.continue();
    });
  }

  test.describe('lobby CTAs while the account status loads (needs an open round)', () => {
    test.beforeAll(async () => {
      await ensureOpenRound();
    });
    test.afterAll(() => {
      releaseEnsuredRounds();
    });

    test('P4-Q15b · a player on a break never sees an enabled Enter round / Add entries on a direct load of / (status delayed 3 s)', async ({
      page,
      request,
    }) => {
      const p = await playerOnABreak(request, 'p4q15');
      await noDeviceAlerts(page);
      await delayAccountStatus(page, 3000);
      await page.addInitScript((did) => {
        window.localStorage.setItem(
          'gp.devMockSession',
          JSON.stringify({ did, email: null, wallet: null }),
        );
      }, p.did);
      await page.context().addCookies([
        { name: 'privy-token', value: p.token, url: BASE },
      ]);
      await page.goto('/');

      // Sample instantly (an auto-retrying assertion would wait the flash out) until the guard has moved the player.
      const seen: string[] = [];
      let sawNeutral = false;
      const t0 = Date.now();
      while (!/\/restricted\//.test(page.url()) && Date.now() - t0 < 25_000) {
        const n = await enabledCtas(page).catch(() => 0);
        if (n > 0) seen.push(`${Date.now() - t0} ms: ${n} enabled gambling CTA(s) on ${page.url()}`);
        if ((await page.locator('[data-gaming="checking"]').count().catch(() => 0)) > 0) sawNeutral = true;
        await page.waitForTimeout(100);
      }
      expect(seen, 'enabled gambling CTAs shown to a player on a break').toEqual([]);
      await expect(page).toHaveURL(/\/restricted\/self-excluded/, { timeout: 30_000 });
      expect(sawNeutral, 'the neutral "Checking your account…" state was shown while waiting').toBe(true);
      expect(await enabledCtas(page)).toBe(0);
    });

    test('P4-Q15b · a normal member gets the CTAs once the status has answered; a failed status keeps them (the API refuses what is not allowed)', async ({
      page,
      request,
    }) => {
      const p = await createPlayer(request, 'p4q15b', { deposit: '20.00' });
      await noDeviceAlerts(page);
      let mode: 'slow' | 'fail' = 'slow';
      await page.route('**/auth/account-status', async (route) => {
        if (mode === 'slow') {
          await new Promise((r) => setTimeout(r, 2500));
          return route.continue();
        }
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"boom","statusCode":500}}',
        });
      });
      await page.addInitScript((did) => {
        window.localStorage.setItem(
          'gp.devMockSession',
          JSON.stringify({ did, email: null, wallet: null }),
        );
      }, p.did);
      await page.context().addCookies([{ name: 'privy-token', value: p.token, url: BASE }]);
      await page.goto('/');
      // while the status is in flight: neutral, nothing enabled …
      await expect(page.locator('[data-gaming="checking"]').first()).toBeVisible({ timeout: 60_000 });
      expect(await enabledCtas(page)).toBe(0);
      // … then the real CTAs
      await expect(page.getByRole('link', { name: 'Enter round' }).first()).toBeEnabled({
        timeout: 30_000,
      });
      await expect(page.locator('[data-gaming="checking"]')).toHaveCount(0);

      // status check failing for good: the page renders its normal CTAs (the API still refuses gaming)
      mode = 'fail';
      await page.goto('/?retry=1');
      await expect(page.getByRole('link', { name: 'Enter round' }).first()).toBeVisible({
        timeout: 60_000,
      });
    });
  });

  // ── P4-COPY-a ────────────────────────────────────────────────────────────────────────────────

  test('P4-COPY-a · self-excluded AND withdrawals frozen: no "withdraw at any time", the hold is listed as paused', async ({
    page,
    request,
  }) => {
    const p = await playerOnABreak(request, 'p4copy');
    // The API has no player-side way to freeze withdrawals (that is an audited admin action with MFA), so the page is
    // shown the account state such a freeze produces: the real account-status of this player + the freeze.
    await page.route('**/auth/account-status', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as {
        restrictions: unknown[];
        paused: Record<string, boolean>;
      };
      await route.fulfill({
        response: res,
        json: {
          ...body,
          restrictions: [
            ...body.restrictions,
            { type: 'withdrawals_frozen', since: new Date().toISOString(), reference: 'FRZ-P4COPY' },
          ],
          paused: { ...body.paused, withdrawals: true },
        },
      });
    });
    await noDeviceAlerts(page);
    await page.addInitScript((did) => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did, email: null, wallet: null }),
      );
    }, p.did);
    await page.context().addCookies([{ name: 'privy-token', value: p.token, url: BASE }]);
    await page.goto('/restricted/self-excluded');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
    const main = page.locator('main');
    await expect(main).toContainText('Withdrawals');
    await expect(main).toContainText('A compliance hold applies to withdrawals');
    await expect(main).not.toContainText('Withdraw your balance at any time');
    await expect(main).not.toContainText('and can be withdrawn');
  });
});
