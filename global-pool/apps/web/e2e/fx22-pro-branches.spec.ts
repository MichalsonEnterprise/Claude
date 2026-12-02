/**
 * fx22 (wave-4 fix round, verify5 ds#12) — the BRANCHES of the Figma prototype flows PRO-06 … PRO-09 that no spec asserted, driven in a
 * real browser against a running web (API-data build) + API (CRASH_LOOP_ENABLED=true for the Orbit Rush page) with a scratch database:
 *
 *   E2E_BASE_URL=http://localhost:3322 E2E_API_URL=http://localhost:4422 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx22 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx22/creds/demo-admins.json PW_OUTPUT_DIR=/tmp/gp-fx22/pw-out \
 *     pnpm --filter @gp/web exec playwright test e2e/fx22-pro-branches.spec.ts
 *
 *   PRO-06 (Orbit Rush: PUB-03 → CR-01 … CR-07)  the "insufficient balance" branch
 *   PRO-07 (KYC AUTH-11 … 16)                    the "upload error" and "camera denied" branches
 *   PRO-08 (admin restriction U8)                the LIFT step, the 2FA lock after 5 wrong codes, the session-expiry re-authentication
 *   PRO-09 (withdrawal release F2 / X1)          a wrong 2FA code in the release dialog, the reject-with-reason branch (validation, Cancel, reject)
 *
 * HOW each branch is driven (honestly): the browser's own answers are replaced where a real one cannot be produced on demand — the camera
 * permission (`getUserMedia` rejects with NotAllowedError, exactly what a denied prompt does), a lost connection on the upload
 * (`route.abort`), and the player's DEMO balance on Orbit Rush (the `GET /games/credits` answer is rewritten: a real player starts with
 * 1,000.00 and cannot be emptied deterministically). Everything an ADMIN does is the real API: a real lift, real wrong codes that really lock
 * the factor, a session revoked in the database (the API answers 401 "revoked" on the next request), a real reject with its ledger effect.
 * Specs that change the scratch database restore it: the lock is cleared, the fixture restriction removed.
 *
 * Admin specs run ONE FILE AT A TIME (each TOTP step is accepted once per admin).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { chooseCategory } from './helpers/admin-dialog';
import { insertRoleFixtures, removeRoleFixtures } from './helpers/scratch-fixtures';
import { test } from './helpers/test';
import {
  API,
  admin,
  adminCode,
  adminSignIn,
  balances,
  bearer,
  createPlayer,
  json,
  playerCode,
  psql,
  psqlWrite,
  signIn,
  uniq,
  type Player,
} from './integration/_journey';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx22');
mkdirSync(SHOTS, { recursive: true });

const photo = (name: string, kb: number) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.alloc(kb * 1024, name.length) });

// ═══ PRO-06 · Orbit Rush: insufficient balance ═══════════════════════════════════════════════════════════════════════════════

test.describe('PRO-06 · Orbit Rush: the "insufficient balance" branch', () => {
  test.setTimeout(180_000);

  for (const vp of [
    { name: '1440', width: 1440, height: 1024 },
    { name: '390', width: 390, height: 844 },
  ]) {
    test(`${vp.name}: a bet above the DEMO balance is explained, the button is off, "Bet N instead" repairs it`, async ({ page, request }) => {
      const player = await createPlayer(request, 'fx22orb');
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await signIn(page, player);
      // the balance the page sees: 5.00 DEMO (a real player starts with 1,000.00 and cannot be emptied on demand)
      await page.route('**/games/credits', async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        body.balance = '5.00';
        return route.fulfill({ response: res, json: body });
      });
      await page.goto('/games/orbit-rush');
      await expect(page.getByTestId('crash-game')).toBeVisible({ timeout: 60_000 });
      const stake = page.getByLabel(/in DEMO credits/).first();
      await expect(stake).toBeVisible({ timeout: 60_000 });
      await stake.fill('10.00');
      const notice = page.getByText('Not enough DEMO credits for this bet');
      await expect(notice).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/Exceeds your DEMO balance \(5\.00\)/)).toBeVisible();
      // nothing can be sent: the primary button of this width is disabled (it never says "Place bet" for this amount)
      const cta = page.getByTestId('crash-cta').filter({ visible: true }).first();
      await expect(cta).toBeDisabled();
      await expect(cta).not.toContainText('Place bet');
      await page.screenshot({ path: path.join(SHOTS, `orbit_insufficient_${vp.name}.png`) });
      // "Bet 5.00 DEMO instead" repairs the amount; the notice goes away
      await page.getByRole('button', { name: /Bet 5\.00 DEMO instead/ }).click();
      await expect(notice).toHaveCount(0);
      await expect(stake).toHaveValue('5.00');
      // no horizontal overflow
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }
});

