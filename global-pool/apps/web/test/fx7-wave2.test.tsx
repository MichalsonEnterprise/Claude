/**
 * Wave-2 verify3 fixes (fx7): copy truthfulness of the public / auth / history surfaces and the default-build auth exchange.
 *
 *   truth#1  History → Rewards no longer describes USDT cash rewards that DEMO programmes never create
 *   truth#2  no support desk, chat or response time on the home FAQ and the /restricted pages (+ the welcome bonus line)
 *   truth#3  the home strips: honest caption + shared public-player label in the default build (the real feeds: fx7-wave2-api)
 *   truth#8  account recovery says what works in this build
 *   truth#9  no welcome offer on the always-open auth surfaces for a restricted or under-18 visitor
 *   truth#10 contact form helpers, official channels, maintenance line
 *   truth#11 / privacy#5 the privacy policy: who is recorded, the exact public-boards wording, access / deletion in a DEMO build
 *   truth#13 the weekly reward title names its base
 *   runner#8 the mock auth provider never exchanges a token when the build has no API
 * Each assertion failed on the code before its fix (the old strings are quoted in the tests).
 */
import { VIP_TIERS } from '@gp/shared/vip';
import { money } from '@gp/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { BrandPanel, welcomeOfferAllowed } from '@/components/auth/auth-ui';
import { CompactOffer } from '@/components/auth/auth-dialog';
import { RestrictedView, type RestrictedVariant } from '@/components/auth/restricted';
import { PUBLIC_BOARDS_OFF_NOTE } from '@/components/community/format';
import { mockGeoDecision } from '@/components/compliance/use-geo';
import { ActivitySection, EXAMPLE_FEED_NOTE } from '@/components/home/activity';
import { FaqSection, useFaqs } from '@/components/home/faq';
import { HomeViewProvider, type HomeView } from '@/components/home/home-context';
import { HeroSection } from '@/components/home/hero';
import { MAX_WEEKLY_PERCENT, VipSection } from '@/components/home/programs';
import { DEMO_NO_REPLY_NOTE, DEMO_SUPPORT_NOTE } from '@/components/info/demo-support';
import { ContactForm } from '@/components/info/contact-form';
import { OfficialChannelsPage } from '@/components/info/official-channels';
import { AccountRecoveryPage } from '@/components/info/recovery';
import { legalDoc } from '@/components/legal/legal-docs';
import { PromotionsPage } from '@/components/legal/support-promotions';
import { withdrawalsRowCopy } from '@/components/status/maintenance-page';
import {
  HistoryRewards,
  REWARDS_DEMO_PAGES,
  REWARDS_SCOPE_TEXT,
  RewardsScopeNote,
} from '@/components/rg-history/finance';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AccountStatus } from '@/lib/api/auth';
import { complianceKeys } from '@/lib/api/compliance';
import { AuthContext } from '@/lib/auth/context';
import { requestDevToken } from '@/lib/auth/mock-auth-provider';
import { AuthFlowError, type AuthContextValue } from '@/lib/auth/types';
import { mockPoolSnapshot } from '@/lib/data/mock-home';
import { prefetchHome } from '@/lib/data/queries';
import { DEFAULT_SCENARIO, type HomeScenario } from '@/lib/data/types';

const decode = (s: string) =>
  s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
/** Everything a visitor reads or hears: text nodes plus aria-label / title / alt attributes. */
const pageText = (html: string) => {
  const attrs = [...html.matchAll(/\s(?:aria-label|title|alt)="([^"]*)"/g)].map((m) => m[1]);
  return decode([html.replace(/<[^>]+>/g, ' '), ...attrs].join(' | '));
};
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

function render(node: React.ReactNode, qc = new QueryClient()): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={MEMBER}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

