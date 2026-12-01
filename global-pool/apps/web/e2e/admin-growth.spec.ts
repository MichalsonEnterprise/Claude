/**
 * ADMIN › AFFILIATES (ADM-A1…A5) and MARKETING (ADM-M1…M6), key adm-growth — against a running web + API with the DEMO admins of
 * the database under test.
 *
 *   E2E_BASE_URL=http://localhost:3144 E2E_API_URL=http://localhost:4244 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_admgrowth \
 *   E2E_ADMINS_FILE=<demo-admins.json of that database> \
 *     pnpm --filter @gp/web exec playwright test e2e/admin-growth.spec.ts
 *
 * Happy paths
 *  · Payout (four-eyes): a fresh affiliate (KYC level 2) has a payout request. A. Marin (Finance) walks the five Affiliate screens and
 *    PROPOSES approval with a reason and a fresh 2FA code; the same admin cannot confirm it; S. Iyer (Super Admin) — a different
 *    person — confirms with her own reason and code. The request is only marked approved: nothing is paid (no `paid` row), the
 *    screen says so, and REAL_MONEY_ENABLED stays false.
 *  · Marketing: L. Moreau (Marketing) writes a promotion draft and submits it; she cannot review her own work; K. Osei (Compliance)
 *    ticks the checklist and approves with a reason + 2FA — the version is approved and the promotion is live, with its key terms
 *    derived from the programme.
 * Blocked states
 *  · A promotion whose copy says "risk-free" is flagged: the reviewer sees the blocking finding, Approve stays disabled, changes
 *    are requested with a reason and the author sees why.
 *  · A request whose affiliate has an open fraud case cannot be approved (pre-check), Marketing can read payouts but not decide
 *    them, Support has no access to Affiliate Management, nothing offers to edit a balance / pay out, and no screen scrolls
 *    sideways at 390 px.
 */
import { expect, test, type Page } from '@playwright/test';

import { admin, adminCode, adminSignIn, API, createPlayer, json, psql, bearer, type DemoAdmin } from './integration/_journey';

const rand = () => Math.random().toString(36).slice(2, 8);

