/**
 * Web close-out pass 3 against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + API, fresh DEMO players:
 *  P3-Q15  a player on a break who leaves the sign-in dialog with Escape, an outside click or the topbar's Sign in —
 *          or who opens /sign-in while signed in — ends on /restricted/self-excluded, never on the lobby's CTAs
 *  P3-Q12  a member who still has to onboard fires no member calls (shell balance / unread / my-round, KYC, account
 *          pages) and gets no 403 ONBOARDING_REQUIRED; once onboarded the shell shows the live figures
 *  P3-Q06  DEMO snapshot rounds (no random word / entry list) are not offered "Verify this draw" and are labelled
 *
 *   E2E_BASE_URL=http://localhost:3312 E2E_API_URL=http://localhost:4312 \
 *     pnpm --filter @gp/web test:e2e -- e2e/web-closeout-pass3.spec.ts
 */
import type { Page } from '@playwright/test';

import {
  API,
  bearer,
  createPlayer,
  expect,
  json,
  signIn,
  test,
  uniq,
} from './integration/_journey';

const noDeviceAlerts = (page: Page) =>
  page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );

/** Email → code in the GLOBAL POOL dialog (DEV MOCK: any 6 digits work), stopping on the success view. */
async function dialogToSuccess(page: Page, email: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email address').fill(email);
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await dialog.getByLabel('Verification code').fill('135790');
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  return dialog;
}

async function playerOnABreak(request: Parameters<typeof createPlayer>[0], key: string) {
  const email = `${key}-${uniq()}@example.com`;
  const p = await createPlayer(request, key, { email, deposit: '20.00' });
  const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
    headers: bearer(p.token),
    data: { duration: '24h', confirm: true },
  });
  expect(brk.status(), await brk.text()).toBeLessThan(300);
  const st = await json<{ gate: string; paused: { gaming: boolean } }>(
    await request.get(`${API}/auth/account-status`, { headers: bearer(p.token) }),
  );
  expect(st).toMatchObject({ gate: 'self_excluded', paused: { gaming: true } });
  return { email, p };
}

async function expectRestrictedNotLobby(page: Page) {
  await expect(page).toHaveURL(/\/restricted\/self-excluded/, { timeout: 30_000 });
  await expect(page.locator('main')).toContainText(/break|self-exclu/i);
  // the lobby's gambling CTAs are nowhere on the page
  for (const name of [/Participate/, /Add entries/, /Enter round/])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  for (const name of [/Add entries/, /Enter round/])
    await expect(page.getByRole('link', { name })).toHaveCount(0);
}