async function renderHome(node: React.ReactElement, overrides: Partial<HomeView> = {}) {
  const scenario: HomeScenario = DEFAULT_SCENARIO;
  const qc = new QueryClient();
  await prefetchHome(qc, scenario);
  const snapshot = mockPoolSnapshot(scenario);
  const view: HomeView = {
    viewer: 'guest',
    restricted: false,
    countryName: 'Portugal',
    scenario,
    snapshot,
    demoNow: snapshot.serverNow,
    now: new Date(snapshot.serverNow).getTime(),
    myEntries: undefined,
    balance: undefined,
    signIn: () => {},
    signUp: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <HomeViewProvider value={view}>{node}</HomeViewProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

// ── truth#1 ───────────────────────────────────────────────────────────────────────────────────────

describe('truth#1 · History → Rewards says what it lists', () => {
  const html = render(<HistoryRewards />);
  const text = pageText(html);

  it('states the scope with real links to the pages that list the DEMO-credit rewards', () => {
    expect(text).toContain(REWARDS_SCOPE_TEXT);
    expect(text).toContain(
      'This page lists USDT ledger rewards and refunds only (test USDT). Daily, VIP, rakeback, cashback, tournament and welcome-bonus rewards are DEMO credits with no cash value',
    );
    for (const p of REWARDS_DEMO_PAGES) expect(html).toContain(`href="${p.href}"`);
    expect(html).toContain('href="/promotions"');
    expect(html).toContain('href="/account/vip/rewards"');
    // "Terms apply" is a link, not plain text
    expect(html).toMatch(/<a[^>]*href="\/promotions\/terms"[^>]*>Terms apply<\/a>/);
  });

  it('no longer claims cash rewards, automatic settlement, wagering before withdrawal or a 0% pool contribution', () => {
    expect(text).not.toMatch(/cash rewards/i);
    expect(text).not.toMatch(/settle to Available automatically/i);
    expect(text).not.toMatch(/must be wagered/i);
    expect(text).not.toMatch(/contribute 0%/i);
    expect(text).not.toContain('VIP rewards, rakeback and cashback appear here');
    expect(text).not.toMatch(/waiting to settle/i);
  });

  it('labels the figures as the USDT ledger, and the scope note renders on its own', () => {
    expect(text).toContain('USDT ledger rewards · lifetime');
    expect(renderToStaticMarkup(<RewardsScopeNote />)).toContain('data-testid="rewards-scope-note"');
  });
});

// ── truth#2 ───────────────────────────────────────────────────────────────────────────────────────

/** A response time, a staffed desk or a review SLA — none may be promised anywhere in this DEMO build. */
const SUPPORT_PROMISES: [string, RegExp][] = [
  ['24/7 support', /live support 24\/7/i],
  ['first reply time', /first reply under|under 2 minutes/i],
  ['live chat answer time', /under 5 min|within 24 h|answers in under/i],
  ['business-day review', /business days/i],
  ['appeal window', /appeal within|within 30 days/i],
  ['48 hour review', /within 48 hours/i],
  ['4 hour review', /usually under 4 hours/i],
  ['chat button', /chat with support/i],
  ['chat query', /chat=1/],
  ['review time added to offers', /plus the review time/i],
];

describe('truth#2 · no support desk, chat or response time that does not exist', () => {
  it('home FAQ: the support card says nobody reads the contact form; no chat button, no times', async () => {
    const html = await renderHome(<FaqSection />);
    const text = pageText(html);
    for (const [name, re] of SUPPORT_PROMISES) expect(text + html, name).not.toMatch(re);
    expect(text).toContain(DEMO_SUPPORT_NOTE);
    expect(text).toContain(
      'DEMO build: nobody reads the contact form, there is no live chat and no review queue — use the status and account pages.',
    );
    expect(html).not.toContain('?chat=1');
    expect(html).toContain('href="/status"');
    expect(html).toContain('href="/contact"');
  });

  it('home FAQ answers (all of them, also the closed items): the withdrawals answer keeps its facts but promises no review time', async () => {
    function AllAnswers() {
      return (
        <>
          {useFaqs().map((f) => (
            <div key={f.id}>{f.a}</div>
          ))}
        </>
      );
    }
    const text = pageText(await renderHome(<AllAnswers />));
    for (const [name, re] of SUPPORT_PROMISES) expect(text, name).not.toMatch(re);
    expect(text).toContain('goes through an AML review');
    expect(text).toContain('no review time is promised');
    expect(text).toContain('GLOBAL POOL charges no withdrawal fee (0.00 USDT)');
  });

  const SINCE = '2026-11-28T06:10:00Z';
  const base: AccountStatus = {
    gate: 'ok',
    onboarded: true,
    status: 'active',
    restrictions: [],
    paused: { gaming: false, deposits: false, withdrawals: false },
    selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null },
    region: {
      current: { code: 'PT', name: 'Portugal', permitted: true },
      declared: { code: 'PT', name: 'Portugal', permitted: true },
      permitted: true,
    },
    isDemo: true,
  };
  const variants: [RestrictedVariant, AccountStatus][] = [
    [
      'suspended',
      {
        ...base,
        gate: 'suspended',
        status: 'suspended',
        restrictions: [{ type: 'account_suspended', since: SINCE, reference: 'SUS-1' }],
        paused: { gaming: true, deposits: true, withdrawals: false },
      },
    ],
    [
      'under-review',
      {
        ...base,
        gate: 'under_review',
        restrictions: [{ type: 'gaming_blocked', since: SINCE, reference: 'GAM-1' }],
        paused: { gaming: true, deposits: false, withdrawals: false },
      },
    ],
    [
      'self-excluded',
      {
        ...base,
        gate: 'self_excluded',
        selfExclusion: {
          active: true,
          startsAt: SINCE,
          endsAt: '2027-11-27T16:45:00Z',
          kind: 'self_exclusion',
        },
        paused: { gaming: true, deposits: true, withdrawals: false },
      },
    ],
    [
      'region',
      {
        ...base,
        gate: 'region',
        paused: { gaming: true, deposits: true, withdrawals: false },
        region: {
          current: { code: 'US', name: 'United States', permitted: false },
          declared: { code: 'PT', name: 'Portugal', permitted: true },
          permitted: false,
        },
      },
    ],
  ];
  for (const [variant, status] of variants) {
    it(`/restricted/${variant}: no response time, review SLA, appeal window or live chat`, () => {
      const text = pageText(render(<RestrictedView variant={variant} status={status} balances={null} />));
      for (const [name, re] of SUPPORT_PROMISES) expect(text, name).not.toMatch(re);
      if (variant !== 'region') expect(text).toContain('nobody reads the contact form');
    });
  }

  it('/restricted/under-review: a welcome bonus is NOT extended during a hold (WelcomeService.sweep expires it at expiresAt)', () => {
    const text = pageText(
      render(<RestrictedView variant="under-review" status={variants[1]![1]} balances={null} />),
    );
    expect(text).toContain(
      'A welcome bonus that is not finished by its expiry time still expires during a hold.',
    );
    expect(text).not.toContain('keep their expiry date');
  });

  it('/restricted/suspended: no appeal process is promised; the steps do not invent a review', () => {
    const text = pageText(
      render(<RestrictedView variant="suspended" status={variants[0]![1]} balances={null} />),
    );
    expect(text).toContain('There is no appeal process in this DEMO build');
    expect(text).toContain('No review time is promised');
    expect(text).toContain(DEMO_NO_REPLY_NOTE);
  });
});

// ── truth#3 (default build: typed fixtures, honestly captioned) ───────────────────────────────────

describe('truth#3 · the home strips in the default (mock) build', () => {
  it('are captioned as typed DEMO fixtures, with no LiveDot and no "Live · settled bets" sentence', async () => {
    const html = await renderHome(<ActivitySection />);
    const text = pageText(html);
    expect(text).toContain(
      'Example activity — typed DEMO fixtures, not real players or results.',
    );
    expect(text).toContain(EXAMPLE_FEED_NOTE);
    expect(html).not.toContain('animate-live-pulse'); // the LiveDot's pulse
    expect(text).not.toMatch(/Live · showing|settled bets and entries|Latest entries[\s\S]{0,40}Live/);
    expect(html).toContain('Demo'); // the DEMO badge stays
  });

  it('print every name through the shared public-player label (no hand-printed @), with "Hidden player" for a hidden one', async () => {
    const html = await renderHome(<ActivitySection />);
    const text = pageText(html);
    expect(text).toContain('@orbit_77');
    expect(text).toContain('Hidden player');
    expect(text).not.toMatch(/>Hidden</); // the old bare "Hidden" label
  });

  it('show game wins in DEMO credits, never as USDT', async () => {
    const html = await renderHome(<ActivitySection />);
    expect(html).toContain('DEMO credits'); // sr-only unit of a game win
    expect(html).toContain(' USDT</span>'); // a Global Pool prize keeps its test-USDT unit
  });
});

// ── truth#8 ───────────────────────────────────────────────────────────────────────────────────────

describe('truth#8 · account recovery', () => {
  const html = render(<AccountRecoveryPage />);
  const text = pageText(html);
  it('says what works in this build, in the H1 and the intro', () => {
    expect(text).toContain('Lost your inbox, wallet or authenticator? Here is what works in this build.');
    expect(text).toContain(
      'DEMO build: nothing here reviews or completes a recovery request; the steps below that need only you — another sign-in method, a backup code — are the only working ways back in.',
    );
    expect(text).not.toContain('You can still try to get back in');
    expect(text).not.toContain('deliberately not instant');
  });
});

// ── truth#9 ───────────────────────────────────────────────────────────────────────────────────────

describe('truth#9 · the welcome offer on the always-open sign-in / sign-up surfaces', () => {
  const geoClient = (country: string | null) => {
    const qc = new QueryClient();
    if (country !== undefined && country !== null)
      qc.setQueryData(complianceKeys.location(null), mockGeoDecision(country));
    return qc;
  };
  it('the rule: only a permitted location and no under-18 answer', () => {
    expect(welcomeOfferAllowed({ permitted: true, underAge: false })).toBe(true);
    expect(welcomeOfferAllowed({ permitted: false, underAge: false })).toBe(false);
    expect(welcomeOfferAllowed({ permitted: true, underAge: true })).toBe(false);
    expect(welcomeOfferAllowed({ permitted: null, underAge: false })).toBe(false); // not answered / failed: never guessed
  });
  it('a permitted visitor sees the offer (side panel and dialog card)', () => {
    for (const ui of [<BrandPanel key="b" />, <CompactOffer key="c" />]) {
      const text = pageText(render(ui, geoClient('PT')));
      expect(text).toContain('Welcome offer');
      expect(text).toContain('50.00 DEMO');
    }
  });
  it('a restricted-region visitor does not: the offer is gone, the logo, trust points and 18+ footer stay', () => {
    const panel = render(<BrandPanel />, geoClient('US'));
    const text = pageText(panel);
    expect(text).not.toContain('Welcome offer');
    expect(text).not.toContain('DEMO credits');
    expect(panel).not.toContain('data-testid="welcome-offer-card"');
    expect(text).toContain('GLOBAL POOL'); // logo title
    expect(text).toContain('Every draw is verifiable'); // trust point
    expect(text).toMatch(/18\s*\+|18 plus/i); // 18+ footer
    expect(render(<CompactOffer />, geoClient('US'))).not.toContain('Welcome offer');
  });
  it('a visitor whose location has not been answered does not see it either', () => {
    expect(render(<CompactOffer />, geoClient(null))).not.toContain('Welcome offer');
    expect(pageText(render(<BrandPanel />, geoClient(null)))).not.toContain('Welcome offer');
  });
});

// ── truth#10 ──────────────────────────────────────────────────────────────────────────────────────

describe('truth#10 · contact form helpers, official channels, maintenance', () => {
  it('the form helpers match its own "nobody reads this inbox" line', () => {
    const text = pageText(render(<ContactForm />));
    expect(text).not.toMatch(/route your message|only use it to answer|speeds things up|only to answer your request/i);
    expect(text).toContain('Stored with your message; nobody reads it in this DEMO build');
    expect(text).toContain('nobody reads this inbox and no reply is sent');
  });
  it('the impersonator report carries the DEMO caveat', () => {
    const text = pageText(render(<OfficialChannelsPage />));
    expect(text).toContain('Report an impersonator');
    expect(text).toContain('The report form is a DEMO inbox: it stores your message, but nobody reads it and no reply is sent.');
  });
  it('the maintenance held-withdrawals line no longer says "contact support" as a way forward', () => {
    const held = withdrawalsRowCopy(false, 'held');
    expect(held).toContain('see your account status');
    expect(held).toContain('nobody reads the contact form');
    expect(held).not.toMatch(/or contact support/i);
  });
});

// ── truth#11 / privacy#5 ──────────────────────────────────────────────────────────────────────────

describe('truth#11 + privacy#5 · the privacy policy', () => {
  const body = (id: string) =>
    pageText(
      renderToStaticMarkup(<div>{legalDoc('privacy').sections.find((s) => s.id === id)!.body}</div>),
    );
  it('the referral-click line names who is recorded (signed-out OR still setting up, 18+ confirmed) and the real key (address only)', () => {
    const collect = body('collect');
    expect(collect).toMatch(/signed-out visitor, or a member who is still setting up an account/);
    expect(collect).toMatch(/browser that has confirmed 18\+/);
    expect(collect).toMatch(/one record per network address, code and day/);
    expect(collect).not.toMatch(/per device|and the browser\)/);
  });
  it('uses the exact wording of the public-boards setting', () => {
    expect(body('collect')).toContain(PUBLIC_BOARDS_OFF_NOTE);
  });
  it('says plainly that in this DEMO build nobody processes access or deletion requests, and what a live service would do', () => {
    const rights = body('rights');
    expect(rights).toContain('In this DEMO build nobody processes access or deletion requests.');
    expect(rights).toContain(
      'A live service would answer them within the time the law requires, by anonymising your account record; promotion, VIP and referral ledgers that must be kept stay without your identity.',
    );
    expect(rights).not.toContain('Ask support for a copy');
    expect(body('keep')).toMatch(/Promotion, VIP and referral ledgers are append-only/);
  });
  it('the cookie policy says the same about who gets a gp_ref cookie', () => {
    const cookies = pageText(
      renderToStaticMarkup(
        <div>{legalDoc('cookies').sections.map((s) => <div key={s.id}>{s.body}</div>)}</div>,
      ),
    );
    expect(cookies).toMatch(/signed-out visitor, or a member who is still setting up an account, in a browser that has confirmed 18\+/);
  });
  it('the tournament terms say prizes follow the locked standings, with held prizes claimed afterwards', () => {
    const html = pageText(render(<PromotionsPage />));
    expect(html).toContain('once the final standings are locked');
    expect(html).toContain('a prize held for a break, exclusion, hold or restricted region is claimed afterwards');
    expect(html).not.toContain('right after settlement');
  });
});

