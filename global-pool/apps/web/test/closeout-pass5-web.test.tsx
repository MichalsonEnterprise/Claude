/**
 * Close-out pass 5 (web): P5-COPY-a no rendered text on a restricted page claims withdrawals / funds are available while a
 * withdrawals hold is listed (balance hint, region body, self-excluded support card, shell region banner, status error),
 * and P5-CRAWL the QA crawler's credential file + by-design-page policy. Each test failed on the code before its fix.
 */
import path from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  AccountStatusError,
  availableHint,
  RestrictedView,
  type RestrictedVariant,
} from '@/components/auth/restricted';
import { restrictedBannerBody } from '@/components/account/dashboard/overview';
import { regulatoryCopy, type RegulatoryKind } from '@/components/compliance/regulatory-copy';
import { AppShellFrame } from '@/components/shell/app-shell';
import type * as ShellOverridesModule from '@/components/shell/shell-overrides';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AccountStatus, WalletBalances } from '@/lib/api/auth';
import { ApiRequestError } from '@/lib/api/client';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

import {
  adminsFilePath,
  classifyByDesign,
  countProblems,
  DEFAULT_ADMINS_FILE,
  isSpecimenRoute,
  parsePreviewFlag,
  PREVIEW_ROUTES,
  SPECIMEN_ERROR_KINDS,
} from '../scripts/lib/crawler-policy.mjs';

// ShellOverride is spied on (effects never run in a server render) so the test can read what the page tells the shell.
const shellOverrideProps: Record<string, unknown>[] = [];
vi.mock('@/components/shell/shell-overrides', async (orig) => ({
  ...(await orig<typeof ShellOverridesModule>()),
  ShellOverride: (props: Record<string, unknown>) => {
    shellOverrideProps.push(props);
    return null;
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/restricted/region',
  useSearchParams: () => new URLSearchParams(),
}));

const MEMBER: AuthContextValue = {
  mode: 'mock',
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};

function render(node: React.ReactNode): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity, retry: false } },
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={MEMBER}>
        <TooltipProvider>{node}</TooltipProvider>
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

/** Everything a visitor reads or hears: text nodes plus aria-label / title / alt attributes. Tags are dropped. */
const pageText = (html: string) => {
  const attrs = [...html.matchAll(/\s(?:aria-label|title|alt)="([^"]*)"/g)].map((m) => m[1]);
  return decode([html.replace(/<[^>]+>/g, ' '), ...attrs].join(' | '));
};

/** A disabled control is the page saying "not available" — not a claim; it is checked separately below. */
const withoutDisabledButtons = (html: string) =>
  html.replace(/<button\b[^>]*\bdisabled\b[^>]*>[\s\S]*?<\/button>/g, ' ');

/**
 * Statements that say money is withdrawable / funds are unaffected. None may be rendered while a withdrawals hold is
 * listed. (The hold's own wording — "Withdrawals are on hold", "Your balance stays in your account" — matches none.)
 */
const AVAILABLE_CLAIMS: [string, RegExp][] = [
  ['usable for withdrawals', /usable for withdrawals/i],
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
  ['withdraw up to', /withdraw · up to/i],
];

const GATE: Record<RestrictedVariant, AccountStatus['gate']> = {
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
  coolingOff?: boolean;
}