// ═══ PRO-07 · KYC: upload error, camera denied ═══════════════════════════════════════════════════════════════════════════════

test.describe('PRO-07 · KYC level 2: the "upload error" and "camera denied" branches', () => {
  test.setTimeout(240_000);

  test('a failed upload says so and offers the same photo again; a denied camera explains itself and the DEMO capture still works', async ({ page, request }) => {
    const player = await createPlayer(request, 'fx22kyc', { kyc: 'level_1' });
    // the browser answers a camera prompt with "denied" (a real permission dialog cannot be answered in headless Chromium)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) },
      });
    });
    await signIn(page, player);
    await page.goto('/account/kyc');
    await page.getByRole('link', { name: 'Upgrade to Level 2' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Start Level 2' }).click();
    // a Level 1 granted by the DEMO route carries no details: the personal-details step comes first (as for a real Level 2 start)
    const details = await dialog
      .getByRole('heading', { name: 'Confirm your personal details' })
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (details) {
      await dialog.getByLabel('First name(s)').fill('Nova');
      await dialog.getByLabel('Last name(s)').fill('Kade');
      await dialog.getByLabel('Date of birth').fill('1994-03-14');
      await dialog.getByLabel('Residential address').fill('Rua do Exemplo 12, 3.º Esq.');
      await dialog.getByLabel('City').fill('Lisboa');
      await dialog.getByLabel('Postal code').fill('1100-001');
      await dialog.getByLabel('Occupation').fill('Software developer');
      await dialog.getByRole('radio', { name: 'I am not a PEP' }).check();
      await dialog.getByRole('checkbox', { name: /details are accurate/ }).click();
      await dialog.getByRole('button', { name: 'Save and continue' }).click();
    }
    await expect(dialog.getByRole('heading', { name: 'Upload your identity document' })).toBeVisible({ timeout: 60_000 });
    await dialog.getByRole('radio', { name: 'National ID card' }).check();

    // ── upload error: the connection drops while the file is sent ──
    const documents = '**/kyc/application/documents';
    await page.route(documents, (route) => route.abort('failed'));
    await dialog.locator('#kyc-file-front').setInputFiles(photo('id_front.jpg', 900));
    const toast = page.getByText('Not saved').first();
    await expect(toast).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Check your connection and try again.').first()).toBeVisible();
    // nothing was recorded: no "Passed quality check", the next step is not offered
    await expect(dialog.getByText('Passed quality check')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Continue to selfie' })).toBeDisabled();
    await page.screenshot({ path: path.join(SHOTS, 'kyc_upload_error_1440.png') });
    // the same file again, the connection is back: it is accepted
    await page.unroute(documents);
    await dialog.locator('#kyc-file-front').setInputFiles(photo('id_front.jpg', 900));
    await expect(dialog.getByText('Passed quality check')).toHaveCount(1, { timeout: 30_000 });
    await dialog.locator('#kyc-file-back').setInputFiles(photo('id_back.jpg', 800));
    await expect(dialog.getByText('Passed quality check')).toHaveCount(2, { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Continue to selfie' }).click();

    // ── camera denied ──
    await expect(dialog.getByRole('heading', { name: 'Record a short selfie video' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Start camera' }).click();
    await expect(dialog.getByText('Camera permission is off')).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText('Camera not available')).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'kyc_camera_denied_1440.png') });
    // the way out is offered: the DEMO capture (no camera) continues the flow
    await dialog.getByRole('button', { name: 'Use DEMO capture (no camera)' }).click();
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 30_000 });
    await expect(dialog.getByRole('heading', { name: 'Check and submit' })).toBeVisible();
    // and the confirmation is still never pre-checked
    await expect(dialog.getByRole('checkbox', { name: /accurate and belong to me/ })).not.toBeChecked();
  });
});