async function confirmDialog(page: Page, a: DemoAdmin, reason: string, button: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason (required)').fill(reason);
  await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** A fresh affiliate with KYC level 2 and one open payout request of 64.50 DEMO credits. Returns the request reference. */
async function payoutFixture(request: Parameters<typeof createPlayer>[0], opts: { openFraudCase?: boolean } = {}) {
  const player = await createPlayer(request, 'growth', { kyc: 'level_2' });
  const me = await request.get(`${API}/referrals/me`, { headers: bearer(player.token) });
  expect(me.status()).toBe(200);
  const reference = psql(`select 'PO-' || nextval('referral_payout_ref_seq')`);
  psql(
    `insert into referral_payout_requests (id, reference, user_id, amount, status, kyc_level_at_request, two_factor_method, terms_version, idempotency_key, is_demo, created_at, updated_at)
     values (gen_random_uuid(), '${reference}', '${player.userId}', 64.50, 'requested', 'level_2', 'totp', '2026-12-01.1', 'e2e-${rand()}', true, now() at time zone 'utc', now() at time zone 'utc')`,
  );
  if (opts.openFraudCase) {
    // an invited player + a review-severity flag: the database opens the review case
    const kid = await createPlayer(request, 'growthkid');
    psql(
      `insert into referrals (id, referrer_user_id, referred_user_id, code, created_at, updated_at, status, is_demo)
       select gen_random_uuid(), '${player.userId}', '${kid.userId}', c.code, now() at time zone 'utc', now() at time zone 'utc', 'under_review', true
         from referral_codes c where c.user_id = '${player.userId}'`,
    );
    psql(
      `insert into referral_fraud_flags (id, referral_id, referrer_user_id, referred_user_id, rule, severity, status, details, created_at)
       select gen_random_uuid(), r.id, r.referrer_user_id, r.referred_user_id, 'shared_ip', 'review', 'open', '{"sharedIp": true}'::jsonb, now() at time zone 'utc'
         from referrals r where r.referred_user_id = '${kid.userId}'`,
    );
  }
  return { reference, userId: player.userId, handle: player.handle };
}

test.describe('ADMIN › Affiliates', () => {
  test('finance walks the five screens and proposes a payout approval; a different admin confirms it — marked approved, never paid', async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(300_000);
    const marin = admin('a.marin');
    const iyer = admin('s.iyer');
    const fixture = await payoutFixture(request);
    await adminSignIn(page, marin);

    // sidebar: Affiliate Management is open (not "Soon") and lists the five screens
    await page.goto('/admin/affiliates');
    await expect(page.getByRole('heading', { name: /^Affiliates/, level: 1 })).toBeVisible();
    await expect(page.getByText(/Standard programme/).first()).toBeVisible();
    await expect(page.getByText(/Media-partner plans .* not offered/)).toBeVisible();
    await expect(page.getByText(/DEMO credits/).first()).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Affiliate Management sections' });

    await tabs.getByRole('link', { name: /^Referral statistics/ }).click();
    await expect(page.getByRole('heading', { name: /^Referral statistics/, level: 1 })).toBeVisible();
    await expect(page.getByText(/Excluded from commission/)).toBeVisible();

    await tabs.getByRole('link', { name: /^Commissions/ }).click();
    await expect(page.getByRole('heading', { name: /^Commissions/, level: 1 })).toBeVisible();
    await expect(page.getByText(/fees × 20%, rounded down/).first()).toBeVisible();
    await expect(page.getByText(/read-only|never edited|cannot be edited/i).first()).toBeVisible();

    await tabs.getByRole('link', { name: /^Fraud detection/ }).click();
    await expect(page.getByRole('heading', { name: /^Fraud detection/, level: 1 })).toBeVisible();
    await expect(page.getByText(/nobody can switch (one )?off here|not an admin setting/i).first()).toBeVisible();

    // ── payouts: the request of the fixture affiliate ─────────────────────────────────────────
    await tabs.getByRole('link', { name: /^Payouts/ }).click();
    await expect(page.getByRole('heading', { name: /^Payouts/, level: 1 })).toBeVisible();
    await expect(page.getByText(/execution is disabled in this DEMO build/).first()).toBeVisible();
    await expect(page.getByText('REAL_MONEY_ENABLED=false').first()).toBeVisible();
    await page.getByRole('radio', { name: 'To decide' }).click();
    const row = page.getByRole('row').filter({ hasText: fixture.reference });
    await row.first().click();
    const panel = page.getByRole('region', { name: `Decision for ${fixture.reference}` });
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Account not suspended')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Propose approval' })).toBeEnabled();
    await panel.getByRole('button', { name: 'Propose approval' }).click();
    await expect(page.getByRole('dialog').getByText(/DIFFERENT admin/)).toBeVisible();
    await confirmDialog(page, marin, 'KYC level 2 verified, no open case, amount above the minimum', 'Send proposal');

    // the proposer cannot confirm her own proposal
    await expect(panel.getByText(/You proposed this — a different admin must confirm it/)).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Confirm/ })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Withdraw my proposal' })).toBeVisible();
    // exactly one pending four-eyes row exists for the request
    const approvalId = psql(
      `select id from admin_approvals where target_type = 'referral_payout' and target_id = (select id::text from referral_payout_requests where reference = '${fixture.reference}') and status = 'pending'`,
    );
    expect(approvalId).not.toBe('');

    // ── a DIFFERENT admin confirms ────────────────────────────────────────────────────────────
    const ctx = await browser.newContext();
    const page2 = await ctx.newPage();
    await adminSignIn(page2, iyer);
    await page2.goto('/admin/affiliates/payouts');
    await page2.getByRole('radio', { name: 'Approved' }).waitFor();
    await page2.getByRole('radio', { name: 'To decide' }).click();
    await page2.getByRole('row').filter({ hasText: fixture.reference }).first().click();
    const panel2 = page2.getByRole('region', { name: `Decision for ${fixture.reference}` });
    await expect(panel2.getByText(/KYC level 2 verified/)).toBeVisible();
    await panel2.getByRole('button', { name: 'Confirm approval' }).click();
    await confirmDialog(page2, iyer, 'Second check done: terms, KYC and pre-checks confirmed', 'Confirm');

    // marked approved — and nothing was paid
    await page2.getByRole('radio', { name: 'Approved' }).click();
    const done = page2.getByRole('row').filter({ hasText: fixture.reference }).first();
    await expect(done).toContainText('Approved · not executed');
    await done.click();
    await expect(page2.getByText(/Approved — and nothing was paid/)).toBeVisible();
    expect(psql(`select status from referral_payout_requests where reference = '${fixture.reference}'`)).toBe('approved');
    expect(psql(`select count(*) from referral_payout_requests where reference = '${fixture.reference}' and status = 'paid'`)).toBe('0');
    expect(
      psql(`select count(*) from audit_logs where action in ('affiliates.payout.proposed', 'affiliates.payout.approved') and target_id = (select id::text from referral_payout_requests where reference = '${fixture.reference}')`),
    ).toBe('2');
    const health = await json<{ realMoneyEnabled: boolean }>(await request.get(`${API}/health`));
    expect(health.realMoneyEnabled).toBe(false);
    await ctx.close();
  });

  test('blocked: an open fraud case stops an approval, Marketing cannot decide, Support has no access, no screen can pay out or edit a balance', async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const marin = admin('a.marin');
    const moreau = admin('l.moreau');
    const duarte = admin('r.duarte');
    const blocked = await payoutFixture(request, { openFraudCase: true });

    // Finance: the pre-check "No open fraud case" fails, approval is disabled, rejection stays possible
    await adminSignIn(page, marin);
    await page.goto('/admin/affiliates/payouts');
    await page.getByRole('radio', { name: 'To decide' }).click();
    await page.getByRole('row').filter({ hasText: blocked.reference }).first().click();
    const panel = page.getByRole('region', { name: `Decision for ${blocked.reference}` });
    await expect(panel.getByText(/No open fraud case — 1 open/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Propose approval' })).toBeDisabled();
    await expect(panel.getByText(/Approval is blocked until every pre-check passes/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Propose rejection' })).toBeEnabled();
    // nothing on any Affiliate screen offers to pay out, credit, adjust or choose
    for (const path of ['/admin/affiliates', '/admin/affiliates/statistics', '/admin/affiliates/commissions', '/admin/affiliates/payouts', '/admin/affiliates/fraud']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      for (const text of [/Pay out now/i, /Send payout/i, /Execute payout/i, /Adjust balance/i, /Add credits/i, /Edit commission/i]) {
        await expect(page.getByText(text)).toHaveCount(0);
      }
    }
    // the fraud case of the fixture: a review-severity case can be dismissed, nothing edits the rule engine
    await page.goto('/admin/affiliates/fraud');
    await expect(page.getByText(/nobody can switch (one )?off here|not an admin setting/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Disable rule|Change threshold/i })).toHaveCount(0);

    // Marketing: can read payouts, cannot decide them
    const ctx = await browser.newContext();
    const page2 = await ctx.newPage();
    await adminSignIn(page2, moreau);
    await page2.goto('/admin/affiliates/payouts');
    await page2.getByRole('radio', { name: 'To decide' }).click();
    await page2.getByRole('row').first().click();
    await expect(page2.getByText(/can read payout requests but cannot decide them/)).toBeVisible();
    await expect(page2.getByRole('button', { name: /Propose (approval|rejection)/ })).toHaveCount(0);
    await ctx.close();

    // Support: no access to Affiliate Management at all
    const ctx2 = await browser.newContext();
    const page3 = await ctx2.newPage();
    await adminSignIn(page3, duarte);
    await page3.goto('/admin/affiliates');
    await expect(page3.getByText(/permission|No access/i).first()).toBeVisible();
    await expect(page3.getByRole('table', { name: 'Affiliates' })).toHaveCount(0);
    await ctx2.close();
  });

  test('no screen scrolls sideways at 390 px (affiliates and marketing)', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await adminSignIn(page, admin('s.iyer'));
    const paths = [
      '/admin/affiliates',
      '/admin/affiliates/statistics',
      '/admin/affiliates/commissions',
      '/admin/affiliates/payouts',
      '/admin/affiliates/fraud',
      '/admin/marketing/banners',
      '/admin/marketing/promotions',
      '/admin/marketing/announcements',
      '/admin/marketing/notifications',
      '/admin/marketing/referral-campaigns',
      '/admin/marketing/cms',
      '/admin/marketing/items/new?kind=promotion',
    ];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await noOverflow(page), `${path} scrolls sideways`).toBe(true);
    }
  });
});