const status = (variant: RestrictedVariant, f: Flags): AccountStatus => {
  const suspended = f.suspended || variant === 'suspended';
  return {
    gate: GATE[variant],
    onboarded: true,
    status: suspended ? 'suspended' : 'active',
    restrictions: [
      ...(suspended
        ? [{ type: 'account_suspended' as const, since: SINCE, reference: 'SUS-1' }]
        : []),
      ...(f.held
        ? [{ type: 'withdrawals_frozen' as const, since: SINCE, reference: 'FRZ-1' }]
        : []),
      ...(f.depositsBlocked
        ? [{ type: 'deposits_blocked' as const, since: SINCE, reference: 'DEP-1' }]
        : []),
      ...(f.gamingBlocked
        ? [{ type: 'gaming_blocked' as const, since: SINCE, reference: 'GAM-1' }]
        : []),
    ],
    paused: {
      gaming: Boolean(f.gamingBlocked) || suspended || variant !== 'under-review',
      deposits: Boolean(f.depositsBlocked) || suspended || variant !== 'under-review',
      withdrawals: f.held,
    },
    selfExclusion:
      variant === 'self-excluded'
        ? {
            active: true,
            startsAt: SINCE,
            endsAt: f.coolingOff ? '2026-12-05T16:45:00Z' : '2027-11-27T16:45:00Z',
            kind: f.coolingOff ? 'cooling_off' : 'self_exclusion',
          }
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
};

const BALANCES: WalletBalances = {
  available: '120.000000',
  locked: '10.000000',
  pending: '0.000000',
  owed: '5.000000',
  total: '135.000000',
};

const VARIANTS: RestrictedVariant[] = ['suspended', 'under-review', 'self-excluded', 'region'];
/** Withdrawals frozen alone and combined with every other restriction a page can list. */
const HELD_COMBINATIONS: [string, Omit<Flags, 'held'>][] = [
  ['alone', {}],
  ['+ deposits_blocked', { depositsBlocked: true }],
  ['+ gaming_blocked', { gamingBlocked: true }],
  ['+ account_suspended', { suspended: true }],
  [
    '+ deposits_blocked + gaming_blocked + account_suspended',
    { depositsBlocked: true, gamingBlocked: true, suspended: true },
  ],
  ['+ break (cooling-off)', { coolingOff: true }],
];

// ── P5-COPY-a ────────────────────────────────────────────────────────────────────────────────────

describe('P5-COPY-a the claim detector', () => {
  it('matches the sentences the review found next to a hold, and not the hold’s own wording', () => {
    const bad = [
      'Usable for withdrawals now',
      'Your account and funds are not affected.',
      'Our support team can also help you withdraw or close your account; they can’t end your break early.',
      'Withdrawals and your balance are not affected.',
      'You can still view your account and withdraw funds.',
      'You can still view your account, withdraw your funds, change your limits and contact support.',
      'Withdraw your balance at any time',
      'Your money is safe and you can still take it out.',
    ];
    for (const s of bad)
      expect(
        AVAILABLE_CLAIMS.some(([, re]) => re.test(s)),
        s,
      ).toBe(true);
    const ok = [
      'Withdrawals are on hold',
      'Your balance stays in your account, but withdrawals are on hold — see below.',
      'A compliance hold applies to withdrawals. Your balance stays in your account — support can explain what’s needed.',
      'Support can close it — we never keep your balance.',
      'This only affects what you see here — your balance doesn’t change.',
    ];
    for (const s of ok)
      expect(
        AVAILABLE_CLAIMS.filter(([, re]) => re.test(s)).map(([n]) => n),
        s,
      ).toEqual([]);
  });
});

describe('P5-COPY-a rendered restricted pages while withdrawals are frozen', () => {
  for (const variant of VARIANTS)
    for (const [name, extra] of HELD_COMBINATIONS) {
      if (extra.coolingOff && variant !== 'self-excluded') continue;
      it(`${variant} · withdrawals frozen ${name}`, () => {
        const st = status(variant, { held: true, ...extra });
        for (const balances of [BALANCES, null]) {
          const html = render(<RestrictedView variant={variant} status={st} balances={balances} />);
          const text = pageText(withoutDisabledButtons(html));
          for (const [label, re] of AVAILABLE_CLAIMS)
            expect(text, `${label} · ${String(re)}`).not.toMatch(re);
          // the hold itself is stated, listed as paused and never offered as a working link
          expect(text).toMatch(
            /withdrawals (are )?on hold|compliance hold applies to withdrawals/i,
          );
          expect(html).toMatch(/Withdrawals<\/p>/);
          expect(html).not.toMatch(/<a\b[^>]*href="\/wallet(\/withdraw)?"/);
          // every withdraw control left on the page is a disabled button — no link says "withdraw"
          for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g))
            expect(decode(m[1]!.replace(/<[^>]+>/g, ' ')), m[0]).not.toMatch(/withdraw/i);
          expect(html).toMatch(
            /<button\b[^>]*\bdisabled\b[^>]*>[\s\S]*?Withdraw[\s\S]*?<\/button>/,
          );
          if (balances) expect(text).toContain('Available');
          if (balances) expect(text).toContain(availableHint(true));
        }
      });
    }

  it('the self-excluded support card explains the hold instead of offering to "help you withdraw"', () => {
    const held = render(
      <RestrictedView
        variant="self-excluded"
        status={status('self-excluded', { held: true })}
        balances={BALANCES}
      />,
    );
    const heldText = pageText(held);
    expect(heldText).toContain('Need to talk to someone now?');
    // verify3 truth#2: no support team that "explains the hold" — the page says plainly that nobody reads the contact form
    expect(heldText).toContain('nobody reads the contact form');
    expect(heldText).not.toMatch(/explain the hold|support team|help you withdraw/i);
    const open = pageText(
      render(
        <RestrictedView
          variant="self-excluded"
          status={status('self-excluded', { held: false })}
          balances={BALANCES}
        />,
      ),
    );
    expect(open).toContain('nobody reads the contact form');
    expect(open).not.toMatch(/support team|can also help you withdraw/i);
  });

  it('the region body keeps "funds are not affected" only while nothing holds withdrawals', () => {
    const open = pageText(
      render(
        <RestrictedView
          variant="region"
          status={status('region', { held: false })}
          balances={null}
        />,
      ),
    );
    expect(open).toContain('Your account and funds are not affected.');
    const held = pageText(
      render(
        <RestrictedView
          variant="region"
          status={status('region', { held: true })}
          balances={null}
        />,
      ),
    );
    expect(held).not.toMatch(/funds are not affected/i);
    expect(held).toContain('Your balance stays in your account, but withdrawals are on hold');
  });

  it('the balance card hint says "Usable for withdrawals now" only without a hold', () => {
    expect(availableHint(false)).toBe('Usable for withdrawals now');
    expect(availableHint(true)).toBe('Withdrawals are on hold');
    for (const variant of VARIANTS) {
      const open = pageText(
        render(
          <RestrictedView
            variant={variant}
            status={status(variant, { held: false })}
            balances={BALANCES}
          />,
        ),
      );
      expect(open, variant).toContain('Usable for withdrawals now');
      expect(open, variant).not.toContain('Withdrawals are on hold');
    }
  });

  it('without a hold the pages still say what is true (the held-only wording is not leaked)', () => {
    for (const variant of VARIANTS) {
      const html = render(
        <RestrictedView
          variant={variant}
          status={status(variant, { held: false })}
          balances={BALANCES}
        />,
      );
      expect(pageText(html), variant).not.toMatch(
        /withdrawals are on hold|compliance hold applies/i,
      );
      expect(html, variant).toMatch(/<a\b[^>]*href="\/wallet"/);
    }
  });

  it('the region page tells the shell about the hold (banner: Contact support, not "withdraw funds")', () => {
    for (const held of [true, false]) {
      shellOverrideProps.length = 0;
      render(
        <RestrictedView variant="region" status={status('region', { held })} balances={null} />,
      );
      expect(shellOverrideProps).toHaveLength(1);
      expect(shellOverrideProps[0]).toMatchObject({
        restricted: true,
        regionName: 'United States',
        withdrawalsPaused: held,
      });
    }
  });
});