// ── truth#13 + hero touch targets ─────────────────────────────────────────────────────────────────

describe('truth#13 · the weekly reward title names what it is a share of', () => {
  it('"up to {max}% of DEMO credits wagered", the max from the published tiers', async () => {
    const max = VIP_TIERS.reduce(
      (best, t) => (t.weeklyPer1000 && money(t.weeklyPer1000).gt(best) ? money(t.weeklyPer1000) : best),
      money('0'),
    )
      .div(10)
      .toFixed(2);
    expect(MAX_WEEKLY_PERCENT).toBe(max);
    const text = pageText(await renderHome(<VipSection />));
    expect(text).toContain(`Weekly reward up to ${max}% of DEMO credits wagered`);
    expect(text).not.toMatch(/% back/);
    expect(text).toContain('not on Global Pool entries');
  });
});

describe('hero carousel controls are 44 px targets on a phone (fx6 hand-off, truth#7 remainder)', () => {
  it('the slide dots and the pause button carry the mobile 44 px classes', async () => {
    const html = await renderHome(<HeroSection />);
    const dots = [...html.matchAll(/<button[^>]*aria-label="Show slide[^"]*"[^>]*class="([^"]*)"/g)];
    const pause = html.match(/<button[^>]*aria-label="(?:Pause|Play) slideshow"[^>]*class="([^"]*)"/);
    expect(dots.length).toBeGreaterThan(1);
    for (const d of dots) expect(d[1]).toMatch(/max-tablet:h-11/);
    for (const d of dots) expect(d[1]).toMatch(/max-tablet:min-w-11/);
    expect(pause?.[1]).toMatch(/max-tablet:size-11/);
  });
});