test.describe('web close-out pass 3', () => {
  test.setTimeout(240_000);

  test('P3-Q15 · P1 · /sign-in → code → success → Escape lands on /restricted/self-excluded', async ({
    page,
    request,
  }) => {
    const { email } = await playerOnABreak(request, 'p3q15a');
    await noDeviceAlerts(page);
    await page.goto('/sign-in');
    const dialog = await dialogToSuccess(page, email);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expectRestrictedNotLobby(page);
  });

  test('P3-Q15 · P2 · /sign-in → code → success → click outside the dialog lands on /restricted/self-excluded', async ({
    page,
    request,
  }) => {
    const { email } = await playerOnABreak(request, 'p3q15b');
    await noDeviceAlerts(page);
    await page.goto('/sign-in');
    const dialog = await dialogToSuccess(page, email);
    await page.mouse.click(4, 4); // the dimmed scrim, outside the dialog
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expectRestrictedNotLobby(page);
  });

  test('P3-Q15 · P5 · the lobby’s topbar Sign in → code → success → Escape leaves the lobby too', async ({
    page,
    request,
  }) => {
    const { email } = await playerOnABreak(request, 'p3q15c');
    await noDeviceAlerts(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    const dialog = await dialogToSuccess(page, email);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expectRestrictedNotLobby(page);
  });

  test('P3-Q15 · P6 · a signed-in player on a break who opens /sign-in is not left on the lobby', async ({
    page,
    request,
  }) => {
    const { p } = await playerOnABreak(request, 'p3q15d');
    await signIn(page, p);
    await page.goto('/sign-in');
    await expectRestrictedNotLobby(page);
  });

  test('P3-Q15 · the guard is the lobby only: Global Pool still shows its own break state, withdraw stays open, other players keep the lobby', async ({
    page,
    request,
  }) => {
    const { p } = await playerOnABreak(request, 'p3q15e');
    await signIn(page, p);
    await page.goto('/pool');
    await expect(page).toHaveURL(/\/pool$/);
    await expect(page.getByText(/You’re on a break until/).first()).toBeVisible({
      timeout: 60_000,
    });
    await page.goto('/wallet/withdraw');
    await expect(page).toHaveURL(/\/wallet\/withdraw/);
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/wallet\/withdraw/);

    // control: a player without a restriction who leaves the dialog with Escape stays on the lobby
    const free = await createPlayer(request, 'p3q15f', { deposit: '20.00' });
    const ctx = await page.context().browser()!.newContext();
    const page2 = await ctx.newPage();
    await signIn(page2, free);
    await page2.goto('/');
    await page2.waitForTimeout(2500);
    await expect(page2).toHaveURL(/\/$/);
    await ctx.close();
  });

  test('P3-Q12 · a member who still has to onboard fires no member calls and gets no 403 ONBOARDING_REQUIRED', async ({
    page,
    request,
  }) => {
    const did = `did:privy:qa-p3q12-${uniq()}`;
    const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
    expect(tok.status()).toBe(200);
    const { token } = await json<{ token: string }>(tok);
    expect((await request.post(`${API}/auth/session`, { headers: bearer(token) })).ok()).toBe(true);

    const refused: string[] = [];
    const member: string[] = [];
    const MEMBER =
      /\/(wallet\/balances|notifications|kyc\/application|pool\/rounds\/[^/]+\/my-entries)/;
    page.on('request', (r) => {
      if (r.url().startsWith(API) && MEMBER.test(new URL(r.url()).pathname))
        member.push(new URL(r.url()).pathname);
    });
    page.on('response', async (r) => {
      if (!r.url().startsWith(API) || r.status() < 400) return;
      try {
        const body = (await r.json()) as { error?: { code?: string } };
        if (body.error?.code === 'ONBOARDING_REQUIRED') refused.push(new URL(r.url()).pathname);
      } catch {
        /* not JSON */
      }
    });
    await signIn(page, { did, token });

    // pages that redirect to /onboarding
    for (const path of ['/', '/dashboard', '/account', '/account/kyc', '/pool', '/wallet']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/onboarding\?next=/, { timeout: 30_000 });
      await page.waitForTimeout(1500);
    }
    // an exempt page keeps the shell on screen for a not-onboarded member: still no member calls
    await page.goto('/legal/terms');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2500);
    expect(refused, `403 ONBOARDING_REQUIRED: ${refused.join(', ')}`).toEqual([]);
    expect(member, `member calls before onboarding: ${member.join(', ')}`).toEqual([]);
    // the balance pill is "—", not an endless skeleton
    await expect(page.locator('[data-slot="skeleton"]:visible')).toHaveCount(0);

    // onboard through the API: the shell now shows the live balance (calls do fire)
    const onboard = await request.post(`${API}/auth/onboarding`, {
      headers: bearer(token),
      data: {
        handle: `qa_p3q12_${uniq()}`.slice(0, 20),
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
    expect(onboard.status(), await onboard.text()).toBe(200);
    await page.goto('/legal/terms');
    await expect(page.getByRole('link', { name: /Available balance \d/ }).first()).toBeVisible({
      timeout: 60_000,
    });
    expect(member.some((p) => p.includes('/wallet/balances'))).toBe(true);
    expect(member.some((p) => p.includes('/notifications'))).toBe(true);
  });

  test('P3-Q06 · DEMO snapshot rounds are labelled and not offered for verification', async ({
    page,
    request,
  }) => {
    const list = await json<{
      items: {
        number: number;
        status: string;
        entries: number;
        draw: { fulfilledAt: string | null } | null;
      }[];
    }>(await request.get(`${API}/pool/rounds?status=settled&pageSize=50`));
    const snapshots = list.items.filter((r) => !r.draw?.fulfilledAt || r.entries === 0);
    const verifiable = list.items.filter((r) => r.draw?.fulfilledAt && r.entries > 0);
    test.skip(snapshots.length === 0, 'no DEMO snapshot round in this database');
    const snap = snapshots[0]!;

    // round page: no "Verify this draw", the honest label instead
    await page.goto(`/pool/rounds/${snap.number}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/results/i, {
      timeout: 60_000,
    });
    await expect(page.getByRole('link', { name: 'Verify this draw' })).toHaveCount(0);
    await expect(
      page.getByText('DEMO snapshot — not independently verifiable').first(),
    ).toBeVisible();
    // the winner count printed there is the round's own (the settled step / banner), never a hard-coded constant
    const winners = await json<{ winners: unknown[] }>(
      await request.get(`${API}/pool/rounds/${snap.number}`),
    );
    expect(winners.winners.length).toBeGreaterThan(0);

    // history: the snapshot's row has no Verify link and says it is a snapshot
    await page.goto('/pool/history');
    const row = page
      .locator('tr', {
        hasText: new RegExp(`#?${String(snap.number).replace(/(\d)(?=(\d{3})$)/, '$1,?')}`),
      })
      .first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.getByRole('link', { name: /Verify/ })).toHaveCount(0);
    await expect(row.getByText('DEMO snapshot')).toBeVisible();

    // a round that does have a recorded random word keeps its verifier
    if (verifiable.length) {
      await page.goto(`/pool/rounds/${verifiable[0]!.number}`);
      await expect(page.getByRole('link', { name: 'Verify this draw' }).first()).toBeVisible({
        timeout: 60_000,
      });
    }
  });
});
