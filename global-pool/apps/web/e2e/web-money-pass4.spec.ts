/**
 * Close-out pass 4 (web-money) against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + API, with fresh
 * DEMO players. Nothing here skips because the shared database's round is stale (`ensureOpenRound`), and nothing adds a
 * back door to the API: a hold / a slow account check / a lost response are stubbed in the browser.
 *
 *  P4-R59b  MAX fills what the field can hold (12.345 Available → 12.34) and a typed comma never changes it
 *  P4-R41b  "couldn't confirm" survives the history link + browser Back / a reload; a refused same-key retry never says
 *           "wasn't requested"; the withdrawal is locked (no Back, no edit by deep link) until an explicit discard;
 *           a break that starts while a purchase is unanswered ends the participation lock and keeps the notice;
 *           the locked purchase keeps ITS round after a roll-over
 *  P4-Q19b  hold copy composed from the whole restriction set; the hold on /wallet/withdraw?ref= and the tracker;
 *           no quote polling of a refused endpoint
 *  P4-Q16   Participate is never enabled while the account check is pending / failed (1440 + the 390 sticky bar)
 *
 *   E2E_BASE_URL=http://localhost:3317 E2E_API_URL=http://localhost:4317 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_webmoney \
 *     pnpm --filter @gp/web exec playwright test e2e/web-money-pass4.spec.ts
 */
import { expect, type Page, type Route } from '@playwright/test';
import { test } from './helpers/test';

import { ensureOpenRound, releaseEnsuredRounds } from './helpers/open-round';
import {
  API,
  bearer,
  createPlayer,
  currentRound,
  enrolTotp,
  json,
  playerCode,
  signIn,
  startWithdrawal,
  type Player,
} from './integration/_journey';

const ADDRESS = `0x${'5d3a'.padEnd(36, '0')}b7e1`;

const envelope = (status: number, code: string, message: string, details?: object) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code, message, statusCode: status, requestId: 'e2e', details } }),
});
const RATE_LIMITED = envelope(429, 'RATE_LIMITED', 'Too many requests — please slow down');
const FROZEN_403 = envelope(
  403,
  'FORBIDDEN',
  'This action is restricted on your account — contact support',
  { restriction: 'withdrawals_frozen' },
);

interface Hold {
  restrictions: { type: string; reference: string }[];
  paused: { gaming: boolean; deposits: boolean; withdrawals: boolean };
}
/** `GET /auth/account-status` as the API answers it for the given restrictions (null = the real answer). */
async function stubAccountStatus(page: Page, state: () => Hold | null) {
  await page.route(`${API}/auth/account-status`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    const s = state();
    if (!s) return route.fulfill({ response: res, json: body });
    return route.fulfill({
      response: res,
      json: {
        ...body,
        gate: 'under_review',
        restrictions: s.restrictions.map((r) => ({ ...r, since: new Date().toISOString() })),
        paused: s.paused,
      },
    });
  });
}

async function startBreak(request: Parameters<typeof createPlayer>[0], p: Player) {
  const r = await request.post(`${API}/responsible-gaming/cooling-off`, {
    headers: bearer(p.token),
    data: { duration: '24h', confirm: true },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
}

/** Walks the withdraw flow to the amount step (no amount typed). */
async function toAmountStep(page: Page) {
  await page.goto('/wallet/withdraw');
  await expect(page.getByRole('heading', { name: 'What do you want to withdraw?' })).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Choose the network' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Where should we send it?' })).toBeVisible();
  const fresh = page.getByRole('radio', { name: /Use a new address/ });
  if (!(await fresh.isChecked()))
    await page.getByText('Use a new address', { exact: true }).click();
  await page.getByLabel('Withdrawal address').fill(ADDRESS);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(
    page.getByRole('heading', { name: 'How much do you want to withdraw?' }),
  ).toBeVisible();
}

/** The withdrawal POST: attempt 1 is committed by the server but its answer is lost; the others are `after`. */
async function loseFirstWithdrawalResponse(
  page: Page,
  after: (attempt: number, route: Route) => Promise<void> | void,
) {
  const keys: string[] = [];
  await page.route(`${API}/withdrawals`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
    if (keys.length === 1) {
      await route.fetch(); // the server commits …
      await route.abort('connectionreset'); // … but the answer never arrives
      return;
    }
    return after(keys.length, route);
  });
  return keys;
}