// ── runner#8 ──────────────────────────────────────────────────────────────────────────────────────

describe('runner#8 · the mock auth provider does not exchange a token without an API', () => {
  const session = { did: 'did:privy:demo-nova-k', email: null, wallet: null };
  it('a build without an API refuses locally: nothing is sent', async () => {
    const exchange = vi.fn();
    await expect(requestDevToken(session, false, exchange)).rejects.toBeInstanceOf(AuthFlowError);
    expect(exchange).not.toHaveBeenCalled();
  });
  it('the API-data build still exchanges the token (DID, optional email / wallet, ttl)', async () => {
    const exchange = vi.fn().mockResolvedValue({ token: 't', expiresAt: '2030-01-01T00:00:00Z' });
    await expect(
      requestDevToken({ did: 'did:privy:x', email: 'a@b.c', wallet: '0xabc' }, true, exchange),
    ).resolves.toMatchObject({ token: 't' });
    expect(exchange).toHaveBeenCalledWith({
      did: 'did:privy:x',
      email: 'a@b.c',
      wallet: '0xabc',
      ttlSeconds: 3600,
    });
  });
  it('the default of this test build (NEXT_PUBLIC_DATA_SOURCE unset) is "no API"', async () => {
    const exchange = vi.fn();
    await expect(requestDevToken(session, undefined, exchange)).rejects.toBeInstanceOf(AuthFlowError);
    expect(exchange).not.toHaveBeenCalled();
  });
});