// ═══ PRO-08 · admin restriction: lift, 2FA lock, session expiry ══════════════════════════════════════════════════════════════

test.describe('PRO-08 · admin restriction: the lift step, the 2FA lock after 5 wrong codes, the session-expiry re-authentication', () => {
  test.setTimeout(300_000);
  let player: Player;

  test.beforeAll(async ({ request }) => {
    player = await createPlayer(request, 'fx22lift');
    // an ACTIVE restriction (gaming blocked) that a Compliance officer lifts. Written as a fixture: the apply flow (reason + 2FA +
    // second approver + self-approval refusal) is covered by integration/j4-admin-restriction.spec.ts
    insertRoleFixtures({ userId: player.userId, appliedByEmail: admin('s.iyer').email, secretTag: uniq(), amlRule: `fx22_lift_${uniq()}` });
  });
  test.afterAll(() => {
    removeRoleFixtures(player.userId);
  });

  test('the LIFT step: reason + fresh 2FA (no second approver) → the restriction is lifted, the player regains play, the history keeps the sentence', async ({ page, request }) => {
    const osei = admin('k.osei');
    const headers = bearer(player.token);
    const status = async () => json<{ restrictions: { type: string }[] }>(await request.get(`${API}/auth/account-status`, { headers }));
    expect((await status()).restrictions.map((r) => r.type)).toContain('gaming_blocked');
    await adminSignIn(page, osei);
    await page.goto(`/admin/users/${player.userId}/restrictions`);
    await expect(page.getByText('Active restrictions')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Lift', exact: true }).first().click();
    const dialog = page.getByTestId('lift-restriction-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('no second approver')).toBeVisible();
    // validation first: nothing is sent without a category, a reason and a 6-digit code
    const send = dialog.getByRole('button', { name: 'Lift restriction' });
    await expect(send).toBeDisabled();
    await chooseCategory(dialog);
    await dialog.getByLabel(/^Reason \(required/).fill('E2E fx22: the review is closed, the player may play again');
    await expect(send).toBeDisabled();
    await dialog.getByLabel('Your 2FA code').fill(await adminCode(osei));
    await send.click();
    await expect(dialog.getByText(/lifted/i).first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: path.join(SHOTS, 'restriction_lifted_1440.png') });
    await dialog.getByRole('button', { name: /Done|Close/ }).first().click();
    // the player regains the feature at once; nothing else changed
    expect((await status()).restrictions.map((r) => r.type)).not.toContain('gaming_blocked');
    expect(Number(psql(`select count(*) from user_restrictions where user_id = '${player.userId}' and type = 'gaming_blocked' and lifted_at is not null`))).toBe(1);
    // the lift is in the audit log with the admin and the reason
    expect(Number(psql(`select count(*) from audit_logs where action like 'user.restriction.%' and target_id = '${player.userId}' and reason like 'E2E fx22:%'`))).toBeGreaterThan(0);
    // and the history lists it
    await page.reload();
    await expect(page.getByText('No active restrictions')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Restriction history/)).toBeVisible();
  });

  test('the 2FA lock: five wrong codes lock sensitive actions for that admin, the dialog says until when and nothing is changed', async ({ page }) => {
    const marin = admin('a.marin'); // Finance: a pool-breaker request is a sensitive action that changes nothing by itself
    const unlock = () =>
      psqlWrite(`update totp_secrets set failed_attempts = 0, locked_until = null where admin_user_id = (select id from admin_users where email = '${marin.email}')`);
    try {
      await adminSignIn(page, marin);
      await page.goto('/admin/pool/policy');
      await expect(page.getByRole('heading', { name: 'Immutable by design', level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.getByRole('button', { name: 'Request pause of new entries' }).click();
      const dialog = page.getByRole('dialog');
      await chooseCategory(dialog, 'Contract incident');
      await dialog.getByLabel('Reason (required)').fill('E2E fx22: wrong codes on purpose (nothing is requested)');
      const send = dialog.getByRole('button', { name: 'Send for second approval' });
      for (let attempt = 1; attempt <= 5; attempt++) {
        await dialog.getByLabel('Authenticator code').fill('000000');
        await send.click();
        if (attempt < 5) {
          await expect(dialog.getByText(/didn.?t work|Incorrect|attempts? left/i).first()).toBeVisible({ timeout: 20_000 });
        }
      }
      // the fifth wrong code locks the factor
      await expect(dialog.getByText(/Too many incorrect codes/)).toBeVisible({ timeout: 20_000 });
      await expect(dialog.getByText(/sensitive actions are paused until \d{2}:\d{2}/i)).toBeVisible();
      await page.screenshot({ path: path.join(SHOTS, 'admin_2fa_locked_1440.png') });
      expect(Number(psql(`select count(*) from totp_secrets where locked_until > now() and admin_user_id = (select id from admin_users where email = '${marin.email}')`))).toBe(1);
      // nothing was requested
      expect(Number(psql(`select count(*) from admin_approvals where target_id = 'pool.entries.enabled' and status = 'pending'`))).toBe(0);
    } finally {
      unlock(); // scratch database: the lock would otherwise keep this admin out of every later spec for 15 minutes
    }
  });

  test('the session-expiry re-authentication: a session ended on the server signs the console out, says so, and signing in again returns to the page', async ({ page }) => {
    const duarte = admin('r.duarte');
    await adminSignIn(page, duarte);
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible({ timeout: 60_000 });
    // the server ends this admin's session (as an expiry or a revocation does); the API answers 401 on the next request
    psqlWrite(
      `update sessions set revoked_at = now(), revoked_reason = 'e2e fx22: session expiry' where subject = 'admin' and revoked_at is null and admin_user_id = (select id from admin_users where email = '${duarte.email}')`,
    );
    // the next request the console makes (a filter change: client-side, no page load) is answered 401 → the console ends the session
    await page.getByRole('combobox', { name: 'Account status' }).click();
    await page.getByRole('option', { name: 'Suspended' }).click();
    await expect(page).toHaveURL(/\/admin\/login/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'You were signed out' })).toBeVisible();
    await expect(page.getByText(/revoked or expired on the server/)).toBeVisible();
    await expect(page.getByText('Nothing was submitted while you were away')).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'admin_session_expired_1440.png') });
    // re-authenticate: e-mail is remembered, password + a fresh code; the console opens again
    await expect(page.getByText(/Sign in again to go back to users/)).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(duarte.password);
    await page.getByRole('button', { name: 'Sign in again' }).click();
    await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
    await page.getByLabel('Authenticator code').fill(await adminCode(duarte));
    // back where the admin was: the Users page, signed in again
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible({ timeout: 60_000 });
  });
});

