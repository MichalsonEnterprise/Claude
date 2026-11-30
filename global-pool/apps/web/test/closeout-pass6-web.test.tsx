/**
 * Close-out pass 6 (web) — P6-GEO: every restricted-region surface (the PUB-21 interstitial on /games · /pool ·
 * /promotions · /wallet/deposit, the ERR-05 callers, the shell region banner that pool-hub / game-layout feed through
 * ShellOverride, the lobby's restricted variant) is composed from the account's withdrawals state — no hold = the
 * original wording, a hold = "Withdrawals are on hold" + Contact support, an unread status = no promise at all — and
 * P6-BAL: the dashboard balances card and the RG finance empty state say "withdrawable now" / "never blocked" only
 * without a hold. Every test here failed on the code before its fix (hard-coded "withdraw funds" / "Withdrawals stay
 * open" / "funds are not affected" next to a frozen account).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { composition } from '@/components/account/dashboard/balances';
import { BalancesSection } from '@/components/account/dashboard/balances';
import { ComplianceGate, gateView } from '@/components/compliance/compliance-gate';
import { RegionUnavailablePage } from '@/components/compliance/geo-block';
import { CompliancePreview } from '@/components/compliance/gate-pages';
import {
  regionBannerText,
  regulatoryCopy,
  REGULATORY_KINDS,
  withdrawalsNoClaim,
  type RegulatoryKind,
} from '@/components/compliance/regulatory-copy';
import {
  RegulatoryGuard,
  RegulatoryNotice,
  RegulatoryState,
} from '@/components/compliance/regulatory-state';
import { mockGeoDecision } from '@/components/compliance/use-geo';
import {
  byWithdrawals,
  useWithdrawalsState,
  withdrawalsContext,
  withdrawalsStateOf,
  type WithdrawalsState,
} from '@/components/compliance/withdrawals-state';
import { FaqSection } from '@/components/home/faq';
import { HeroSection } from '@/components/home/hero';
import {
  homeWithdrawalsState,
  HomeViewProvider,
  type HomeView,
} from '@/components/home/home-context';
import { HistoryWithdrawals } from '@/components/rg-history/finance';
import { AppShell } from '@/components/shell/app-shell';
import { TooltipProvider } from '@/components/ui/tooltip';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { ApiRequestError } from '@/lib/api/client';
import { complianceKeys } from '@/lib/api/compliance';
import type { BalancesView } from '@/lib/api/account';
import { mockPoolSnapshot } from '@/lib/data/mock-home';
import { prefetchHome } from '@/lib/data/queries';
import { type HomeScenario } from '@/lib/data/types';
import { AuthContext } from '@/lib/auth/context';
import { AuthUiContext, type AuthUiValue } from '@/lib/auth/ui-context';
import type { AuthContextValue } from '@/lib/auth/types';
import type { ShellOverrides } from '@/components/shell/shell-overrides';
import type * as ShellOverridesModule from '@/components/shell/shell-overrides';

// ── mocks ────────────────────────────────────────────────────────────────────────────────────────

const nav = vi.hoisted(() => ({ path: '/games' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(),
}));

/** What `<ShellOverride restricted regionName=… />` of pool-hub / game-layout sets (they never pass the hold). */
const shell = vi.hoisted((): { overrides: ShellOverrides } => ({ overrides: {} }));
vi.mock('@/components/shell/shell-overrides', async (orig) => ({
  ...(await orig<typeof ShellOverridesModule>()),
  useShellOverrides: (): ShellOverrides => shell.overrides,
}));

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────

const SINCE = '2026-11-28T09:00:00.000Z';
const OPEN: AccountStatus = {
  gate: 'region',
  onboarded: true,
  status: 'active',
  restrictions: [],
  paused: { gaming: true, deposits: true, withdrawals: false },
  selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
  region: {
    current: { code: 'US', name: 'United States', permitted: false },
    declared: null,
    permitted: false,
  },
  isDemo: true,
};
/** A withdrawals freeze on an account that is also in a restricted region. */
const HELD: AccountStatus = {
  ...OPEN,
  restrictions: [{ type: 'withdrawals_frozen', since: SINCE, reference: 'FRZ-P6' }],
  paused: { gaming: true, deposits: true, withdrawals: true },
};

const GUEST: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};
const MEMBER: AuthContextValue = {
  ...GUEST,
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
  profile: { onboardingRequired: false } as never,
  syncing: false,
};
const AUTH_UI: AuthUiValue = {
  dialog: null,
  openDialog: () => undefined,
  setView: () => undefined,
  closeDialog: () => undefined,
  expired: null,
  showExpired: () => undefined,
};