async function withdrawalsOf(request: Parameters<typeof createPlayer>[0], p: Player) {
  return json<{ items: { reference: string; amount: string; status: string }[] }>(
    await request.get(`${API}/withdrawals`, { headers: bearer(p.token) }),
  ).then((r) => r.items);
}

/** Reaches the 2FA step of a 60.00 withdrawal and sends the first (answer-less) confirmation. */
async function sendUnansweredWithdrawal(page: Page, p: Player) {
  await startWithdrawal(page, ADDRESS, '60.00');
  await page.getByRole('button', { name: 'Continue to 2FA' }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
  await page.getByLabel('Authenticator code').fill(await playerCode(p.userId, p.totpSecret!));
  await page.getByRole('button', { name: /Confirm withdrawal · 60\.00 USDT/ }).click();
  await expect(page.getByText('We couldn’t confirm your withdrawal')).toBeVisible({
    timeout: 30_000,
  });
}

const unconfirmedBanner = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'We couldn’t confirm your withdrawal' });

const storedDraft = (page: Page) => page.evaluate(() => sessionStorage.getItem('gp.withdrawDraft'));

test.describe('web-money close-out pass 4', () => {
  test.beforeAll(async () => {
    // The Participate assertions need an open, entry-accepting round: made so through the DEMO lifecycle's own rows.
    await ensureOpenRound();
  });
  test.afterAll(() => {
    releaseEnsuredRounds();
  });

  // ── P4-R59b ────────────────────────────────────────────────────────────────────────────────

  test('P4-R59b · MAX fills what the field can hold (12.345 → 12.34) and a typed comma never changes it', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'r59', { kyc: 'level_1', deposit: '50.00' });
    await signIn(page, p);
    // An Available balance with three decimals (e.g. one on-chain deposit of 12.345 USDT).
    await page.route(`${API}/wallet/balances`, async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      return route.fulfill({ response: res, json: { ...body, available: '12.345' } });
    });
    const quoted: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(`${API}/withdrawals/quote`))
        quoted.push(new URL(r.url()).searchParams.get('amount') ?? '');
    });
    await toAmountStep(page);
    const amount = page.getByLabel('Amount to withdraw');
    await page.getByRole('button', { name: 'MAX', exact: true }).click();
    await expect(amount).toHaveValue('12.34');
    // The reported repro: one ',' after MAX used to turn 12.345 into 12345.
    await amount.press(',');
    await expect(amount).toHaveValue('12.34');
    await amount.press(',');
    await expect(amount).toHaveValue('12.34');
    // The shown value is the validated and the quoted one: no over-balance error, the quote asks for 12.34.
    await expect(page.getByText(/Exceeds your available balance/)).toHaveCount(0);
    await expect.poll(() => quoted.at(-1)).toBe('12.34');
    expect(quoted.some((a) => a === '12345' || a === '12345.' || a === '12.345')).toBe(false);
    // Typing a comma after any 2-decimal value is dropped, not multiplied.
    await amount.fill('1.50');
    await amount.press(',');
    await expect(amount).toHaveValue('1.50');
  });

  // ── P4-R41b · withdrawals ──────────────────────────────────────────────────────────────────

  test('P4-R41b · "couldn’t confirm" survives the history link + browser Back and a reload; a refused same-key retry never says "wasn’t requested"', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'r41w', { kyc: 'level_1', deposit: '200.00' });
    await enrolTotp(request, p);
    await signIn(page, p);
    const keys = await loseFirstWithdrawalResponse(page, (attempt, route) =>
      attempt === 2 ? route.fulfill(RATE_LIMITED) : route.continue(),
    );
    await sendUnansweredWithdrawal(page, p);

    // The flow's own advice: open the withdrawal history from the banner … and come back.
    await unconfirmedBanner(page).getByRole('link', { name: 'Withdrawal history' }).click();
    await expect(page).toHaveURL(/\/wallet\/history\?type=withdrawal/, { timeout: 30_000 });
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('We couldn’t confirm your withdrawal')).toBeVisible();
    expect(await storedDraft(page)).toContain('"unresolved":true');

    // The same-key retry is refused by the rate limiter (decided before the key lookup): still "couldn't confirm".
    const confirm = page.getByRole('button', { name: /Confirm withdrawal · 60\.00 USDT/ });
    await page.getByLabel('Authenticator code').fill('123456');
    await confirm.click();
    await expect(page.getByText(/Your retry didn’t get through: Too many requests/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('We couldn’t confirm your withdrawal')).toBeVisible();
    await expect(page.getByText('The withdrawal wasn’t requested')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit withdrawal' })).toHaveCount(0);

    // A reload keeps it too.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('We couldn’t confirm your withdrawal')).toBeVisible();

    // The third attempt re-sends the same key: the API answers with the withdrawal it already has.
    await page.getByLabel('Authenticator code').fill('654321');
    await page.getByRole('button', { name: /Confirm withdrawal · 60\.00 USDT/ }).click();
    await expect(page).toHaveURL(/ref=WD-\d+/, { timeout: 30_000 });
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(await withdrawalsOf(request, p)).toHaveLength(1);
    // A definite answer ends the draft (and with it the flag).
    expect(await storedDraft(page)).toBeNull();
  });

  test('P4-R41b · after "couldn’t confirm" the withdrawal is locked: no Back, deep links keep the confirmation, a second one needs an explicit discard', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'r41l', { kyc: 'level_1', deposit: '200.00' });
    await enrolTotp(request, p);
    await signIn(page, p);
    const keys = await loseFirstWithdrawalResponse(page, (_attempt, route) => route.continue());
    await sendUnansweredWithdrawal(page, p);

    // No way back to the editors …
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
    // … and a deep link to them (or a Back-and-edit through the URL) lands on the same confirmation again.
    for (const step of ['amount', 'address', 'fees', 'asset']) {
      await page.goto(`/wallet/withdraw?step=${step}`);
      await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText('We couldn’t confirm your withdrawal')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
      await expect(page.getByText('Confirm withdrawal · 60.00 USDT')).toBeVisible();
    }
    // The only exit besides a definite answer is an explicit acknowledgement that the history was checked.
    const discard = page.getByRole('button', { name: 'Discard this request and start over' });
    await expect(discard).toBeDisabled();
    await page.getByRole('checkbox', { name: /I’ve checked my withdrawal history/ }).click();
    await expect(discard).toBeEnabled();
    expect(await withdrawalsOf(request, p)).toHaveLength(1); // the committed 60.00 — no second one was booked
    await discard.click();
    await expect(page.getByRole('heading', { name: 'What do you want to withdraw?' })).toBeVisible({
      timeout: 30_000,
    });
    expect(await storedDraft(page)).toBeNull();
    expect(keys).toHaveLength(1);
    expect(await withdrawalsOf(request, p)).toHaveLength(1);
  });

  // ── P4-R41b · participation ────────────────────────────────────────────────────────────────

  async function openModalAndConfirm(page: Page) {
    await page.goto('/pool');
    await page.getByRole('button', { name: 'Participate', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: /Confirm your entries/ });
    await dialog.getByRole('button', { name: 'One more entry' }).click();
    await dialog.getByRole('checkbox', { name: /entries are final/ }).click();
    await dialog.getByRole('button', { name: 'Confirm 2 entries · 20.10 USDT' }).click();
    await expect(dialog.getByText('We couldn’t confirm your entries')).toBeVisible({
      timeout: 30_000,
    });
    return dialog;
  }

  test('P4-R41b · a break that starts while a purchase is unanswered ends the lock, keeps the ERR-05 notice and flags the earlier attempt', async ({
    page,
    request,
  }) => {
    const round = await currentRound(request);
    const p = await createPlayer(request, 'r41p', { deposit: '100.00' });
    await signIn(page, p);
    let attempt = 0;
    await page.route(`**/pool/rounds/*/entries`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      attempt += 1;
      if (attempt === 1) {
        await route.fetch();
        await route.abort('connectionreset');
        return;
      }
      return route.fulfill(
        envelope(403, 'SELF_EXCLUDED', 'You are on a break', {
          kind: 'cooling_off',
          endsAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
        }),
      );
    });
    const dialog = await openModalAndConfirm(page);
    await dialog.getByRole('checkbox', { name: /entries are final/ }).click();
    await dialog.getByRole('button', { name: /Try again · 2 entries/ }).click();
    // The refusal is a standing policy: its notice is visible, the lock is released, the earlier attempt is flagged.
    await expect(dialog.getByText(/You’re on a break until/)).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText('We couldn’t confirm your earlier attempt')).toBeVisible();
    await expect(dialog.getByText(/may already be placed/)).toBeVisible();
    await expect(dialog.getByText(/Nothing was charged/)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'One more entry' })).toBeEnabled();
    const mine = await json<{ entries: number }>(
      await request.get(`${API}/pool/rounds/${round.id}/my-entries`, { headers: bearer(p.token) }),
    );
    expect(mine.entries).toBe(2); // the first attempt WAS committed — which is why it stays flagged
  });

  test('P4-R41b · a locked purchase keeps its own round after a roll-over (the closed step names the round it was for)', async ({
    page,
    request,
  }) => {
    const round = await currentRound(request);
    const p = await createPlayer(request, 'r41r', { deposit: '100.00' });
    await signIn(page, p);
    let rolled = false;
    // After the first attempt the hub is served the NEXT round (same data, another id and number).
    await page.route(`${API}/pool/rounds/current`, async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      if (!rolled) return route.fulfill({ response: res, json: body });
      return route.fulfill({
        response: res,
        json: { ...body, id: 'rolled-over-round', number: round.number + 1 },
      });
    });
    let attempt = 0;
    await page.route(`**/pool/rounds/*/entries`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      attempt += 1;
      if (attempt === 1) {
        rolled = true;
        await route.fetch();
        await route.abort('connectionreset');
        return;
      }
      // The retry goes to the OLD round (the intent is locked) — which has closed by now.
      expect(route.request().url()).toContain(`/pool/rounds/${round.id}/entries`);
      return route.fulfill(envelope(409, 'ROUND_NOT_OPEN', 'Round is not open for entries'));
    });
    const dialog = await openModalAndConfirm(page);
    const old = new RegExp(`Round #?${round.number.toLocaleString('en-US')}\\b`);
    const next = new RegExp(`Round #?${(round.number + 1).toLocaleString('en-US')}\\b`);
    // While locked, the modal still names the round the purchase is for.
    await expect(page.getByRole('dialog').getByText(old).first()).toBeVisible();
    await expect(page.getByRole('dialog').getByText(next)).toHaveCount(0);
    await dialog.getByRole('checkbox', { name: /entries are final/ }).click();
    await dialog.getByRole('button', { name: /Try again · 2 entries/ }).click();
    const closed = page.getByRole('dialog', { name: /closed before your entries were placed/ });
    await expect(closed).toBeVisible({ timeout: 30_000 });
    await expect(closed.getByText(old).first()).toBeVisible();
    await expect(closed.getByText(next)).toHaveCount(0);
  });

  // ── P4-Q19b ────────────────────────────────────────────────────────────────────────────────

  test('P4-Q19b · deposit / pool notices never say "withdrawals stay available" next to a withdrawals hold', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q19c', { kyc: 'level_1', deposit: '50.00' });
    await signIn(page, p);
    let hold: Hold | null = {
      restrictions: [
        { type: 'deposits_blocked', reference: 'REV-E2E001' },
        { type: 'withdrawals_frozen', reference: 'FRZ-E2E002' },
      ],
      paused: { gaming: false, deposits: true, withdrawals: true },
    };
    await stubAccountStatus(page, () => hold);
    const stay = /withdrawals stay available/i;

    await page.goto('/wallet/deposit');
    await expect(
      page.getByText('Deposits are paused while we review your account').first(),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Withdrawals are on hold too/).first()).toBeVisible();
    await expect(page.getByText(stay)).toHaveCount(0);
    await page.goto('/wallet/deposit?step=address');
    await expect(
      page.getByRole('heading', { name: 'Deposits are paused on your account' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Withdrawals are on hold too/).first()).toBeVisible();
    await expect(page.getByText(stay)).toHaveCount(0);

    hold = {
      restrictions: [
        { type: 'gaming_blocked', reference: 'REV-E2E003' },
        { type: 'withdrawals_frozen', reference: 'FRZ-E2E004' },
      ],
      paused: { gaming: true, deposits: false, withdrawals: true },
    };
    await page.goto('/pool');
    await expect(
      page
        .getByText('Global Pool entries and games are paused while we review your account')
        .first(),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Withdrawals are on hold too/).first()).toBeVisible();
    await expect(page.getByText(stay)).toHaveCount(0);

    // Without the freeze the sentence is still said (nothing holds the withdrawals).
    hold = {
      restrictions: [{ type: 'gaming_blocked', reference: 'REV-E2E005' }],
      paused: { gaming: true, deposits: false, withdrawals: false },
    };
    await page.goto('/pool');
    await expect(page.getByText(stay).first()).toBeVisible({ timeout: 60_000 });
  });

  test('P4-Q19b · a frozen player still sees the withdrawal they requested before the hold, with the hold said above it', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q19r', { kyc: 'level_1', deposit: '200.00' });
    await enrolTotp(request, p);
    await signIn(page, p);
    // A real withdrawal, requested before the hold.
    await startWithdrawal(page, ADDRESS, '60.00');
    await page.getByRole('button', { name: 'Continue to 2FA' }).click({ timeout: 30_000 });
    await page.getByLabel('Authenticator code').fill(await playerCode(p.userId, p.totpSecret!));
    await page.getByRole('button', { name: /Confirm withdrawal · 60\.00 USDT/ }).click();
    await expect(page).toHaveURL(/ref=WD-\d+/, { timeout: 30_000 });
    const reference = /ref=(WD-\d+)/.exec(page.url())![1]!;

    let hold: Hold | null = {
      restrictions: [{ type: 'withdrawals_frozen', reference: 'FRZ-E2E010' }],
      paused: { gaming: false, deposits: false, withdrawals: true },
    };
    await stubAccountStatus(page, () => hold);
    const heldTitle = 'Withdrawals are on hold while we review your account';

    // ?ref= : the withdrawal is shown, the hold is said (not "nothing has been sent or deducted").
    await page.goto(`/wallet/withdraw?ref=${reference}`);
    await expect(page.getByText(heldTitle)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Your earlier request is shown below/)).toBeVisible();
    await expect(page.getByText(/Nothing has been sent or deducted/)).toHaveCount(0);
    await expect(page.getByText(reference).first()).toBeVisible();
    await expect(page.getByText('We couldn’t load this withdrawal')).toHaveCount(0);
    // /wallet/withdraw/[reference] : the same, and the cancel the API would refuse is off.
    await page.goto(`/wallet/withdraw/${reference}`);
    await expect(page.getByText(heldTitle)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`Withdrawal ${reference}`).first()).toBeVisible();
    const cancel = page.getByRole('button', { name: 'Cancel withdrawal' }).first();
    if (await cancel.count()) await expect(cancel).toBeDisabled();

    // An API that still refuses the reads (a restriction 403): the hold is the answer, not a broken page.
    hold = null;
    await page.route(`${API}/withdrawals/ref/**`, (route) => route.fulfill(FROZEN_403));
    await page.route(`${API}/withdrawals/WD-*`, (route) => route.fulfill(FROZEN_403));
    await page.goto(`/wallet/withdraw?ref=${reference}`);
    await expect(page.getByText(heldTitle)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('We couldn’t load this withdrawal')).toHaveCount(0);
    await page.goto(`/wallet/withdraw/${reference}`);
    await expect(page.getByText(heldTitle)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('We couldn’t find this withdrawal')).toHaveCount(0);
  });

  test('P4-Q19b · a held account does not ask for fee quotes, and a refused quote is not polled', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q19q', { kyc: 'level_1', deposit: '200.00' });
    await signIn(page, p);
    let quotes = 0;
    page.on('request', (r) => {
      if (r.url().startsWith(`${API}/withdrawals/quote`)) quotes += 1;
    });
    // 1) the gate says "on hold": no quote at all
    let hold: Hold | null = {
      restrictions: [{ type: 'withdrawals_frozen', reference: 'FRZ-E2E020' }],
      paused: { gaming: false, deposits: false, withdrawals: true },
    };
    await stubAccountStatus(page, () => hold);
    await toAmountStep(page);
    await page.getByLabel('Amount to withdraw').fill('60.00');
    await expect(
      page.getByText('Withdrawals are on hold while we review your account'),
    ).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3000);
    expect(quotes).toBe(0);

    // 2) a stale gate: the API refuses the quote — asked once, then left alone (it was polled every 15 s)
    hold = null;
    await page.route(`${API}/withdrawals/quote**`, (route) => route.fulfill(FROZEN_403));
    quotes = 0;
    await page.goto('/wallet/withdraw');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    const fresh = page.getByRole('radio', { name: /Use a new address/ });
    if (!(await fresh.isChecked()))
      await page.getByText('Use a new address', { exact: true }).click();
    await page.getByLabel('Withdrawal address').fill(ADDRESS);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Amount to withdraw').fill('60.00');
    await expect(
      page.getByText('Withdrawals are on hold while we review your account'),
    ).toBeVisible({ timeout: 30_000 });
    // Asked when the step opened (the side summary and the step share one query, refetched once on mount) …
    expect(quotes).toBeGreaterThan(0);
    const settled = quotes;
    // … and then left alone: it used to be polled again every 15 s.
    await page.waitForTimeout(17_000);
    expect(quotes - settled).toBe(0);
  });

  // ── P4-Q16 ─────────────────────────────────────────────────────────────────────────────────

  /** Counts every moment an ENABLED "Participate" button was in the DOM (mutation observer + 20 ms scan). */
  async function watchParticipate(page: Page) {
    await page.addInitScript(() => {
      const w = window as unknown as { __enabledParticipate: number };
      w.__enabledParticipate = 0;
      const scan = () => {
        for (const b of Array.from(document.querySelectorAll('button')))
          if ((b.textContent ?? '').trim() === 'Participate' && !b.disabled)
            w.__enabledParticipate += 1;
      };
      const start = () => {
        new MutationObserver(scan).observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
        setInterval(scan, 20);
      };
      if (document.documentElement) start();
      else document.addEventListener('DOMContentLoaded', start);
    });
  }
  const enabledSeen = (page: Page) =>
    page.evaluate(
      () => (window as unknown as { __enabledParticipate: number }).__enabledParticipate,
    );

  /** Holds the two requests that tell the hub whether entries are paused. */
  async function slowAccountCheck(page: Page, ms: number) {
    const hold = async (route: Route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await new Promise((r) => setTimeout(r, ms));
      return route.continue();
    };
    await page.route(`${API}/auth/account-status`, hold);
    await page.route(`${API}/responsible-gaming`, hold);
  }

  for (const [label, viewport] of [
    ['1440', { width: 1440, height: 1024 }],
    ['390 (sticky bar)', { width: 390, height: 844 }],
  ] as const) {
    test(`P4-Q16 · ${label}: while the account check is pending a player on a break never sees an enabled Participate`, async ({
      page,
      request,
    }) => {
      await page.setViewportSize(viewport);
      const p = await createPlayer(request, 'q16', { deposit: '100.00' });
      await startBreak(request, p);
      await signIn(page, p);
      await watchParticipate(page);
      await slowAccountCheck(page, 3000);
      await page.goto('/pool');
      await expect(page.getByRole('heading', { name: 'Global Pool', level: 1 })).toBeVisible({
        timeout: 60_000,
      });
      // The window the report measured (~0.5–0.9 s, here stretched to 3 s): a status, never an enabled button.
      const checking = page.getByRole('button', {
        name: viewport.width < 768 ? 'Checking…' : 'Checking your account…',
      });
      await expect(checking.first()).toBeDisabled({ timeout: 30_000 });
      expect(await enabledSeen(page)).toBe(0);
      // Then the verdict.
      await expect(
        page
          .getByRole('button', {
            name: viewport.width < 768 ? 'Paused · break' : 'Paused during your break',
          })
          .first(),
      ).toBeDisabled({ timeout: 30_000 });
      expect(await enabledSeen(page)).toBe(0);
    });
  }

  test('P4-Q16 · a player without a break is not locked out: Participate waits for the check, then enables', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q16c', { deposit: '100.00' });
    await signIn(page, p);
    await watchParticipate(page);
    await slowAccountCheck(page, 2500);
    await page.goto('/pool');
    await expect(page.getByRole('button', { name: 'Checking your account…' }).first()).toBeDisabled(
      { timeout: 60_000 },
    );
    expect(await enabledSeen(page)).toBe(0);
    await expect(
      page.getByRole('button', { name: 'Participate', exact: true }).first(),
    ).toBeEnabled({
      timeout: 30_000,
    });
  });

  test('P4-Q16 · when the account check fails the hub says so with Try again — never an enabled Participate', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'q16f', { deposit: '100.00' });
    await signIn(page, p);
    await watchParticipate(page);
    await page.route(`${API}/auth/account-status`, (route) =>
      route.fulfill(envelope(503, 'SERVICE_UNAVAILABLE', 'down')),
    );
    await page.goto('/pool');
    // The check could not be made: said with its own Try again, and the button says why it is off.
    await expect(
      page.getByRole('button', { name: 'Couldn’t check your account' }).first(),
    ).toBeDisabled({ timeout: 60_000 });
    await expect(page.getByRole('alert').getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(await enabledSeen(page)).toBe(0);
    // Try again with the API back.
    await page.unroute(`${API}/auth/account-status`);
    await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByRole('button', { name: 'Participate', exact: true }).first(),
    ).toBeEnabled({
      timeout: 30_000,
    });
  });
});
