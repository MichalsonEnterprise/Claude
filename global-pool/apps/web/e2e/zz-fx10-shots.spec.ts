/** TEMPORARY (fx10): screenshots of every page the fx10 round changed. Deleted after the run. */
import { expect, test, type Page } from '@playwright/test';

import { admin, adminSignIn, adminToken, API, createPlayer, psql, bearer, presetAgeGate, signIn } from './integration/_journey';

const OUT = 'test-results/visual/fx10';
const rand = () => Math.random().toString(36).slice(2, 8);

async function fixture(request: Parameters<typeof createPlayer>[0], opts: { fraud?: boolean } = {}) {
  const player = await createPlayer(request, 'shots', { kyc: 'level_2' });
  await request.get(`${API}/referrals/me`, { headers: bearer(player.token) });
  const reference = psql(`select 'PO-' || nextval('referral_payout_ref_seq')`);
  psql(
    `insert into referral_payout_requests (id, reference, user_id, amount, status, kyc_level_at_request, two_factor_method, terms_version, idempotency_key, is_demo, created_at, updated_at)
     values (gen_random_uuid(), '${reference}', '${player.userId}', 64.50, 'requested', 'level_2', 'totp', '2026-12-01.1', 'e2e-${rand()}', true, now() at time zone 'utc', now() at time zone 'utc')`,
  );
  if (opts.fraud) {
    const kid = await createPlayer(request, 'shotskid');
    psql(`insert into referrals (id, referrer_user_id, referred_user_id, code, created_at, updated_at, status, is_demo) select gen_random_uuid(), '${player.userId}', '${kid.userId}', c.code, now() at time zone 'utc', now() at time zone 'utc', 'under_review', true from referral_codes c where c.user_id = '${player.userId}'`);
    psql(`insert into referral_fraud_flags (id, referral_id, referrer_user_id, referred_user_id, rule, severity, status, details, created_at) select gen_random_uuid(), r.id, r.referrer_user_id, r.referred_user_id, 'shared_ip', 'review', 'open', '{"sharedIp": true}'::jsonb, now() at time zone 'utc' from referrals r where r.referred_user_id = '${kid.userId}'`);
  }
  return { reference, userId: player.userId, handle: player.handle };
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });

for (const [label, vw] of [['1440', { width: 1440, height: 1000 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`fx10 shots ${label}`, async ({ browser, request }) => {
    test.setTimeout(600_000);
    const fx = await fixture(request, { fraud: true });
    const ctx = await browser.newContext({ viewport: vw });
    const page = await ctx.newPage();
    const moreau = admin('l.moreau');
    const osei = admin('k.osei');
    const marin = admin('a.marin');

    // ── Marketing admin: affiliates menu, fraud, announcements, notifications ──
    await adminSignIn(page, moreau);
    await page.goto('/admin/affiliates');
    await page.getByRole('searchbox', { name: /Search affiliates/ }).fill(fx.handle);
    await page.waitForTimeout(800);
    await shot(page, `affiliates-list-${label}`);
    // suspend it so the "lift" menu shows the missing-release note
    await page.getByRole('button', { name: `Actions for @${fx.handle}` }).click();
    await page.getByRole('menuitem', { name: 'Suspend' }).click();
    await shot(page, `affiliates-suspend-dialog-${label}`);
    const d = page.getByRole('dialog');
    await d.getByLabel('Reason (required)').fill('Prohibited marketing claims found on the page');
    await d.getByRole('button', { name: 'Suspend', exact: true }).click();
    await expect(d).toBeHidden();
    await page.getByRole('button', { name: `Actions for @${fx.handle}` }).click();
    await page.waitForTimeout(300);
    await shot(page, `affiliates-menu-marketing-${label}`);
    await page.keyboard.press('Escape');

    await page.goto('/admin/affiliates/fraud');
    await page.waitForLoadState('networkidle');
    await shot(page, `fraud-nothing-selected-${label}`);
    await page.getByRole('row').filter({ hasText: fx.handle }).first().click();
    await expect(page.getByTestId('dismiss-missing')).toBeVisible();
    await page.getByTestId('dismiss-missing').scrollIntoViewIfNeeded();
    await shot(page, `fraud-case-marketing-${label}`);

    await page.goto('/admin/marketing/announcements');
    await page.waitForLoadState('networkidle');
    await shot(page, `announcements-${label}`);
    await page.goto('/admin/marketing/notifications');
    await page.waitForLoadState('networkidle');
    await shot(page, `notifications-marketing-${label}`);
    await page.goto('/admin/marketing/items/new?kind=announcement');
    await page.waitForLoadState('networkidle');
    await shot(page, `announcement-form-${label}`);

    // ── Compliance: affiliate menu with Approve, notification audience in full, fraud dismiss ──
    const ctx2 = await browser.newContext({ viewport: vw });
    const page2 = await ctx2.newPage();
    await adminSignIn(page2, osei);
    await page2.goto('/admin/affiliates');
    await page2.getByRole('searchbox', { name: /Search affiliates/ }).fill(fx.handle);
    await page2.waitForTimeout(800);
    await page2.getByRole('button', { name: `Actions for @${fx.handle}` }).click();
    await page2.waitForTimeout(300);
    await shot(page2, `affiliates-menu-compliance-${label}`);
    await page2.getByRole('menuitem', { name: 'Approve (lift the suspension)' }).click();
    await shot(page2, `affiliates-lift-dialog-${label}`);
    await page2.keyboard.press('Escape');
    await page2.goto('/admin/affiliates/fraud');
    await page2.getByRole('row').filter({ hasText: fx.handle }).first().click();
    await expect(page2.getByRole('button', { name: /Dismiss with reason/ })).toBeVisible();
    await page2.getByRole('button', { name: /Dismiss with reason/ }).scrollIntoViewIfNeeded();
    await shot(page2, `fraud-case-compliance-${label}`);
    await page2.goto('/admin/marketing/notifications');
    await page2.waitForLoadState('networkidle');
    await shot(page2, `notifications-compliance-${label}`);
    await ctx2.close();

    // ── Finance: payouts, reject dialog ──
    const ctx3 = await browser.newContext({ viewport: vw });
    const page3 = await ctx3.newPage();
    await adminSignIn(page3, marin);
    await page3.goto('/admin/affiliates/payouts');
    await page3.waitForLoadState('networkidle');
    await shot(page3, `payouts-nothing-selected-${label}`);
    await page3.getByRole('radio', { name: 'To decide' }).click();
    await page3.getByRole('row').filter({ hasText: fx.reference }).first().click();
    const panel = page3.getByRole('region', { name: `Decision for ${fx.reference}` });
    await panel.scrollIntoViewIfNeeded();
    await shot(page3, `payouts-selected-${label}`);
    await panel.getByRole('button', { name: 'Propose rejection' }).click();
    await shot(page3, `payouts-reject-dialog-empty-${label}`);
    const dlg = page3.getByRole('dialog');
    await dlg.getByTestId('reject-category').click();
    await page3.getByRole('option', { name: 'Affiliate review open' }).click();
    await shot(page3, `payouts-reject-dialog-chosen-${label}`);
    await page3.keyboard.press('Escape');
    await page3.goto('/admin/affiliates/commissions');
    await page3.waitForLoadState('networkidle');
    await shot(page3, `commissions-${label}`);
    await ctx3.close();

    // ── Marketing: drafts through the API, then the item workspace (policy rows, who receives it, copy check) ──
    const tok = await adminToken(request, moreau);
    const mk = async (kind: string, content: Record<string, unknown>) => {
      const res = await request.post(`${API}/admin/marketing/items`, { headers: bearer(tok), data: { kind, content, reason: 'Draft for the visual check' } });
      expect(res.status(), await res.text()).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    const baseC = { showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms' };
    const annId = await mk('announcement', { type: 'maintenance', title: `Scheduled maintenance ${rand()}`, message: 'Deposits and withdrawals are queued for up to 30 minutes. Balances are safe.', statusHref: '/status', schedule: { startsAt: null, endsAt: null }, channels: { siteBanner: true, inApp: true } });
    const infoId = await mk('announcement', { type: 'info', title: `New DEMO tournament ${rand()}`, message: 'A new DEMO leaderboard opens next week. DEMO credits only.', statusHref: null, schedule: { startsAt: null, endsAt: null }, channels: { siteBanner: false, inApp: true } });
    const notifId = await mk('notification', { name: `Campaign ${rand()}`, category: 'marketing', title: 'New DEMO promotion', body: 'Take a look at this weeks DEMO promotion. DEMO credits only.', ctaLabel: 'Open', ctaHref: '/promotions', audience: 'members', sendAt: null, ...baseC });
    for (const [nm, id] of [['announcement-maintenance', annId], ['announcement-info', infoId], ['notification-campaign', notifId]] as const) {
      await page.goto(`/admin/marketing/items/${id}`);
      await page.waitForLoadState('networkidle');
      await shot(page, `workspace-${nm}-${label}`);
    }
    await page.goto('/admin/marketing');
    await page.waitForLoadState('networkidle');
    await shot(page, `marketing-overview-${label}`);
    await page.goto('/admin/marketing/audience');
    await page.waitForLoadState('networkidle');
    await shot(page, `audience-${label}`);
    await page.goto('/admin/marketing/consent');
    await page.waitForLoadState('networkidle');
    await shot(page, `consent-${label}`);
    await ctx.close();
  });
}


for (const [label, vw] of [['1440', { width: 1440, height: 1000 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`fx10 player shots ${label}`, async ({ browser, request }) => {
    test.setTimeout(300_000);
    const player = await createPlayer(request, 'shotsp', { kyc: 'level_2' });
    await request.get(`${API}/referrals/me`, { headers: bearer(player.token) });
    const ctx = await browser.newContext({ viewport: vw });
    await presetAgeGate(ctx);
    const page = await ctx.newPage();
    await signIn(page, player);
    for (const [nm, path] of [['payouts', '/account/referrals/payouts'], ['affiliates', '/affiliates'], ['invited', '/account/referrals/invited']] as const) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await shot(page, `player-${nm}-${label}`);
    }
    await ctx.close();
  });
}