describe('P5-COPY-a the shell region banner', () => {
  const banner = (withdrawalsPaused?: boolean) =>
    render(
      <AppShellFrame
        auth="member"
        member={{
          handle: '@fresh',
          initials: 'FR',
          available: null,
          notifications: 0,
          activeEntries: 0,
          demo: true,
        }}
        pathname="/restricted/region"
        onSignIn={() => undefined}
        onSignUp={() => undefined}
        onSignOut={() => undefined}
        poolAmount={null}
        restricted
        regionName="United States"
        withdrawalsPaused={withdrawalsPaused}
      >
        <p>page</p>
      </AppShellFrame>,
    );

  it('with a hold: names the hold, offers Contact support and no Withdraw funds', () => {
    const html = banner(true);
    const text = pageText(html);
    expect(text).toContain('not available in your region (United States)');
    expect(text).toContain('Withdrawals are on hold');
    expect(text).not.toMatch(/withdraw funds/i);
    expect(text).not.toMatch(/and withdraw/i);
    expect(html).toMatch(/<a\b[^>]*href="\/support"[^>]*>Contact support</);
  });

  it('without a hold: unchanged (view your account and withdraw funds)', () => {
    for (const html of [banner(false), banner(undefined)]) {
      const text = pageText(html);
      expect(text).toContain('You can still view your account and withdraw funds.');
      expect(html).toMatch(/<a\b[^>]*href="\/wallet"[^>]*>Withdraw funds</);
      expect(text).not.toContain('Withdrawals are on hold');
    }
  });
});