// ═══ PRO-09 · withdrawal release: wrong 2FA code, reject with a reason ═══════════════════════════════════════════════════════

test.describe('PRO-09 · withdrawal under review: a wrong 2FA code in the release dialog, the reject-with-reason branch', () => {
  test.setTimeout(360_000);

  test('Finance: a wrong code keeps the dialog open and the withdrawal untouched; Reject needs a reason, Cancel goes back, the reject returns the funds', async ({ page, request }) => {
    const marin = admin('a.marin');
    const player = await createPlayer(request, 'fx22wd', { kyc: 'level_1', deposit: '500.00', twoFactor: true });
    const headers = bearer(player.token);
    // a first withdrawal to a NEW destination goes to manual review (the AML rule of J3)
    const res = await request.post(`${API}/withdrawals`, {
      headers,
      data: {
        network: 'arbitrum',
        address: `0x${randomBytes(20).toString('hex')}`,
        amount: '150.00',
        idempotencyKey: `fx22-wd-${Date.now()}-${uniq()}`,
        totpCode: await playerCode(player.userId, player.totpSecret!),
      },
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const wd = await json<{ id?: string; reference?: string; number?: number; status: string }>(res);
    expect(wd.status).toBe('under_review');
    const withdrawalId = wd.id ?? psql(`select id from withdrawals where user_id = '${player.userId}' order by created_at desc limit 1`);
    expect(await balances(request, player)).toMatchObject({ available: '350.00', locked: '150.00' });

    await adminSignIn(page, marin);
    await page.goto(`/admin/finance/withdrawals/${withdrawalId}`);
    await expect(page.getByRole('button', { name: /^Approve · (step )?1 of 2$/ }).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });

    // ── wrong 2FA code in the release dialog ──
    await page.getByRole('button', { name: /^Approve · (step )?1 of 2$/ }).filter({ visible: true }).first().click();
    let dialog = page.getByRole('dialog');
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E fx22: destination checked, wrong code on purpose');
    await dialog.getByLabel('Authenticator code').fill('000000');
    await dialog.getByRole('button', { name: /Approve/ }).last().click();
    await expect(dialog.getByText(/didn.?t work|Incorrect|attempts? left/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toBeVisible(); // the dialog stays; nothing was approved
    await page.screenshot({ path: path.join(SHOTS, 'withdrawal_wrong_code_1440.png') });
    expect(psql(`select status from withdrawals where id = '${withdrawalId}'`)).toBe('under_review');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();

    // ── reject with a reason: validation, Cancel, then the real reject ──
    await page.getByRole('button', { name: /^Reject/ }).filter({ visible: true }).first().click();
    dialog = page.getByRole('dialog');
    const reject = dialog.getByRole('button', { name: /^Reject/ }).last();
    await expect(reject).toBeDisabled(); // nothing is sent without a category
    await chooseCategory(dialog);
    await dialog.getByLabel('Authenticator code').fill('123456');
    // validation: no reason → the form says so, NOTHING is sent (the withdrawal is untouched, the code is not spent)
    await reject.click();
    await expect(dialog.getByText('A written reason (min. 5 characters) is required')).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toBeVisible();
    expect(psql(`select status from withdrawals where id = '${withdrawalId}'`)).toBe('under_review');
    await page.screenshot({ path: path.join(SHOTS, 'withdrawal_reject_needs_reason_1440.png') });
    await dialog.getByRole('button', { name: 'Cancel' }).click(); // Cancel goes back, nothing changed
    await expect(dialog).toBeHidden();
    expect(psql(`select status from withdrawals where id = '${withdrawalId}'`)).toBe('under_review');

    await page.getByRole('button', { name: /^Reject/ }).filter({ visible: true }).first().click();
    dialog = page.getByRole('dialog');
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E fx22: destination matches a flagged cluster — rejected, funds go back');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(marin));
    await dialog.getByRole('button', { name: /^Reject/ }).last().click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect.poll(() => psql(`select status from withdrawals where id = '${withdrawalId}'`), { timeout: 30_000 }).toBe('rejected');
    await page.screenshot({ path: path.join(SHOTS, 'withdrawal_rejected_1440.png') });
    // the funds are back in Available; nothing is owed, locked or pending
    expect(await balances(request, player)).toMatchObject({ available: '500.00', locked: '0.00', pending: '0.00' });
    // the audit log carries the reason
    expect(Number(psql(`select count(*) from audit_logs where reason like '%destination matches a flagged cluster%'`))).toBeGreaterThan(0);
    void (null as Page | null);
  });
});
