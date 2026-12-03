/**
 * ADMIN › BLOCKCHAIN (ADM-B1…B8, key adm-chain) against a running web + API with the DEMO admins of the database under test.
 *
 *   E2E_BASE_URL=http://localhost:3142 E2E_API_URL=http://localhost:4242 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_admchain \
 *   E2E_ADMINS_FILE=<demo-admins.json of that database> \
 *     pnpm --filter @gp/web exec playwright test e2e/admin-chain.spec.ts
 *
 * Happy path: A. Marin (Finance) walks the eight screens, proposes an address change with a reason + fresh 2FA code; she
 * cannot approve her own request; K. Osei (Compliance) — a different person AND role — approves it: the decision is
 * recorded and the configured address stays unchanged ("waiting for the configuration rollout"). A stuck withdrawal
 * (fixture row) goes through the retry request flow when the broadcaster is on.
 * Blocked states: Support can read but not propose; Marketing has no access to the section; the DEMO / no-key guarantees
 * are visible; no screen offers a transfer, a return of funds or an address editor; no horizontal overflow at 390.
 */
import { expect, type Page } from '@playwright/test';
import { test } from './helpers/test';
import { chooseCategory } from './helpers/admin-dialog';

import { admin, adminCode, adminSignIn, API, psql, type DemoAdmin, psqlWrite } from './integration/_journey';

const rand = () => Math.random().toString(16).slice(2, 10);
const randomAddress = () =>
  `0x${(rand() + rand() + rand() + rand() + rand()).slice(0, 40).padEnd(40, 'a')}`;

async function openSection(page: Page, name: string, heading: string) {
  await page
    .getByRole('navigation', { name: 'Blockchain sections' })
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}