describe('P5-COPY-a the dashboard restricted banner (USR-01)', () => {
  it('promises "withdraw your funds" only while no withdrawals hold applies', () => {
    for (const country of ['United States', null]) {
      const open = restrictedBannerBody(country, false);
      expect(open).toContain(
        'You can still view your account, withdraw your funds, change your limits',
      );
      expect(open).not.toContain('Withdrawals are on hold');
      const held = restrictedBannerBody(country, true);
      for (const [label, re] of AVAILABLE_CLAIMS) expect(held, label).not.toMatch(re);
      expect(held).toContain('Withdrawals are on hold — support can explain what’s needed.');
      expect(held).toContain('Entries you already hold stay in their round.');
      // the region wording is unchanged by the hold
      for (const body of [open, held])
        expect(body.includes('paused in your region.')).toBe(country !== null);
    }
  });
});

describe('P5-COPY-a the account-status error', () => {
  it('does not say whether withdrawals are available — the status is what could not be read', () => {
    for (const err of [
      new Error('boom'),
      new ApiRequestError(
        500,
        '/auth/account-status',
        'boom',
        'INTERNAL',
        'req-1',
        undefined,
        undefined,
      ),
    ]) {
      const text = pageText(render(<AccountStatusError error={err} onRetry={() => undefined} />));
      expect(text).toContain('your account status');
      expect(text).not.toMatch(/not affected|unaffected/i);
      for (const [label, re] of AVAILABLE_CLAIMS) expect(text, label).not.toMatch(re);
      expect(text).toContain('your balance doesn’t change');
    }
  });
});

describe('P5-COPY-a ERR-05 regulatoryCopy composed from withdrawalsPaused', () => {
  const KINDS: RegulatoryKind[] = ['region', 'licence', 'self_excluded', 'cooling_off'];
  const all = (kind: RegulatoryKind, withdrawalsPaused: boolean, countryName: string | null) => {
    const c = regulatoryCopy(kind, {
      signedIn: true,
      endsAt: null,
      countryName,
      withdrawalsPaused,
    });
    return [
      c.title,
      c.body,
      ...c.stillWorks.flatMap((i) => [i.title, i.body]),
      ...c.paused.flatMap((i) => [i.title, i.body]),
      ...c.actions.map((a) => a.label),
      c.note ?? '',
    ].join(' | ');
  };
  for (const kind of KINDS)
    for (const country of ['Italy', null])
      it(`${kind}${country ? '' : ' (no country)'}: nothing says funds / withdrawals are available while a hold applies`, () => {
        const held = decode(all(kind, true, country));
        for (const [label, re] of AVAILABLE_CLAIMS) expect(held, label).not.toMatch(re);
        expect(held).not.toMatch(/not affected/i);
        expect(held).toMatch(/Withdrawals \| A compliance hold applies to withdrawals/);
      });

  it('region: "Your account and funds are not affected" is said only without a hold', () => {
    for (const countryName of ['Italy', null]) {
      expect(regulatoryCopy('region', { countryName }).body).toMatch(
        /Your account and funds are not affected\.$/,
      );
      expect(regulatoryCopy('region', { countryName, withdrawalsPaused: false }).body).toMatch(
        /Your account and funds are not affected\.$/,
      );
      const held = regulatoryCopy('region', { countryName, withdrawalsPaused: true }).body;
      expect(held).not.toMatch(/not affected/i);
      expect(held).toMatch(/Your balance stays in your account\.$/);
      expect(held).not.toMatch(/withdraw/i);
    }
  });

  it('licence: withdrawals only among what still works without a hold', () => {
    const open = regulatoryCopy('licence');
    expect(open.stillWorks.map((i) => i.title)).toContain('Your account, history and withdrawals');
    expect(open.paused.map((i) => i.title)).not.toContain('Withdrawals');
    const held = regulatoryCopy('licence', { withdrawalsPaused: true });
    expect(held.stillWorks.map((i) => i.title).join()).not.toMatch(/withdraw/i);
    expect(held.paused.map((i) => i.title)).toContain('Withdrawals');
  });
});

