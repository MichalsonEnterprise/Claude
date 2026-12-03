/**
 * Web close-out pass 5 against a running web (DEV MOCK auth, NEXT_PUBLIC_DATA_SOURCE=api) + API, a fresh DEMO player:
 *  P5-COPY-a  every restricted page (suspended, under review, self-excluded, region) for an account whose withdrawals are
 *             frozen — alone and combined with deposits blocked, gaming blocked and a suspension — says the hold and nothing
 *             on the page (page body, balance card, support card, the shell's region banner) claims withdrawals or funds are
 *             available. The API has no player-side way to freeze withdrawals (that is an audited admin action with MFA), so
 *             the browser is shown the account state such a freeze produces (`page.route` on GET /auth/account-status).
 *
 *   E2E_BASE_URL=http://localhost:3312 E2E_API_URL=http://localhost:4312 E2E_DATABASE_URL=… \
 *     pnpm --filter @gp/web test:e2e -- e2e/web-closeout-pass5.spec.ts
 */
import type { Page } from '@playwright/test';

import { BASE, createPlayer, expect, test } from './integration/_journey';

type Variant = 'suspended' | 'under-review' | 'self-excluded' | 'region';
const GATE: Record<Variant, string> = {
  suspended: 'suspended',
  'under-review': 'under_review',
  'self-excluded': 'self_excluded',
  region: 'region',
};
const SINCE = '2026-11-28T06:10:00Z';

interface Flags {
  held: boolean;
  depositsBlocked?: boolean;
  gamingBlocked?: boolean;
  suspended?: boolean;
}

/** The account-status answer for a withdrawals freeze (+ the other restrictions) on the page's own gate. */
function accountStatus(variant: Variant, f: Flags) {
  const suspended = Boolean(f.suspended) || variant === 'suspended';
  return {
    gate: GATE[variant],
    onboarded: true,
    status: suspended ? 'suspended' : 'active',
    restrictions: [
      ...(suspended ? [{ type: 'account_suspended', since: SINCE, reference: 'SUS-P5' }] : []),
      ...(f.held ? [{ type: 'withdrawals_frozen', since: SINCE, reference: 'FRZ-P5' }] : []),
      ...(f.depositsBlocked
        ? [{ type: 'deposits_blocked', since: SINCE, reference: 'DEP-P5' }]
        : []),
      ...(f.gamingBlocked ? [{ type: 'gaming_blocked', since: SINCE, reference: 'GAM-P5' }] : []),
    ],
    paused: {
      gaming: Boolean(f.gamingBlocked) || suspended || variant !== 'under-review',
      deposits: Boolean(f.depositsBlocked) || suspended || variant !== 'under-review',
      withdrawals: f.held,
    },
    selfExclusion:
      variant === 'self-excluded'
        ? { active: true, startsAt: SINCE, endsAt: '2027-11-27T16:45:00Z', kind: 'self_exclusion' }
        : { active: false, startsAt: null, endsAt: null, kind: null },
    region: {
      current: {
        code: variant === 'region' ? 'US' : 'PT',
        name: variant === 'region' ? 'United States' : 'Portugal',
        permitted: variant !== 'region',
      },
      declared: { code: 'PT', name: 'Portugal', permitted: true },
      permitted: variant !== 'region',
    },
    isDemo: true,
  };
}

/** Statements that say money is withdrawable / funds are unaffected (same list as test/closeout-pass5-web.test.tsx). */
const AVAILABLE_CLAIMS: RegExp[] = [
  /usable for withdrawals/i,
  /funds are not affected|funds (stay|remain) (available|unaffected)/i,
  /help you withdraw/i,
  /withdrawals?( and your balance)? (are|is|stay|stays|remain|keep working|keeps working) (not affected|unaffected|open|available|working)/i,
  /you can still take it out/i,
  /withdraw (your (available )?balance )?at any time/i,
  /withdraw your (available )?balance/i,
  /\bwithdraw (your )?funds\b/i,
  /\b(can|may) be withdrawn\b/i,
  /whitelisted address/i,
  /withdraw (first|everything first)/i,
  /withdraw · up to/i,
];

/** What the visitor reads in <main> and in the shell's alert banners — disabled controls are not claims. */
const pageText = (page: Page) =>
  page.evaluate(() => {
    const parts = [
      document.querySelector('main'),
      ...document.querySelectorAll('[data-slot="alert"]'),
    ].filter((e): e is Element => Boolean(e));
    return parts
      .map((root) => {
        const clone = root.cloneNode(true) as Element;
        clone.querySelectorAll('button:disabled, [disabled]').forEach((e) => e.remove());
        return clone.textContent ?? '';
      })
      .join(' | ')
      .replace(/\s+/g, ' ');
  });

const COMBINATIONS: [string, Omit<Flags, 'held'>][] = [
  ['alone', {}],
  ['+ deposits blocked', { depositsBlocked: true }],
  ['+ gaming blocked + suspended', { gamingBlocked: true, suspended: true }],
];