test.describe('ADMIN › Marketing', () => {
  test('marketing drafts a promotion; its author cannot review it; compliance approves with a reason + 2FA — versioned, terms from the programme', async ({
    browser,
    page,
  }) => {
    test.setTimeout(300_000);
    const moreau = admin('l.moreau');
    const osei = admin('k.osei');
    await adminSignIn(page, moreau);

    await page.goto('/admin/marketing');
    await expect(page).toHaveURL(/\/admin\/marketing\/banners$/);
    const tabs = page.getByRole('navigation', { name: 'Marketing sections' });
    for (const [name, heading] of [
      ['Promotions', /^Promotions/],
      ['Announcements', /^Announcements/],
      ['Notifications', /^Notifications/],
      ['Referral campaigns', /^Referral campaigns/],
      ['CMS', /^CMS/],
    ] as const) {
      await tabs.getByRole('link', { name: new RegExp(`^${name}`) }).click();
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    }
    // notifications: marketing needs the player's opt-in (never pre-ticked); email and push are not connected
    await tabs.getByRole('link', { name: /^Notifications/ }).click();
    await expect(page.getByText(/opt-in/i).first()).toBeVisible();
    await expect(page.getByText(/not connected/i).first()).toBeVisible();

    // ── a promotion draft ─────────────────────────────────────────────────────────────────────
    const headline = `December cashback ${rand()}`;
    await page.goto('/admin/marketing/promotions');
    await page.getByRole('link', { name: 'New promotion' }).click();
    await expect(page).toHaveURL(/\/admin\/marketing\/items\/new\?kind=promotion$/);
    // the key terms are derived from the programme: there is no field to type an amount, wagering or expiry
    await expect(page.getByLabel(/^(Wagering|Expiry|Amount|Eligibility)/i)).toHaveCount(0);
    await page.getByLabel('Headline').fill(headline);
    await page.getByLabel('Body').fill('10% of your net DEMO losses of the week come back as DEMO credits.');
    await expect(page.getByText(/Terms apply/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Create draft', exact: true }).first().click();
    const create = page.getByRole('dialog');
    await create.getByLabel('Reason (required)').fill('First draft for the December campaign');
    await create.getByRole('button', { name: 'Create draft', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/marketing\/items\/[0-9a-f-]{36}$/);
    const itemId = page.url().split('/').pop()!;
    // an item is named by its programme; the headline is the player-facing copy shown in the preview
    await expect(page.getByRole('heading', { name: /PR-\d{4} · Weekly cashback/, level: 1 })).toBeVisible();
    await expect(page.getByText(headline).first()).toBeVisible();
    await expect(page.getByText('Draft').first()).toBeVisible();

    // submit for compliance review
    await page.getByRole('button', { name: 'Submit for compliance review' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason (required)').fill('Ready for review: terms come from the Weekly cashback programme');
    await dialog.getByRole('button', { name: 'Submit for review', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('In review').first()).toBeVisible();
    // the author cannot review her own work; the version is read-only
    await expect(page.getByText(/You authored this version|different (compliance )?admin|compliance review permission/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save draft|Save as v/ })).toHaveCount(0);

    // ── compliance approves (a different admin, with the checklist, a reason and 2FA) ─────────
    const ctx = await browser.newContext();
    const page2 = await ctx.newPage();
    await adminSignIn(page2, osei);
    await page2.goto(`/admin/marketing/items/${itemId}`);
    await expect(page2.getByRole('heading', { name: /PR-\d{4} · Weekly cashback/, level: 1 })).toBeVisible();
    await expect(page2.getByText(headline).first()).toBeVisible();
    await expect(page2.getByText('Automated checks')).toBeVisible();
    await expect(page2.getByText('Amount').first()).toBeVisible(); // the programme's key terms in the preview
    await expect(page2.getByText('Wagering').first()).toBeVisible();
    await expect(page2.getByText('Expiry').first()).toBeVisible();
    const approve = page2.getByRole('button', { name: 'Approve', exact: true });
    await expect(approve).toBeDisabled(); // the checklist is not ticked yet
    for (const box of await page2.getByRole('group', { name: /Checklist/ }).getByRole('checkbox').all()) await box.check();
    await expect(approve).toBeEnabled();
    await approve.click();
    await confirmDialog(page2, osei, 'Terms, dates and audience checked', 'Approve');
    await expect(page2.getByText('Live').first()).toBeVisible();
    expect(psql(`select status from marketing_versions where item_id = '${itemId}' and version = 1`)).toBe('approved');
    expect(psql(`select live_version from marketing_items where id = '${itemId}'`)).toBe('1');
    expect(psql(`select count(*) from audit_logs where target_id = '${itemId}' and action in ('marketing.created', 'marketing.submitted', 'marketing.approved')`)).toBe('3');
    // approved content is immutable: editing it creates version 2 (the version in force stays in force)
    await page.reload();
    await page.getByLabel('Headline').fill(`${headline} (v2)`);
    await expect(page.getByRole('button', { name: 'Save as v2' })).toBeVisible();
    await ctx.close();
  });

  test('blocked: copy that says "risk-free" is flagged — approval stays disabled, changes are requested with a reason and the author sees why', async ({
    browser,
    page,
  }) => {
    test.setTimeout(300_000);
    const moreau = admin('l.moreau');
    const osei = admin('k.osei');
    await adminSignIn(page, moreau);
    const headline = `Risk-free week ${rand()}`;
    await page.goto('/admin/marketing/items/new?kind=promotion');
    await page.getByLabel('Headline').fill(headline);
    await page.getByLabel('Body').fill('A risk-free week: guaranteed cashback on every wager.');
    await page.getByRole('button', { name: 'Create draft', exact: true }).first().click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason (required)').fill('Draft with copy that compliance will not accept');
    await dialog.getByRole('button', { name: 'Create draft', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/marketing\/items\/[0-9a-f-]{36}$/);
    const itemId = page.url().split('/').pop()!;
    // the automated checks already flag it for the author
    await expect(page.getByText(/blocking/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Submit for compliance review' }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/blocking finding/)).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Submitting to get the reviewer’s decision');
    await dialog.getByRole('button', { name: 'Submit for review', exact: true }).click();
    await expect(dialog).toBeHidden();

    const ctx = await browser.newContext();
    const page2 = await ctx.newPage();
    await adminSignIn(page2, osei);
    await page2.goto(`/admin/marketing/items/${itemId}`);
    await expect(page2.getByText(/Prohibited|risk-free/i).first()).toBeVisible();
    for (const box of await page2.getByRole('group', { name: /Checklist/ }).getByRole('checkbox').all()) await box.check();
    await expect(page2.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(page2.getByText(/Approve stays disabled while \d+ blocking finding/)).toBeVisible();
    // the API refuses it too: nothing is approved
    expect(psql(`select status from marketing_versions where item_id = '${itemId}' and version = 1`)).toBe('in_review');
    await page2.getByRole('button', { name: 'Request changes', exact: true }).click();
    dialog = page2.getByRole('dialog');
    await dialog.getByLabel('Reason (required)').fill('Remove “risk-free” and “guaranteed”: no win can be promised');
    await dialog.getByRole('button', { name: 'Request changes', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(psql(`select status from marketing_versions where item_id = '${itemId}' and version = 1`)).toBe('changes_requested');
    await ctx.close();

    // the author sees why, and the next save creates a NEW version
    await page.reload();
    await expect(page.getByText(/Changes requested by K\. Osei/)).toBeVisible();
    await expect(page.getByText(/no win can be promised/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save as v2' })).toBeVisible();
  });
});