// ── P5-CRAWL ─────────────────────────────────────────────────────────────────────────────────────

describe('P5-CRAWL the crawler’s admin credential file', () => {
  it('defaults to the shared demo-admins.json and honours E2E_ADMINS_FILE (like e2e/integration/_journey.ts)', () => {
    expect(DEFAULT_ADMINS_FILE.replaceAll('\\', '/')).toMatch(
      /apps\/api\/\.dev\/demo-admins\.json$/,
    );
    expect(adminsFilePath({})).toBe(DEFAULT_ADMINS_FILE);
    expect(adminsFilePath({ E2E_ADMINS_FILE: '' })).toBe(DEFAULT_ADMINS_FILE);
    expect(adminsFilePath({ E2E_ADMINS_FILE: '   ' })).toBe(DEFAULT_ADMINS_FILE);
    expect(
      adminsFilePath({ E2E_ADMINS_FILE: '/tmp/gp-web/demo-admins.json' }).replaceAll('\\', '/'),
    ).toBe('/tmp/gp-web/demo-admins.json');
    // a relative path is resolved against the working directory, not the script's folder
    expect(adminsFilePath({ E2E_ADMINS_FILE: 'creds/demo-admins.json' })).toBe(
      path.resolve(process.cwd(), 'creds/demo-admins.json'),
    );
  });
});