test.describe('web close-out pass 5', () => {
  test.setTimeout(240_000);

  for (const variant of ['suspended', 'under-review', 'self-excluded', 'region'] as Variant[])
    for (const [name, extra] of COMBINATIONS)
      test(`P5-COPY-a · /restricted/${variant} · withdrawals frozen ${name}: the hold is stated, nothing claims funds are available`, async ({
        page,
        request,
      }) => {
        const p = await createPlayer(request, 'p5copy');
        const body = accountStatus(variant, { held: true, ...extra });
        await page.route('**/auth/account-status', (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', json: body }),
        );
        await page.route('**/auth/new-device-alerts', (r) =>
          r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
        await page.addInitScript((did) => {
          window.localStorage.setItem(
            'gp.devMockSession',
            JSON.stringify({ did, email: null, wallet: null }),
          );
        }, p.did);
        await page.context().addCookies([{ name: 'privy-token', value: p.token, url: BASE }]);
        await page.goto(`/restricted/${variant}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
        // the balance card is loaded (its Available hint is one of the statements under test)
        await expect(page.getByText('Total balance')).toBeVisible();
        await expect(page.locator('dl dt', { hasText: 'Available' })).toBeVisible({
          timeout: 30_000,
        });

        const text = await pageText(page);
        expect(text).toMatch(/withdrawals (are )?on hold|compliance hold applies to withdrawals/i);
        for (const re of AVAILABLE_CLAIMS) expect(text, String(re)).not.toMatch(re);
        await expect(page.locator('dl dt', { hasText: 'Available' })).toContainText(
          'Withdrawals are on hold',
        );
        // no working link to withdraw anywhere in the page body
        await expect(
          page.locator('main a[href="/wallet"], main a[href^="/wallet/withdraw"]'),
        ).toHaveCount(0);
        if (variant === 'region') {
          const banner = page.locator('[data-slot="alert"]', {
            hasText: 'Not available in your region',
          });
          await expect(banner).toBeVisible();
          await expect(banner).toContainText('Withdrawals are on hold');
          await expect(banner.getByRole('link', { name: 'Contact support' })).toBeVisible();
          await expect(banner).not.toContainText(/withdraw funds/i);
        }
      });

  test('P5-COPY-a · without a hold the pages still say what is true (the held-only wording does not leak)', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'p5copyfree');
    const body = accountStatus('region', { held: false });
    await page.route('**/auth/account-status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', json: body }),
    );
    await page.route('**/auth/new-device-alerts', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.addInitScript((did) => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did, email: null, wallet: null }),
      );
    }, p.did);
    await page.context().addCookies([{ name: 'privy-token', value: p.token, url: BASE }]);
    await page.goto('/restricted/region');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
    const main = page.locator('main');
    await expect(main).toContainText('Your account and funds are not affected.');
    await expect(page.locator('dl dt', { hasText: 'Available' })).toContainText(
      'Usable for withdrawals now',
      { timeout: 30_000 },
    );
    await expect(main).not.toContainText(/withdrawals are on hold/i);
    const banner = page.locator('[data-slot="alert"]', { hasText: 'Not available in your region' });
    await expect(banner).toContainText('You can still view your account and withdraw funds.');
  });
  for (const held of [true, false])
    test(`P5-COPY-a · /dashboard restricted banners ${held ? 'with a withdrawals hold name it and offer no Withdraw funds' : 'without a hold still offer Withdraw funds'}`, async ({
      page,
      request,
    }) => {
      const p = await createPlayer(request, 'p5dash');
      const body = accountStatus('region', { held });
      await page.route('**/auth/account-status', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', json: body }),
      );
      await page.route('**/auth/new-device-alerts', (r) =>
        r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.addInitScript((did) => {
        window.localStorage.setItem(
          'gp.devMockSession',
          JSON.stringify({ did, email: null, wallet: null }),
        );
      }, p.did);
      await page.context().addCookies([{ name: 'privy-token', value: p.token, url: BASE }]);
      await page.goto('/dashboard');
      // the dashboard's own banner and the shell's region banner
      const banners = page.locator('[data-slot="alert"]', {
        hasText: /Not available in your region/,
      });
      await expect(banners).toHaveCount(2, { timeout: 60_000 });
      for (const banner of await banners.all()) {
        if (held) {
          await expect(banner).toContainText('Withdrawals are on hold');
          await expect(banner).not.toContainText(/withdraw (your )?funds/i);
          await expect(banner.getByRole('link', { name: /Withdraw funds/ })).toHaveCount(0);
          await expect(banner.getByRole('link', { name: 'Contact support' })).toBeVisible();
        } else {
          await expect(banner).toContainText(/withdraw (your )?funds/i);
          await expect(banner).not.toContainText('Withdrawals are on hold');
          await expect(banner.getByRole('link', { name: 'Withdraw funds' })).toBeVisible();
        }
      }
    });
});