async function confirmDialog(page: Page, a: DemoAdmin, reason: string, button: string) {
  const dialog = page.getByRole('dialog');
  await chooseCategory(dialog);
  await dialog.getByLabel('Reason (required)').fill(reason);
  await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe('ADMIN › Blockchain management', () => {
  test('finance walks all eight screens, proposes an address change; compliance approves — recorded, never applied', async ({
    browser,
    page,
  }) => {
    test.setTimeout(300_000);
    const marin = admin('a.marin');
    const osei = admin('k.osei');
    await adminSignIn(page, marin);

    // sidebar → Blockchain Management is open (not "Soon") and lists the eight screens
    await page.goto('/admin/blockchain');
    await expect(page).toHaveURL(/\/admin\/blockchain\/networks$/);
    await expect(page.getByRole('heading', { name: 'Supported networks', level: 1 })).toBeVisible();
    await expect(page.getByText('Coming soon').first()).toBeVisible();
    await expect(page.getByText(/REAL_MONEY_ENABLED is false/)).toBeVisible();
    await expect(
      page.getByText(/only live network in this build|only Arbitrum Sepolia/i).first(),
    ).toBeVisible();

    await openSection(page, 'Contracts', 'Smart contracts');
    await expect(page.getByText('UNAUDITED').first()).toBeVisible();
    // DataTable renders a table AND a phone card list; only one of them is visible at a given width
    await expect(page.getByText('Does not exist').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request pause of new entries' })).toBeVisible();

    await openSection(page, 'Addresses', 'Contract addresses');
    await expect(
      page.getByText(/never displayed, entered or exported here|never from this console/).first(),
    ).toBeVisible();

    // the spec makes its own data (a freshly seeded database has DEMO deposits on bnb / ethereum only): one Arbitrum
    // (the live network) DEMO deposit, so the Deposits filter has a row to show and the empty state is NOT on screen
    const depositUser = psql(`select id from users order by created_at limit 1`);
    const depositNumber = psqlWrite(
      `insert into deposits (id, user_id, network, token_address, tx_hash, log_index, block_number, from_address, to_address, amount, amount_onchain, confirmations, required_confirmations, status, detected_at, credited_at, is_demo, created_at, updated_at) values (gen_random_uuid(), '${depositUser}', 'arbitrum', null, '0x${(rand() + rand() + rand() + rand() + rand() + rand() + rand() + rand()).slice(0, 64).padEnd(64, 'd')}', 0, 4200000, '0x${rand().padEnd(40, '1')}', '0x${rand().padEnd(40, '2')}', '25.000000', '25.000000000000000000', 12, 12, 'credited', now(), now(), true, now(), now()) returning number`,
    ).split('\n')[0]!;

    await openSection(page, 'Transactions', 'Transaction monitoring');
    await expect(page.getByText(/KPIs count on-chain transfers only/)).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search transfers' })).toBeVisible();
    await page.getByRole('radio', { name: /^Deposits$/ }).click();
    // unambiguous: the count line ("<n> transfers match · newest first"), never the empty-state heading "No transfers match"
    await expect(page.getByText(/^\d[\d,]* transfers? match · newest first$/)).toBeVisible();
    await expect(page.getByText('No transfers match')).toHaveCount(0);
    await expect(page.getByRole('row', { name: new RegExp(`DP-${depositNumber}`) })).toBeVisible();

    await openSection(page, 'Events', 'Blockchain events');
    await expect(page.getByText(/not a separate indexer/)).toBeVisible();

    await openSection(page, 'Network health', 'Network health');
    await expect(page.getByText(/no cross-check|not configured/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Public status page/ })).toBeVisible();

    await openSection(page, 'Failed', 'Failed transactions');
    await expect(page.getByText(/no admin can return, redirect or pay out funds/)).toBeVisible();

    await openSection(page, 'Gas', 'Gas statistics');
    await expect(page.getByText(/UPPER BOUND/).first()).toBeVisible();
    await page.getByRole('radio', { name: 'Last 30 days' }).click();
    await expect(page.getByText(/no price feed/).first()).toBeVisible();

    // no screen offers a transfer, a return of funds or an address editor
    for (const text of [/Return to player/i, /Send funds/i, /Create transfer/i, /Save address/i]) {
      await expect(page.getByText(text)).toHaveCount(0);
    }

    // ── propose an address change (Finance) ───────────────────────────────────────────────────
    await page.goto('/admin/blockchain/addresses');
    await expect(page.getByRole('heading', { name: 'Contract addresses', level: 1 })).toBeVisible();
    const keeperRow = page.getByRole('row', { name: /Keeper signer/ });
    await expect(keeperRow).toBeVisible();
    await keeperRow.getByRole('button', { name: /Propose a change to Keeper signer/ }).click();
    let dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Propose an address change' })).toBeVisible();
    await expect(dialog.getByText(/never accepts a private key/)).toBeVisible();
    // validation: a private key is refused, an invalid address too
    const newAddress = randomAddress();
    await dialog.getByLabel('New public address').fill(`0x${'11'.repeat(32)}`);
    await chooseCategory(dialog);
    await dialog
      .getByLabel('Reason (required)')
      .fill('E2E: rotating the keeper signer on schedule');
    await dialog.getByLabel('Authenticator code').fill('123456');
    // verify3 truth#10: the rule is checked BEFORE anything is sent — the confirm button waits and says why, and the typed
    // code is never cleared (nothing was sent, so no one-time code was spent)
    await expect(dialog.getByTestId('reason-dialog-blocked')).toContainText(/looks like a private key/);
    await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
    await dialog.getByLabel('New public address').fill('0x1234');
    await expect(dialog.getByTestId('reason-dialog-blocked')).toContainText(/valid EVM address/);
    await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
    await expect(dialog.getByLabel('Authenticator code')).toHaveValue('123456');
    await dialog.getByLabel('New public address').fill(newAddress);
    await chooseCategory(dialog);
    await dialog
      .getByLabel('Reason (required)')
      .fill('E2E: rotating the keeper signer on schedule');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(marin));
    await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
    await expect(dialog).toBeHidden();

    const card = page.getByRole('article', { name: /Change Keeper signer address/ }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText('Awaiting 2nd approver')).toBeVisible();
    await expect(card.getByText(new RegExp(newAddress, 'i'))).toBeVisible();
    // the requester cannot approve their own request; she can withdraw it
    await expect(card.getByRole('button', { name: /Approve/ })).toHaveCount(0);
    await expect(card.getByText(/you can’t approve it/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Withdraw my request' })).toBeVisible();
    // the configuration is untouched
    await expect(
      page.getByRole('row', { name: /Keeper signer/ }).getByText('Change requested'),
    ).toBeVisible();

    // ── a different admin of a different role approves (Compliance) ──────────────────────────
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const other = await ctx.newPage();
    await adminSignIn(other, osei);
    await other.goto('/admin/blockchain/addresses');
    const theirCard = other
      .getByRole('article', { name: /Change Keeper signer address/ })
      .filter({ hasText: newAddress })
      .first();
    await expect(theirCard).toBeVisible();
    await theirCard.getByRole('button', { name: 'Approve — record decision' }).click();
    dialog = other.getByRole('dialog');
    await expect(dialog.getByText(/second approver/)).toBeVisible();
    await expect(dialog.getByText(/NOT changed from here/)).toBeVisible();
    await confirmDialog(
      other,
      osei,
      'E2E: checked the new keeper address against the key ceremony record',
      'Approve',
    );
    await expect(theirCard.getByText('Approved', { exact: true }).first()).toBeVisible();
    await expect(
      theirCard.getByText(/waiting for the configuration rollout \(nothing changed yet\)/),
    ).toBeVisible();
    // the address book still shows the OLD configuration; the audit log has the chained rows
    await other.goto('/admin/audit');
    await expect(other.getByText(/chain\.address_change\.approved/).first()).toBeVisible();
    await ctx.close();

    // the approval is also visible to the requester, still not applied
    await page.reload();
    await expect(
      page
        .getByRole('article', { name: /Change Keeper signer address/ })
        .filter({ hasText: newAddress })
        .getByText(/nothing changed yet/),
    ).toBeVisible();
  });

  test('a stuck withdrawal: retry request → second approver → the existing broadcaster (or the honest reason it cannot run)', async ({
    browser,
    page,
  }) => {
    test.setTimeout(300_000);
    const marin = admin('a.marin');
    const iyer = admin('s.iyer');
    const userId = psql(`select id from users order by created_at limit 1`);
    const n = psqlWrite(
      `insert into withdrawals (id, user_id, network, to_address, amount, network_fee, platform_fee, net_amount, status, idempotency_key, is_demo, created_at, updated_at) values (gen_random_uuid(), '${userId}', 'arbitrum', '0x${rand().padEnd(40, 'e')}', '180.00', '0.08', '0.00', '179.92', 'queued', 'e2e-chain-${rand()}', false, now() - interval '50 minutes', now() - interval '45 minutes') returning number`,
    ).split('\n')[0]!;
    const ref = `WD-${n}`;

    await adminSignIn(page, marin);
    await page.goto('/admin/blockchain/failed');
    await expect(
      page.getByRole('heading', { name: 'Failed transactions', level: 1 }),
    ).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search failed transactions' }).fill(ref);
    const row = page.getByRole('row', { name: new RegExp(ref) });
    await expect(row).toBeVisible();
    await expect(row.getByText('Queued · stuck')).toBeVisible();
    await row.getByRole('button', { name: new RegExp(`Open details of ${ref}`) }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText(/Locked in the player’s ledger|stays Locked/)).toBeVisible();
    await expect(drawer.getByText(/Return to player/i)).toHaveCount(0);

    const request = drawer.getByRole('button', { name: 'Request retry' });
    if (await request.isVisible().catch(() => false)) {
      await request.click();
      // by name: once this dialog closes, `.last()` would resolve to the detail drawer underneath it
      const dialog = page.getByRole('dialog', { name: /Request a retry of/ });
      await expect(dialog.getByText(/same amount to the same destination/)).toBeVisible();
      await chooseCategory(dialog);
      await dialog
        .getByLabel('Reason (required)')
        .fill('E2E: hot wallet funded, RPC healthy — send once');
      await dialog.getByLabel('Authenticator code').fill(await adminCode(marin));
      await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
      await expect(dialog).toBeHidden();
      await page.keyboard.press('Escape');

      // second approver of a different role (Super Admin) → the broadcaster runs once
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
      const other = await ctx.newPage();
      await adminSignIn(other, iyer);
      await other.goto('/admin/blockchain/failed');
      await other.getByRole('radio', { name: /Retry requests/ }).click();
      const card = other.getByRole('article', { name: new RegExp(`Retry broadcast · ${ref}`) });
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Approve — run broadcaster once' }).click();
      await confirmDialog(
        other,
        iyer,
        'E2E: checked the hot wallet balance before the retry',
        'Approve and run once',
      );
      await expect(card.getByText(/Broadcaster · /)).toBeVisible();
      await expect(card.getByText('Approved', { exact: true }).first()).toBeVisible();
      // amount and destination were never editable: the stored withdrawal is unchanged
      expect(psql(`select net_amount::text from withdrawals where number = ${n}`)).toBe(
        '179.920000',
      );
      await ctx.close();
    } else {
      // no broadcaster in this environment: the screen says why, the API refuses too
      await expect(
        drawer.getByText(/broadcaster is switched off|WITHDRAWAL_BROADCASTER_ENABLED/),
      ).toBeVisible();
    }
  });

  test('blocked states: support can read but not propose; marketing has no access; 390 px has no horizontal overflow', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const duarte = admin('r.duarte');
    const moreau = admin('l.moreau');

    const a = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const support = await a.newPage();
    await adminSignIn(support, duarte);
    await support.goto('/admin/blockchain/addresses');
    await expect(
      support.getByRole('heading', { name: 'Contract addresses', level: 1 }),
    ).toBeVisible();
    await expect(support.getByText(/can’t propose or decide changes/)).toBeVisible();
    await expect(support.getByRole('button', { name: 'Propose address change' })).toBeDisabled();
    for (const path of [
      'networks',
      'contracts',
      'addresses',
      'transactions',
      'events',
      'health',
      'failed',
      'gas',
    ]) {
      await support.goto(`/admin/blockchain/${path}`);
      await expect(support.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(support.getByText('Loading…').first())
        .toBeHidden({ timeout: 30_000 })
        .catch(() => undefined);
      expect(
        await noOverflow(support),
        `horizontal overflow on /admin/blockchain/${path} at 390`,
      ).toBe(true);
    }
    await a.close();

    const b = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const marketing = await b.newPage();
    await adminSignIn(marketing, moreau);
    await marketing.goto('/admin/blockchain/networks');
    await expect(marketing.getByText('Your role can’t open this page').first()).toBeVisible();
    await expect(marketing.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await b.close();
  });

  test('exports are made by the SERVER (reason + watermark + checksum + one audit row); a role without reports.export cannot start one', async ({
    browser,
    page,
  }) => {
    test.setTimeout(240_000);
    const audits = () =>
      Number(psql(`select count(*) from audit_logs where action = 'chain.exported'`));
    const before = audits();
    await adminSignIn(page, admin('a.marin'));

    // address book: reason dialog (no authenticator code), then a file whose first line is the server's watermark
    await page.goto('/admin/blockchain/addresses');
    await expect(page.getByRole('heading', { name: 'Contract addresses', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Export address book' }).click();
    let dialog = page.getByRole('dialog', { name: /Export the address book/ });
    await expect(dialog.getByText(/Never a key or a secret/)).toBeVisible();
    await expect(dialog.getByLabel('Authenticator code')).toHaveCount(0);
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E: monthly address review');
    const [book] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    expect(book.suggestedFilename()).toMatch(/^blockchain-addresses-\d{4}-\d{2}-\d{2}\.csv$/);
    const bookCsv = await (await import('node:fs/promises')).readFile(await book.path(), 'utf8');
    expect(bookCsv.split(/\r?\n/)[0]).toMatch(
      /^# GLOBAL POOL · DEMO · blockchain addresses · exported .+ by /,
    );
    expect(bookCsv).toContain('key,label,type,config_slot,address');
    expect(bookCsv).not.toMatch(/0x[0-9a-fA-F]{64}\b/); // no 32-byte value: a public address has 20 bytes, never a key
    await expect(page.getByText(/downloaded/).first()).toBeVisible();

    // events: the period is a choice, the page filters are not applied (and the dialog says so)
    await page.goto('/admin/blockchain/events');
    await expect(page.getByRole('heading', { name: 'Blockchain events', level: 1 })).toBeVisible();
    const exportEvents = page.getByRole('button', { name: 'Export events (CSV)' });
    await expect(exportEvents).toBeVisible();
    if (await exportEvents.isEnabled()) {
      await exportEvents.click();
      dialog = page.getByRole('dialog', { name: /Export recorded chain events/ });
      await expect(dialog.getByText(/filters on this page are not applied/)).toBeVisible();
      await chooseCategory(dialog);
      await dialog.getByLabel('Reason (required)').fill('E2E: reviewing the last week of events');
      const [events] = await Promise.all([
        page.waitForEvent('download'),
        dialog.getByRole('button', { name: 'Export CSV' }).click(),
      ]);
      expect(events.suggestedFilename()).toMatch(/^blockchain-events-/);
    }
    // one audit row per export, written by the server (the browser used to write none)
    await expect.poll(audits).toBeGreaterThanOrEqual(before + 1);
    expect(
      psql(
        `select count(*) from audit_logs where action = 'chain.exported' and reason like 'E2E:%'`,
      ),
    ).not.toBe('0');

    // Support can read the section but holds no reports.export: the button is disabled and says why
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const support = await ctx.newPage();
    await adminSignIn(support, admin('r.duarte'));
    await support.goto('/admin/blockchain/addresses');
    const disabled = support.getByRole('button', { name: 'Export address book' });
    await expect(disabled).toBeDisabled();
    // the reason is VISIBLE text beside the button (a title is not readable by keyboard or touch users), wired by aria-describedby
    await expect(support.getByText('Needs the “Export reports” permission.')).toBeVisible();
    await expect(disabled).toHaveAttribute('aria-describedby', /.+/);
    await ctx.close();
  });

  test('connection lost: the screen says so and offers Try again — it never shows an empty list', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await adminSignIn(page, admin('a.marin'));
    // only the API call fails — the page navigation itself (same path, different host) must still load
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/blockchain/events'),
      (route) => route.abort('connectionfailed'),
    );
    await page.goto('/admin/blockchain/events');
    await expect(page.getByText(/offline|connection|reach/i).first()).toBeVisible();
    // the page's own panel offers Try again (the admin shell banner has one too: scope to the page content)
    await expect(page.locator('#main').getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('No contract events recorded')).toHaveCount(0);
  });
});