describe('P5-CRAWL by-design pages', () => {
  const visit = (over: Record<string, unknown>) => ({
    role: 'guest',
    width: 1440,
    url: '/auth-preview',
    status: 404,
    pageErrors: [],
    consoleErrors: [],
    overflowPx: 0,
    skeletonStuck: false,
    errorStates: [{ kind: 'not-found', text: 'Page not found' }],
    network: [
      { status: 404, method: 'GET', url: 'http://localhost:3312/auth-preview', type: 'document' },
    ],
    ...over,
  });

  it('reads the state-preview flag the way the build does (NEXT_PUBLIC_STATE_PREVIEW / STATE_PREVIEW)', () => {
    expect(parsePreviewFlag({})).toBe(false);
    expect(parsePreviewFlag({ NEXT_PUBLIC_STATE_PREVIEW: 'true' })).toBe(true);
    expect(parsePreviewFlag({ STATE_PREVIEW: 'true' })).toBe(true);
    expect(parsePreviewFlag({ STATE_PREVIEW: 'false', NEXT_PUBLIC_STATE_PREVIEW: 'true' })).toBe(
      false,
    );
    expect(parsePreviewFlag({ STATE_PREVIEW: 'TRUE' })).toBe(false);
    expect(PREVIEW_ROUTES).toEqual(['/auth-preview', '/compliance-preview']);
  });

  it('a preview page that 404s is expected only while the preview flag is off', () => {
    for (const url of PREVIEW_ROUTES) {
      const v = visit({
        url,
        network: [{ status: 404, method: 'GET', url: `http://localhost:3312${url}` }],
      });
      const off = classifyByDesign(v, { previewEnabled: false, base: 'http://localhost:3312' });
      expect(off.ignoreStatus).toBe(true);
      expect(off.ignoreErrorKinds).toEqual(['not-found']);
      expect(off.ignoreNet(v.network[0] as never)).toBe(true);
      // flag on: the page must exist — every check stays strict
      const on = classifyByDesign(v, { previewEnabled: true, base: 'http://localhost:3312' });
      expect(on.ignoreStatus).toBe(false);
      expect(on.ignoreErrorKinds).toEqual([]);
      expect(on.ignoreNet(v.network[0] as never)).toBe(false);
    }
  });

  it('only the document 404 of a preview page is excused — a 500, a failing API call or another 404 is not', () => {
    const v = visit({});
    const c = classifyByDesign(v, { previewEnabled: false, base: 'http://localhost:3312' });
    expect(c.ignoreStatus).toBe(true);
    expect(
      c.ignoreNet({
        status: 404,
        method: 'GET',
        url: 'http://localhost:3312/auth-preview',
      } as never),
    ).toBe(true);
    expect(
      c.ignoreNet({ status: 404, method: 'GET', url: 'http://localhost:3312/other.js' } as never),
    ).toBe(false);
    expect(
      c.ignoreNet({
        status: 500,
        method: 'GET',
        url: 'http://localhost:3312/auth-preview',
      } as never),
    ).toBe(false);
    expect(
      c.ignoreNet({
        status: 500,
        method: 'GET',
        url: 'http://localhost:4312/pool/rounds/current',
      } as never),
    ).toBe(false);
    // a preview page that answers 500 (not 404) is a defect even with the flag off
    const broken = classifyByDesign(visit({ status: 500 }), {
      previewEnabled: false,
      base: 'http://localhost:3312',
    });
    expect(broken.ignoreStatus).toBe(false);
    expect(broken.ignoreErrorKinds).toEqual([]);
  });

  it('real pages are never excused', () => {
    for (const url of [
      '/',
      '/wallet',
      '/pool',
      '/restricted/region',
      '/admin',
      '/auth-previews',
      '/preview',
    ]) {
      const c = classifyByDesign(visit({ url, status: 404 }), {
        previewEnabled: false,
        base: 'http://localhost:3312',
      });
      expect(c.ignoreStatus, url).toBe(false);
      expect(c.ignoreErrorKinds, url).toEqual([]);
      expect(c.ignoreSkeleton, url).toBe(false);
    }
  });

  it('/design-system routes are specimens: ERR-02 text and the skeleton gallery are expected, nothing else is', () => {
    expect(isSpecimenRoute('/design-system')).toBe(true);
    expect(isSpecimenRoute('/design-system/shell')).toBe(true);
    expect(isSpecimenRoute('/design-systems')).toBe(false);
    expect(isSpecimenRoute('/pool/design-system')).toBe(false);
    expect([...SPECIMEN_ERROR_KINDS].sort()).toEqual([
      'could-not-be-loaded',
      'couldnt-load',
      'something-went-wrong',
    ]);
    const c = classifyByDesign(visit({ url: '/design-system', status: 200 }), {
      previewEnabled: false,
      base: 'http://localhost:3312',
    });
    expect(c.ignoreSkeleton).toBe(true);
    expect([...c.ignoreErrorKinds].sort()).toEqual([...SPECIMEN_ERROR_KINDS].sort());
    // a crashed page, a not-found page, a missing module and an HTTP error are still defects
    for (const kind of ['client-exception', 'not-found', 'module-not-built'])
      expect(c.ignoreErrorKinds).not.toContain(kind);
    expect(c.ignoreStatus).toBe(false);
    expect(
      c.ignoreNet({
        status: 404,
        method: 'GET',
        url: 'http://localhost:3312/design-system/x.js',
      } as never),
    ).toBe(false);
  });
});

describe('P5-CRAWL the exit code', () => {
  const none = {
    visits: 0,
    apiFailures: [],
    pageErrorKinds: 0,
    consoleErrorKinds: 0,
    deadLinkTargets: 0,
  };

  it('API failures marked expected for the identity are listed but never counted — a clean run exits 0', () => {
    expect(countProblems(none)).toBe(0);
    expect(
      countProblems({
        ...none,
        // a never-onboarded player on the games pages, a finance admin on a compliance page
        apiFailures: [{ expected: true }, { expected: true }, { expected: true }],
      }),
    ).toBe(0);
  });

  it('everything else still counts', () => {
    expect(countProblems({ ...none, visits: 1 })).toBe(1);
    expect(countProblems({ ...none, apiFailures: [{ expected: false }] })).toBe(1);
    expect(countProblems({ ...none, apiFailures: [{}] })).toBe(1);
    expect(countProblems({ ...none, apiFailures: [{ expected: true }, { expected: false }] })).toBe(
      1,
    );
    expect(
      countProblems({ ...none, pageErrorKinds: 2, consoleErrorKinds: 1, deadLinkTargets: 3 }),
    ).toBe(6);
  });
});