/** The four ways a visitor can stand: a guest, and a member whose status says open / held / has not been read. */
const VISITORS: {
  name: string;
  auth: AuthContextValue;
  status: AccountStatus | null;
  state: WithdrawalsState;
}[] = [
  { name: 'guest', auth: GUEST, status: null, state: 'open' },
  { name: 'member · no hold', auth: MEMBER, status: OPEN, state: 'open' },
  { name: 'member · withdrawals frozen', auth: MEMBER, status: HELD, state: 'held' },
  { name: 'member · status not read', auth: MEMBER, status: null, state: 'unknown' },
];

function render(
  node: React.ReactNode,
  v: { auth: AuthContextValue; status: AccountStatus | null },
  seed?: (qc: QueryClient) => void,
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  });
  if (v.status) qc.setQueryData(authKeys.accountStatus, v.status);
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={v.auth}>
        <AuthUiContext.Provider value={AUTH_UI}>
          <TooltipProvider>{node}</TooltipProvider>
        </AuthUiContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const decode = (s: string) =>
  s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
/** Everything a visitor reads or hears: text nodes plus aria-label / title / alt attributes. */
const pageText = (html: string) => {
  const attrs = [...html.matchAll(/\s(?:aria-label|title|alt)="([^"]*)"/g)].map((m) => m[1]);
  return decode([html.replace(/<[^>]+>/g, ' '), ...attrs].join(' | '));
};
const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]);
const linkTexts = (html: string) =>
  [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)].map((m) =>
    decode(m[1]!.replace(/<[^>]+>/g, ' ')),
  );

/**
 * Statements that say money is withdrawable / funds are unaffected (the pass-5 list, plus the region interstitial's own
 * sentences). None may be rendered while a withdrawals hold applies or the account status has not been read.
 */
const CLAIMS: [string, RegExp][] = [
  ['usable for withdrawals', /usable for withdrawals/i],
  ['withdrawable now', /withdrawable now/i],
  ['funds not affected', /funds are not affected|funds (stay|remain) (available|unaffected)/i],
  ['help you withdraw', /help you withdraw/i],
  [
    'withdrawals not affected / open / available',
    /withdrawals?( and your balance)? (are|is|stay|stays|remain|keep working|keeps working) (not affected|unaffected|open|available|working)/i,
  ],
  ['take it out', /you can still take it out/i],
  ['withdraw at any time', /withdraw (your (available )?balance )?at any time/i],
  ['withdraw your balance', /withdraw your (available )?balance/i],
  ['withdraw funds', /\bwithdraw (your )?funds\b/i],
  ['can be withdrawn', /\b(can|may) be withdrawn\b/i],
  ['whitelisted address', /whitelisted address/i],
  ['withdraw first', /withdraw (first|everything first)/i],
  ['withdrawals stay open', /withdrawals stay open/i],
  ['and withdraw', /\band withdraw\b/i],
  ['log in to withdraw', /log in to withdraw|sign in to withdraw/i],
  ['never blocked', /never blocked/i],
];
const claimsIn = (text: string) => CLAIMS.filter(([, re]) => re.test(text)).map(([n]) => n);

// ── the claim detector ───────────────────────────────────────────────────────────────────────────

describe('P6-GEO the claim detector', () => {
  it('matches the sentences the review found on the region interstitial, and not the hold’s own wording', () => {
    const bad = [
      'You can still view your account and withdraw funds.',
      'Your account and funds are not affected.',
      'Withdrawals stay open in every region where the law allows.',
      'Withdraw your balance',
      'To your whitelisted address — security checks apply as usual.',
      'Usable for entries and withdrawable now',
      'Log in to withdraw',
    ];
    for (const s of bad) expect(claimsIn(s), s).not.toEqual([]);
    const ok = [
      'Withdrawals are on hold — support can explain what’s needed.',
      'Your balance stays in your account.',
      'A compliance hold applies to withdrawals. Your balance stays in your account — support can explain what’s needed.',
      'You can still view your account.',
      'Contact support',
    ];
    for (const s of ok) expect(claimsIn(s), s).toEqual([]);
  });
});

// ── P6-GEO · PUB-21 interstitial on every gated route ────────────────────────────────────────────

/**
 * The gated routes. `/wallet/deposit` is read through its query string (the `?ref=DP-…` tracker stays open): the server
 * render never runs the probe that reports it, so the test path carries a query — what the probe reports in a browser.
 */
const ROUTES: [string, string][] = [
  ['/games', '/games'],
  ['/pool', '/pool'],
  ['/promotions', '/promotions'],
  ['/wallet/deposit', '/wallet/deposit?probe=1'],
];

function gate(path: string, v: (typeof VISITORS)[number]): string {
  nav.path = path;
  return render(
    <ComplianceGate>
      <p>the page</p>
    </ComplianceGate>,
    v,
    (qc) => qc.setQueryData(complianceKeys.location(null), mockGeoDecision('US')),
  );
}

describe('P6-GEO the PUB-21 interstitial is composed from the withdrawals state', () => {
  it('every gated route shows the interstitial instead of the page for a restricted location', () => {
    for (const [route, path] of ROUTES) {
      const html = gate(path, VISITORS[0]!);
      expect(html, route).toContain('data-gate="geo-block"');
      expect(html, route).not.toContain('the page');
    }
    // the same decision from the pure gate rule (`/wallet/deposit` with an empty query string = a NEW deposit)
    for (const [route] of ROUTES)
      expect(
        gateView({
          pathname: route,
          search: '',
          geo: { status: 'success', permitted: false },
          auth: 'member',
          ageConfirmed: true,
          underAge: false,
        }),
        route,
      ).toBe('geo');
  });

  for (const [route, path] of ROUTES)
    describe(route, () => {
      it('guest: the original wording — log in to withdraw, withdrawals stay open, funds not affected', () => {
        const html = gate(path, VISITORS[0]!);
        const text = pageText(html);
        expect(text).toContain('You can still view your account and withdraw funds.');
        expect(text).toContain('Your account and funds are not affected.');
        expect(text).toContain('Log in to withdraw');
        expect(text).toContain('Withdrawals stay open in every region where the law allows.');
        expect(text).not.toMatch(/on hold/i);
        expect(html).not.toContain('data-testid="geo-withdrawals-hold"');
      });

      it('member without a hold: unchanged — Withdraw funds link, "What you can still do" lists withdrawing', () => {
        const html = gate(path, VISITORS[1]!);
        const text = pageText(html);
        expect(text).toContain('You can still view your account and withdraw funds.');
        expect(text).toContain('Your account and funds are not affected.');
        expect(text).toContain('Withdraw your balance');
        expect(text).toContain('Withdrawals stay open in every region where the law allows.');
        expect(hrefs(html)).toContain('/wallet/withdraw');
        expect(linkTexts(html).some((t) => t === 'Withdraw funds')).toBe(true);
        expect(text).not.toMatch(/on hold/i);
      });

      it('member with a withdrawals freeze: says the hold, offers Contact support, claims nothing', () => {
        const html = gate(path, VISITORS[2]!);
        const text = pageText(html);
        expect(claimsIn(text)).toEqual([]);
        expect(text).toContain('Withdrawals are on hold');
        expect(html).toContain('data-testid="geo-withdrawals-hold"');
        expect(text).toContain('A compliance hold applies to withdrawals');
        expect(text).toContain('Your balance stays in your account.');
        // the alert, the body and the sticky mobile caption all name the hold; no link or button leads to withdrawing
        expect(text).toContain('You can still view your account. Withdrawals are on hold');
        expect(hrefs(html)).not.toContain('/wallet/withdraw');
        expect(linkTexts(html).some((t) => /withdraw/i.test(t) && !/on hold/i.test(t))).toBe(false);
        // Contact support is the primary action (desktop and the sticky mobile bar)
        expect(
          linkTexts(html).filter((t) => t.startsWith('Contact support')).length,
        ).toBeGreaterThanOrEqual(3);
        // history and entries stay reachable
        expect(text).toContain('See your entries and history');
      });

      it('member whose account status has not been read: promises nothing, no Withdraw CTA', () => {
        const html = gate(path, VISITORS[3]!);
        const text = pageText(html);
        expect(claimsIn(text)).toEqual([]);
        expect(text).not.toMatch(/withdraw/i);
        expect(text).toContain('You can still view your account.');
        expect(text).toContain('Your balance stays in your account.');
        expect(hrefs(html)).not.toContain('/wallet/withdraw');
        expect(html).not.toContain('data-testid="geo-withdrawals-hold"');
        expect(linkTexts(html)).toContain('Contact support');
      });
    });

  it('the /region-unavailable page renders the same hold-aware interstitial', () => {
    for (const v of VISITORS) {
      const html = render(
        <RegionUnavailablePage decision={mockGeoDecision('US')} loading={false} error={false} />,
        v,
      );
      const text = pageText(html);
      if (v.state === 'open') expect(text, v.name).toContain('withdraw funds');
      else expect(claimsIn(text), v.name).toEqual([]);
      if (v.state === 'held') expect(text, v.name).toContain('Withdrawals are on hold');
    }
  });

  it('no visitor is shown a bypass hint (the Figma prohibition "please don’t use a VPN" is not one)', () => {
    const BYPASS =
      /(?<!(?:don[’']t|do not|never|not) )\b(?:use|try|connect (?:via|through|with)|switch to) (?:a |an )?(?:vpn|proxy)|change your (?:location|ip)|hide your location|bypass|work ?around/i;
    for (const v of VISITORS) expect(pageText(gate('/games', v)), v.name).not.toMatch(BYPASS);
  });
});

// ── P6-GEO · the other regulatoryCopy callers ────────────────────────────────────────────────────

const GEO_ERR = new ApiRequestError(
  451,
  '/deposits/address',
  'no',
  'GEO_RESTRICTED',
  undefined,
  undefined,
  {
    country: 'US',
  },
);

describe('P6-GEO the ERR-05 module guard, notice and state (deposit-flow, participate-flow, gate pages)', () => {
  const callers: [string, () => React.ReactNode][] = [
    [
      'RegulatoryGuard (deposit address step)',
      () => <RegulatoryGuard error={GEO_ERR}>module error</RegulatoryGuard>,
    ],
    [
      'RegulatoryNotice (participate flow)',
      () => <RegulatoryNotice kind="region" ctx={{ countryName: 'United States' }} />,
    ],
    [
      'RegulatoryState card',
      () => <RegulatoryState kind="region" ctx={{ countryName: 'United States' }} layout="card" />,
    ],
    [
      'RegulatoryState page',
      () => <RegulatoryState kind="region" ctx={{ countryName: 'United States' }} layout="page" />,
    ],
    ['/compliance-preview page', () => <CompliancePreview kind="region" layout="page" />],
    ['/compliance-preview card', () => <CompliancePreview kind="region" layout="card" />],
    ['/compliance-preview notice', () => <CompliancePreview kind="region" layout="notice" />],
  ];

  for (const [name, node] of callers)
    describe(name, () => {
      it('guest and member without a hold keep the original wording', () => {
        for (const v of [VISITORS[0]!, VISITORS[1]!]) {
          const html = render(node(), v);
          expect(pageText(html), v.name).toContain('Your account and funds are not affected.');
          expect(pageText(html), v.name).not.toMatch(/on hold/i);
          // a guest signs in first (a button that opens the dialog); a member goes straight to the withdraw page
          if (v.auth.status === 'guest')
            expect(pageText(html), v.name).toContain('Log in to withdraw');
          else expect(linkTexts(html), v.name).toContain('Withdraw funds');
        }
      });

      it('member with a withdrawals freeze: no claim, the hold is named, Contact support leads', () => {
        const html = render(node(), VISITORS[2]!);
        const text = pageText(html);
        expect(claimsIn(text)).toEqual([]);
        expect(text).not.toMatch(/not affected/i);
        expect(text).toContain('Your balance stays in your account.');
        expect(linkTexts(html)).toContain('Contact support');
        expect(hrefs(html)).not.toContain('/wallet/withdraw');
      });

      it('member whose status has not been read: the neutral wording, no withdraw action', () => {
        const html = render(node(), VISITORS[3]!);
        const text = pageText(html);
        expect(claimsIn(text)).toEqual([]);
        expect(text).not.toMatch(/not affected/i);
        expect(text).toContain('Your balance stays in your account.');
        expect(linkTexts(html)).toContain('Contact support');
        expect(hrefs(html)).not.toContain('/wallet/withdraw');
        // an unread status is not a hold: nothing is listed as paused for it
        expect(text).not.toContain('A compliance hold applies');
      });
    });

  it('a caller that states the hold itself is authoritative (an unread status of ours does not override it)', () => {
    const unread = VISITORS[3]!;
    const clear = pageText(
      render(<RegulatoryNotice kind="region" ctx={{ withdrawalsPaused: false }} />, unread),
    );
    expect(clear).toContain('Your account and funds are not affected.');
    const held = pageText(
      render(<RegulatoryNotice kind="region" ctx={{ withdrawalsPaused: true }} />, VISITORS[1]!),
    );
    expect(claimsIn(held)).toEqual([]);
    expect(held).toContain('Your balance stays in your account.');
  });

  it('every hold-aware kind, for every visitor: nothing claims withdrawals without a known "no hold"', () => {
    const kinds: RegulatoryKind[] = ['region', 'licence', 'self_excluded', 'cooling_off'];
    for (const kind of kinds)
      for (const layout of ['page', 'card'] as const)
        for (const v of VISITORS) {
          const text = pageText(
            render(
              <RegulatoryState
                kind={kind}
                ctx={{ endsAt: '2027-11-27T16:45:00Z' }}
                layout={layout}
              />,
              v,
            ),
          );
          const label = `${kind}/${layout} · ${v.name}`;
          if (v.state === 'open') {
            expect(text, label).not.toMatch(/on hold/i);
          } else {
            // the licence kind's "Your account, history and withdrawals" and every "withdraw" entry are gone
            const claims = claimsIn(text).filter((n) => n !== 'whitelisted address');
            expect(claims, label).toEqual([]);
            expect(text, label).not.toMatch(
              /history and withdrawals|withdraw at any time|never blocked/i,
            );
          }
          if (v.state === 'held') {
            expect(text, label).toContain('A compliance hold applies to withdrawals');
            expect(text, label).toContain('Contact support');
          }
          if (v.state === 'unknown') expect(text, label).not.toContain('A compliance hold applies');
        }
  });

  it('the kinds that never mention withdrawing do not read the account status', () => {
    const html = render(<RegulatoryState kind="kyc_required" layout="card" />, VISITORS[3]!);
    expect(html).toContain('data-regulatory-state="kyc_required"');
  });
});

describe('P6-GEO regulatoryCopy composed from withdrawalsUnknown', () => {
  const KINDS: RegulatoryKind[] = ['region', 'licence', 'self_excluded', 'cooling_off'];
  const flat = (kind: RegulatoryKind, ctx: Parameters<typeof regulatoryCopy>[1]) => {
    const c = regulatoryCopy(kind, ctx);
    return decode(
      [
        c.title,
        c.body,
        ...c.stillWorks.flatMap((i) => [i.title, i.body]),
        ...c.paused.flatMap((i) => [i.title, i.body]),
        ...c.actions.map((a) => a.label),
        c.note ?? '',
      ].join(' | '),
    );
  };

  for (const kind of KINDS)
    for (const country of ['Italy', null])
      it(`${kind}${country ? '' : ' (no country)'}: unknown promises nothing, lists no hold, leads with support`, () => {
        for (const signedIn of [true, false]) {
          const c = regulatoryCopy(kind, {
            signedIn,
            countryName: country,
            withdrawalsUnknown: true,
          });
          const text = flat(kind, { signedIn, countryName: country, withdrawalsUnknown: true });
          expect(
            claimsIn(text).filter((n) => n !== 'whitelisted address'),
            `${signedIn}`,
          ).toEqual([]);
          expect(text).not.toMatch(/not affected/i);
          expect(text).not.toContain('A compliance hold applies');
          expect(c.paused.map((i) => i.title)).not.toContain('Withdrawals');
          if (kind !== 'licence') expect(c.actions[0]).toMatchObject({ role: 'support' });
        }
      });

  it('region: "Your account and funds are not affected" only for a known no-hold; held and unknown share the neutral line', () => {
    for (const countryName of ['Italy', null]) {
      expect(regulatoryCopy('region', { countryName }).body).toMatch(
        /Your account and funds are not affected\.$/,
      );
      expect(regulatoryCopy('region', { countryName, withdrawalsUnknown: false }).body).toMatch(
        /Your account and funds are not affected\.$/,
      );
      for (const ctx of [{ withdrawalsPaused: true }, { withdrawalsUnknown: true }]) {
        const body = regulatoryCopy('region', { countryName, ...ctx }).body;
        expect(body).toMatch(/Your balance stays in your account\.$/);
        expect(body).not.toMatch(/not affected|withdraw/i);
      }
    }
  });

  it('the hold flag wins and the helper reads either flag', () => {
    expect(withdrawalsNoClaim({})).toBe(false);
    expect(withdrawalsNoClaim({ withdrawalsPaused: true })).toBe(true);
    expect(withdrawalsNoClaim({ withdrawalsUnknown: true })).toBe(true);
    expect(withdrawalsContext('open')).toEqual({
      withdrawalsPaused: false,
      withdrawalsUnknown: false,
    });
    expect(withdrawalsContext('held')).toEqual({
      withdrawalsPaused: true,
      withdrawalsUnknown: false,
    });
    expect(withdrawalsContext('unknown')).toEqual({
      withdrawalsPaused: false,
      withdrawalsUnknown: true,
    });
    // held + unknown together (a caller error) still lists the hold
    const both = regulatoryCopy('region', { withdrawalsPaused: true, withdrawalsUnknown: true });
    expect(both.paused.map((i) => i.title)).toContain('Withdrawals');
  });

  it('the guest and no-hold copy of every kind is exactly what it was', () => {
    for (const kind of REGULATORY_KINDS) {
      const base = regulatoryCopy(kind, { signedIn: true });
      expect(
        regulatoryCopy(kind, {
          signedIn: true,
          withdrawalsPaused: false,
          withdrawalsUnknown: false,
        }),
      ).toEqual(base);
    }
    expect(regulatoryCopy('region', { signedIn: false }).actions[0]).toMatchObject({
      role: 'sign_in',
      label: 'Log in to withdraw',
    });
    expect(regulatoryCopy('self_excluded', { signedIn: true }).actions[0]).toMatchObject({
      role: 'withdraw',
      href: '/wallet/withdraw',
    });
  });
});

describe('P6-GEO the withdrawals state helpers', () => {
  it('regionBannerText: the shell banner and the interstitial alert say the same thing', () => {
    expect(regionBannerText('United States', 'open')).toBe(
      'GLOBAL POOL games are not available in your region (United States). You can still view your account and withdraw funds.',
    );
    expect(regionBannerText(null, 'open')).toBe(
      'GLOBAL POOL games are not available in your region. You can still view your account and withdraw funds.',
    );
    expect(regionBannerText('United States', 'held')).toBe(
      'GLOBAL POOL games are not available in your region (United States). You can still view your account. Withdrawals are on hold — support can explain what’s needed.',
    );
    expect(regionBannerText('United States', 'unknown')).toBe(
      'GLOBAL POOL games are not available in your region (United States). You can still view your account.',
    );
    for (const s of ['held', 'unknown'] as const)
      expect(claimsIn(regionBannerText('US', s))).toEqual([]);
  });

  it('is still importable from the wallet module the other screens use', async () => {
    const wallet = await import('@/components/wallet/account-pause');
    expect(wallet.useWithdrawalsState).toBe(useWithdrawalsState);
    expect(wallet.withdrawalsStateOf).toBe(withdrawalsStateOf);
    expect(wallet.byWithdrawals).toBe(byWithdrawals);
  });

  it('homeWithdrawalsState: a guest, the mock source and the dev preview have no account to hold', () => {
    const held = { paused: { gaming: true, deposits: false, withdrawals: true } };
    expect(homeWithdrawalsState({ viewer: 'guest', checkAccount: true, status: held })).toBe(
      'open',
    );
    expect(homeWithdrawalsState({ viewer: 'member', checkAccount: false, status: held })).toBe(
      'open',
    );
    expect(homeWithdrawalsState({ viewer: 'member', checkAccount: true, status: held })).toBe(
      'held',
    );
    expect(homeWithdrawalsState({ viewer: 'member', checkAccount: true, status: undefined })).toBe(
      'unknown',
    );
    expect(
      homeWithdrawalsState({
        viewer: 'member',
        checkAccount: true,
        status: { paused: { gaming: true, deposits: false, withdrawals: false } },
      }),
    ).toBe('open');
  });
});

// ── P6-GEO · the shell region banner (pool-hub / game-layout feed it through ShellOverride) ────────

describe('P6-GEO the shell region banner of pages that do not know the account state', () => {
  const banner = (v: (typeof VISITORS)[number], overrides: ShellOverrides) => {
    shell.overrides = overrides;
    nav.path = '/pool';
    return render(
      <AppShell>
        <p>page</p>
      </AppShell>,
      v,
    );
  };
  // exactly what pool-hub / game-layout set: restricted + a country, never the hold
  const GAME_PAGE = { restricted: true, regionName: 'United States' };

  it('member with a withdrawals freeze: names the hold, Contact support, no "withdraw funds"', () => {
    const html = banner(VISITORS[2]!, GAME_PAGE);
    const text = pageText(html);
    expect(text).toContain('not available in your region (United States)');
    expect(text).toContain('Withdrawals are on hold');
    expect(text).not.toMatch(/withdraw funds|and withdraw/i);
    expect(html).toMatch(/<a\b[^>]*href="\/support"[^>]*>Contact support</);
    expect(html).not.toMatch(/<a\b[^>]*href="\/wallet"[^>]*>Withdraw funds</);
  });

  it('member whose status has not been read: the banner promises nothing', () => {
    const html = banner(VISITORS[3]!, GAME_PAGE);
    const text = pageText(html);
    expect(text).toContain(
      'not available in your region (United States). You can still view your account.',
    );
    expect(text).not.toMatch(/withdraw funds|and withdraw|on hold/i);
    expect(html).toMatch(/<a\b[^>]*href="\/support"[^>]*>Contact support</);
  });

  it('guest and member without a hold: unchanged', () => {
    for (const v of [VISITORS[0]!, VISITORS[1]!]) {
      const html = banner(v, GAME_PAGE);
      expect(pageText(html), v.name).toContain(
        'You can still view your account and withdraw funds.',
      );
      expect(html, v.name).toMatch(/<a\b[^>]*href="\/wallet"[^>]*>Withdraw funds</);
    }
  });

  it('a page that read the status itself is believed in both directions', () => {
    // dashboard / restricted pages pass withdrawalsPaused (true or false): the shell does not second-guess it
    const heldByPage = banner(VISITORS[1]!, { ...GAME_PAGE, withdrawalsPaused: true });
    expect(pageText(heldByPage)).toContain('Withdrawals are on hold');
    const openByPage = banner(VISITORS[3]!, { ...GAME_PAGE, withdrawalsPaused: false });
    expect(pageText(openByPage)).toContain('You can still view your account and withdraw funds.');
  });

  it('no region banner without a restricted override (and the status is not asked for)', () => {
    const html = banner(VISITORS[2]!, {});
    expect(pageText(html)).not.toContain('Not available in your region');
  });
});

// ── P6-GEO · the lobby's restricted-region variant (PUB-01) ─────────────────────────────────────

describe('P6-GEO the lobby restricted variant', () => {
  const scenario: HomeScenario = { round: 'active', region: 'restricted' };
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-27T18:44:30Z') });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  async function lobby(
    withdrawals: WithdrawalsState | undefined,
    viewer: 'guest' | 'member',
    node: React.ReactElement,
  ) {
    const qc = new QueryClient();
    await prefetchHome(qc, scenario);
    const snapshot = mockPoolSnapshot(scenario);
    const view: HomeView = {
      viewer,
      withdrawals,
      restricted: true,
      countryName: 'United States',
      scenario,
      snapshot,
      demoNow: snapshot.serverNow,
      now: new Date(snapshot.serverNow).getTime(),
      myEntries: undefined,
      balance: undefined,
      signIn: () => undefined,
      signUp: () => undefined,
    };
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <HomeViewProvider value={view}>{node}</HomeViewProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  }

  it('hero: "Your funds stay yours — withdraw at any time" only without a hold', async () => {
    for (const [viewer, w] of [
      ['guest', undefined],
      ['guest', 'open'],
      ['member', 'open'],
    ] as const) {
      const text = pageText(await lobby(w, viewer, <HeroSection />));
      expect(text, `${viewer} ${w}`).toContain(
        'withdraw at any time — withdrawals are never blocked',
      );
      expect(text, `${viewer} ${w}`).toContain(
        'You can still sign in to view your account and withdraw your balance.',
      );
      expect(text, `${viewer} ${w}`).toContain(
        viewer === 'member' ? 'Withdraw funds' : 'Sign in to withdraw',
      );
    }
    const held = await lobby('held', 'member', <HeroSection />);
    const heldText = pageText(held);
    expect(claimsIn(heldText)).toEqual([]);
    expect(heldText).toContain('Withdrawals are on hold while we review your account');
    expect(heldText).toContain(
      'You can still sign in to view your account. Withdrawals are on hold',
    );
    expect(linkTexts(held)).toContain('Contact support');
    expect(hrefs(held)).not.toContain('/wallet');
    const unknown = await lobby('unknown', 'member', <HeroSection />);
    const unknownText = pageText(unknown);
    expect(claimsIn(unknownText)).toEqual([]);
    expect(unknownText).not.toMatch(/withdraw/i);
    expect(unknownText).toContain('Your balance stays in your account');
    expect(hrefs(unknown)).not.toContain('/wallet');
  });

  it('FAQ "Why can’t I play from my country?": "withdraw your balance" only without a hold', async () => {
    const open = pageText(await lobby('open', 'member', <FaqSection />));
    expect(open).toContain('You can always sign in, withdraw your balance and close your account.');
    expect(pageText(await lobby(undefined, 'guest', <FaqSection />))).toContain(
      'You can always sign in, withdraw your balance and close your account.',
    );
    const held = pageText(await lobby('held', 'member', <FaqSection />));
    expect(held).not.toContain('withdraw your balance');
    expect(held).toContain(
      'You can always sign in and close your account. Withdrawals are on hold',
    );
    const unknown = pageText(await lobby('unknown', 'member', <FaqSection />));
    expect(unknown).not.toContain('withdraw your balance');
    expect(unknown).toContain('You can always sign in and close your account.');
  });
});

// ── P6-BAL ───────────────────────────────────────────────────────────────────────────────────────

const BALANCES: BalancesView = {
  currency: 'USDT',
  available: '120.000000',
  locked: '10.000000',
  pending: '0.000000',
  owed: '5.000000',
  total: '135.000000',
  breakdown: { lockedWithdrawals: '0', lockedEntries: '10', locked: [], pending: [], owed: [] },
};

describe('P6-BAL the dashboard balances card', () => {
  it('"withdrawable now" only for a status that was read and holds nothing', () => {
    expect(composition(BALANCES, 'available', 'open')).toBe(
      'Usable for entries and withdrawable now',
    );
    expect(composition(BALANCES, 'available', 'held')).toBe('Withdrawals are on hold');
    expect(composition(BALANCES, 'available', 'unknown')).toBe('Usable for entries');
    // the daily limit is a rule, not an availability claim — kept unless a hold makes it moot
    expect(composition(BALANCES, 'available', 'open', '5000.00')).toContain(
      'daily withdrawal limit 5,000.00 USDT',
    );
    expect(composition(BALANCES, 'available', 'unknown', '5000.00')).toBe(
      'Usable for entries · daily withdrawal limit 5,000.00 USDT',
    );
    expect(composition(BALANCES, 'available', 'held', '5000.00')).toBe('Withdrawals are on hold');
    // the other buckets never talk about withdrawing availability
    for (const w of ['open', 'held', 'unknown'] as const)
      for (const p of ['locked', 'pending', 'owed'] as const)
        expect(composition(BALANCES, p, w, '5000.00'), `${p} ${w}`).not.toMatch(/withdrawable/i);
  });

  for (const state of ['open', 'held', 'unknown'] as const)
    it(`rendered card · ${state}`, () => {
      const html = render(
        <BalancesSection
          balances={BALANCES}
          lifetime={undefined}
          withdrawals={state}
          demo
          updatedAt={0}
          isNew={false}
        />,
        VISITORS[1]!,
      );
      const text = pageText(html);
      if (state === 'open') {
        expect(text).toContain('Usable for entries and withdrawable now');
        expect(text).not.toContain('Withdrawals are on hold');
      } else {
        expect(claimsIn(text)).toEqual([]);
        expect(text).not.toMatch(/withdrawable/i);
        if (state === 'held') expect(text).toContain('Withdrawals are on hold');
        else expect(text).toContain('Usable for entries');
      }
    });
});

describe('P6-BAL the RG finance withdrawals empty state', () => {
  /** Renders the page twice: the first pass registers its queries, which are then answered with "no withdrawals yet". */
  function withdrawalsPage(v: (typeof VISITORS)[number]): string {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
    });
    if (v.status) qc.setQueryData(authKeys.accountStatus, v.status);
    const tree = (
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={v.auth}>
          <TooltipProvider>
            <HistoryWithdrawals />
          </TooltipProvider>
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    renderToStaticMarkup(tree);
    for (const q of qc.getQueryCache().getAll())
      if (q.queryKey[0] === 'history' && q.queryKey[1] === 'transactions')
        qc.setQueryData(q.queryKey, { items: [], total: 0, page: 1, pageSize: 10, totalPages: 0 });
    return renderToStaticMarkup(tree);
  }

  it('says RG tools never block withdrawals, and does not read as "withdrawals are available" under a hold', () => {
    nav.path = '/history/finance/withdrawals';
    // a guest sees the sign-in prompt instead of the list (no empty state, so no sentence to claim anything)
    const guest = pageText(withdrawalsPage(VISITORS[0]!));
    expect(guest).toContain('Sign in to see your financial history');
    // (the page subtitle says where withdrawals are sent — "whitelisted addresses" — which is not an availability claim)
    expect(claimsIn(guest).filter((n) => n !== 'whitelisted address')).toEqual([]);
    const open = pageText(withdrawalsPage(VISITORS[1]!));
    expect(open).toContain('No withdrawals yet');
    expect(open).toContain(
      'Withdrawals are sent only to whitelisted addresses and are never blocked by responsible-gaming tools.',
    );
    expect(open).not.toMatch(/on hold/i);
    const held = pageText(withdrawalsPage(VISITORS[2]!));
    expect(held).toContain('No withdrawals yet');
    expect(held).toContain('Responsible-gaming tools never block withdrawals; an account hold can');
    expect(held).toContain('withdrawals are on hold while we review your account');
    expect(held).not.toMatch(/and are never blocked/i);
    const unknown = pageText(withdrawalsPage(VISITORS[3]!));
    expect(unknown).toContain('No withdrawals yet');
    expect(unknown).toContain(
      'Responsible-gaming tools never block withdrawals; an account hold can.',
    );
    expect(unknown).not.toMatch(/on hold while we review|and are never blocked/i);
  });
});
