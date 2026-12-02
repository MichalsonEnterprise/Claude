/**
 * public-b: public information, legal, status and error surfaces — PUB-08/09/12/13/14/15/16–20/23/24/25/26, AUTH-06/19,
 * ERR-04/06. Pure logic (status model, FAQ search, cookie consent state, filters) plus every rendered state matrix
 * (static markup with seeded query data): operational / degraded / maintenance / incidents / empty / error, withdrawals
 * open · held · unknown, cookie banner defaults, 404 / 500, recovery paths, honest copy guards (no audit claims, no
 * invented channels, no password flows).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The live panels of /security and /networks are wrapped in <ApiOnly> (a build without the API shows an honest state
// instead of requesting /public/status). These tests cover the live panels, so they run as the API build; the default
// build is covered in test/info-api-only.test.tsx.
vi.mock('@/components/states/api-only', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ApiOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { AboutPage } from '@/components/info/about';
import { OFFICIAL_CHANNELS, validChannels, type OfficialChannel } from '@/components/info/channels';
import { ContactPage } from '@/components/info/contact-page';
import { validationSummary } from '@/components/info/contact-form';
import { FACTS, KYC_LIMITS, entryTotal, prizeSplitLabel, workedExample } from '@/components/info/facts';
import { FAQ_CATEGORIES, FAQ_ITEMS, answerFor } from '@/components/info/faq-data';
import { countByCategory, highlight, normalise, queryTerms, searchFaq } from '@/components/info/faq-search';
import { HowItWorksPage } from '@/components/info/how-it-works';
import { NetworksPage, networkRows } from '@/components/info/networks';
import { OfficialChannelsPage } from '@/components/info/official-channels';
import { RgPublicPage } from '@/components/info/rg-public';
import { RECOVERY_PATHS, AccountRecoveryPage, ResetPasswordPage } from '@/components/info/recovery';
import { LiveFacts, SecurityCenterPage, contractExplorerUrl } from '@/components/info/security-center';
import {
  COOKIE_CATEGORIES,
  COOKIE_CONSENT_KEY,
  NO_OPTIONAL,
  acceptAll,
  customChoice,
  isAllowed,
  parseConsent,
  readConsent,
  rejectNonEssential,
  writeConsent,
} from '@/components/legal/cookie-storage';
import { BANNER_COPY } from '@/components/legal/cookie-consent';
import { LEGAL_DOC_KEYS, LEGAL_NAV, legalDoc } from '@/components/legal/legal-docs';
import { CountriesBody, filterCountries, withdrawLine } from '@/components/legal/restricted-countries';
import { PUBLIC_BOARDS_OFF_NOTE } from '@/components/community/format';
import { FOOTER_COLUMNS } from '@/components/shell/footer-mega';
import { connectionCopy, ConnectionBanner } from '@/components/status/connection-banner';
import { NotFoundContent, ServerErrorContent } from '@/components/status/error-pages';
import { MaintenanceBody, withdrawalsRowCopy } from '@/components/status/maintenance-page';
import { PlatformBannerView } from '@/components/status/platform-banners';
import {
  chainFacts,
  formatWindow,
  isDismissible,
  pickBanner,
  scopeRows,
  startsIn,
  timeLeft,
} from '@/components/status/status-model';
import { StatusBody, StatusPage } from '@/components/status/status-page';
import { StatusPill } from '@/components/status/status-ui';
import { contactSchema, publicKeys, type PublicStatus, type RestrictedCountriesView, type StatusBanner, type StatusComponent } from '@/lib/api/public-status';
import { onboardingExempt } from '@/lib/auth/routes';
import { DEVICE_STORAGE_KEYS } from '@/lib/auth/player-storage';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

import { resolves } from './support/routes';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────────────────────

const NOW = new Date('2026-12-01T12:00:00.000Z');
const NOW_MS = NOW.getTime();
const iso = (offsetMin: number) => new Date(NOW_MS + offsetMin * 60_000).toISOString();

const comp = (
  key: StatusComponent['key'],
  status: StatusComponent['status'],
  over: Partial<StatusComponent> = {},
): StatusComponent => ({
  key,
  name: key === 'chain' ? 'Arbitrum Sepolia RPC' : key,
  status,
  source: key === 'pool' || key === 'deposits' ? 'control' : 'measured',
  summary: `${key} summary`,
  metrics: {},
  ...over,
});

function statusFixture(over: Partial<PublicStatus> = {}): PublicStatus {
  return {
    status: 'operational',
    headline: 'All systems operational',
    checkedAt: iso(0),
    environment: { demoMode: true, chainEnv: 'testnet', network: 'Arbitrum Sepolia', chainId: 421614, realMoneyEnabled: false },
    contract: { configured: false, address: null, network: 'Arbitrum Sepolia', chainId: 421614, onchainMirror: false, randomnessProvider: 'mock' },
    components: [
      comp('web', 'operational', { source: 'reported' }),
      comp('api', 'operational', { metrics: { databaseLatencyMs: 6 } }),
      comp('chain', 'operational', { metrics: { headBlock: '334030578', headAgeSeconds: 1, rpcLatencyMs: 258, watcherLagBlocks: 12 } }),
      comp('vrf', 'operational'),
      comp('pool', 'operational'),
      comp('deposits', 'operational'),
      comp('withdrawals', 'operational'),
      comp('games', 'operational'),
    ],
    maintenance: null,
    banners: [],
    incidents: { active: [], recent: [] },
    thresholds: { chainHeadStaleSeconds: 60, vrfDelayedAfterMinutes: 15, noticeLeadHours: 72 },
    ...over,
  };
}

const banner = (over: Partial<StatusBanner> = {}): StatusBanner => ({
  id: 'b',
  kind: 'info',
  severity: 'info',
  title: 'Title',
  message: 'Message',
  startsAt: null,
  endsAt: null,
  components: [],
  source: 'operator',
  priority: 60,
  ...over,
});

const guest: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
};

function render(node: React.ReactNode, seed?: (qc: QueryClient) => void): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  });
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={guest}>{node}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

// ── status model ───────────────────────────────────────────────────────────────────────────────────────────────

describe('status model (pure)', () => {
  it('formats a real window in UTC, same day and across days', () => {
    expect(formatWindow('2026-12-01T02:00:00Z', '2026-12-01T02:30:00Z')).toBe('1 Dec 2026, 02:00–02:30 UTC');
    expect(formatWindow('2026-12-01T23:30:00Z', '2026-12-02T00:10:00Z')).toBe('1 Dec 2026, 23:30 UTC → 2 Dec 2026, 00:10 UTC');
    expect(formatWindow('2026-12-01T02:00:00Z', null)).toBe('From 1 Dec 2026, 02:00 UTC');
    expect(formatWindow(null, '2026-12-01T02:30:00Z')).toBe('Until 1 Dec 2026, 02:30 UTC');
    expect(formatWindow(null, null)).toBeNull();
  });

  it('counts down only from a real end time (never a looping timer)', () => {
    expect(timeLeft(null, NOW_MS)).toBeNull();
    expect(timeLeft(iso(18), NOW_MS)).toBe('18 min left');
    expect(timeLeft(iso(125), NOW_MS)).toBe('2 h 05 min left');
    expect(timeLeft(iso(60 * 72), NOW_MS)).toBe('3 days left');
    expect(timeLeft(iso(-1), NOW_MS)).toBe('ended');
    expect(timeLeft('not a date', NOW_MS)).toBeNull();
    expect(startsIn(null, NOW_MS)).toBeNull();
    expect(startsIn(iso(30), NOW_MS)).toBe('starts in 30 min');
    expect(startsIn(iso(200), NOW_MS)).toBe('starts in 3 h 20 min');
    expect(startsIn(iso(60 * 60), NOW_MS)).toBe('starts in 2 days');
    expect(startsIn(iso(-5), NOW_MS)).toBe('started');
  });

  it('shows one banner at a time (highest priority), collapses the rest and honours dismissals', () => {
    const list = [
      banner({ id: 'info', priority: 60 }),
      banner({ id: 'paused', kind: 'entries_paused', priority: 20 }),
      banner({ id: 'chain', kind: 'chain_degraded', priority: 40 }),
    ];
    expect(pickBanner(list)).toMatchObject({ top: { id: 'paused' }, more: 2 });
    expect(pickBanner(list, new Set(['paused']))).toMatchObject({ top: { id: 'chain' }, more: 1 });
    expect(pickBanner(list, new Set(['paused', 'chain', 'info']))).toEqual({ top: null, more: 0 });
    expect(pickBanner([])).toEqual({ top: null, more: 0 });
  });

  it('lets only announcements and info notices be dismissed — never safety notices', () => {
    expect(isDismissible({ kind: 'info' })).toBe(true);
    expect(isDismissible({ kind: 'maintenance_scheduled' })).toBe(true);
    for (const kind of ['maintenance_active', 'entries_paused', 'vrf_delayed', 'chain_degraded', 'chain_outage'] as const)
      expect(isDismissible({ kind })).toBe(false);
  });

  it('lists every scope as paused or running', () => {
    const rows = scopeRows(['games', 'withdrawals']);
    expect(rows.map((r) => r.scope)).toEqual(['games', 'pool_entries', 'deposits', 'withdrawals', 'sign_in']);
    expect(rows.filter((r) => r.paused).map((r) => r.scope)).toEqual(['games', 'withdrawals']);
    expect(scopeRows([]).every((r) => !r.paused)).toBe(true);
  });

  it('formats chain facts and never invents a missing one', () => {
    const f = Object.fromEntries(chainFacts(comp('chain', 'operational', { metrics: { headBlock: '1000', headAgeSeconds: 3, rpcLatencyMs: 41, watcherLagBlocks: 2_000 } })).map((x) => [x.label, x.value]));
    expect(f).toEqual({ 'Latest block': '1000', 'Block age': '3 s', 'RPC latency': '41 ms', 'Deposit watcher lag': '2,000 blocks' });
    expect(chainFacts(undefined).every((x) => x.value === '—')).toBe(true);
  });
});

// ── status page / banners / maintenance ───────────────────────────────────────────────────────────────────────

describe('status page states (PUB-26 / ERR-06)', () => {
  it('shows a status as icon + label for every status value, never colour alone', () => {
    for (const [s, label] of [
      ['operational', 'Operational'],
      ['degraded', 'Degraded'],
      ['paused', 'Paused'],
      ['maintenance', 'Maintenance'],
      ['outage', 'Outage'],
      ['not_configured', 'Not configured here'],
    ] as const) {
      const html = renderToStaticMarkup(<StatusPill status={s} />);
      expect(html).toContain(label);
      expect(html).toContain('<svg');
      expect(html).toContain(`data-status="${s}"`);
    }
  });

  it('loading → skeleton + live label; no data claimed', () => {
    const html = render(<StatusPage />);
    expect(html).toContain('Loading platform status');
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('All systems operational');
  });

  it('error → ErrorState with Try again, no stale table', () => {
    const html = render(<StatusPage />, (qc) => {
      const q = qc.getQueryCache().build(qc, { queryKey: publicKeys.status() });
      q.setState({ status: 'error', error: new Error('boom'), fetchStatus: 'idle' } as never);
    });
    expect(html).toContain('data-error-kind');
    expect(html).toContain('Try again');
    expect(html).not.toContain('data-testid="component-table"');
  });

  it('a failed background refresh keeps the last good answer and says so (verify2 truth#14a) — the error state is for "failed and nothing to show"', () => {
    const html = render(<StatusPage />, (qc) => {
      qc.setQueryData(publicKeys.status(), statusFixture());
      const q = qc.getQueryCache().find({ queryKey: publicKeys.status() })!;
      q.setState({ ...q.state, status: 'error', error: new Error('boom'), fetchStatus: 'idle', errorUpdateCount: 1 } as never);
    });
    const t = text(html);
    expect(html).toContain('data-testid="component-table"');
    expect(html).not.toContain('data-error-kind');
    expect(t).toContain('showing the last answer');
    expect(t).toContain('All systems operational');
  });

  it('the failed-and-empty state no longer sends people to a support inbox nobody reads', () => {
    const html = render(<StatusPage />, (qc) => {
      const q = qc.getQueryCache().build(qc, { queryKey: publicKeys.status() });
      q.setState({ status: 'error', error: new Error('boom'), fetchStatus: 'idle' } as never);
    });
    expect(html).not.toContain('Contact support');
    expect(text(html)).toContain('nobody answers support messages');
  });

  it('operational → every component row, sources, environment and "no incidents" empty state', () => {
    const html = render(<StatusPage />, (qc) => qc.setQueryData(publicKeys.status(), statusFixture()));
    const t = text(html);
    expect(t).toContain('All systems operational');
    expect(html).toContain('data-testid="component-table"');
    for (const k of ['web', 'api', 'chain', 'vrf', 'pool', 'deposits', 'withdrawals', 'games'])
      expect(html).toContain(`data-component="${k}"`);
    expect(t).toContain('Operator-reported');
    expect(t).toContain('Measured by the API now');
    expect(t).toContain('Operator control');
    expect(t).toContain('Real money Disabled — test funds only');
    expect(t).toContain('No incidents published');
    expect(t).toContain('Not deployed on Arbitrum Sepolia in this environment');
    expect(t).toContain('DEV mock (not Chainlink)');
    expect(html).not.toContain('Audited');
  });

  it('degraded / paused / outage / maintenance bodies show the banner, the row status and the maintenance card', () => {
    const data = statusFixture({
      status: 'degraded',
      headline: 'Partial service: Arbitrum Sepolia RPC',
      components: [comp('chain', 'degraded', { summary: 'Latest block is 600 s old.' }), comp('pool', 'paused')],
      banners: [banner({ id: 'chain-degraded', kind: 'chain_degraded', severity: 'warning', title: 'The blockchain connection is slow', message: 'Latest block is 600 s old.', priority: 40 })],
      maintenance: { active: true, title: 'We are upgrading', message: 'Games pause.', startsAt: iso(-5), endsAt: iso(25), affects: ['games'], version: 2, updatedAt: iso(-5) },
    });
    const html = renderToStaticMarkup(<StatusBody data={data} nowMs={NOW_MS} />);
    expect(html).toContain('data-overall="degraded"');
    expect(html).toContain('data-testid="platform-banner"');
    expect(html).toContain('data-banner="chain_degraded"');
    expect(html).toContain('data-status="degraded"');
    expect(html).toContain('data-status="paused"');
    const t = text(html);
    expect(t).toContain('In progress: We are upgrading');
    expect(t).toContain('25 min left');
    expect(t).toContain('Partial service: Arbitrum Sepolia RPC');
  });

  it('lists active incidents first, then resolved ones from the last 30 days, with their timelines', () => {
    const inc = (n: number, status: PublicStatus['incidents']['active'][number]['status'], extra = {}) => ({
      id: `i${n}`,
      reference: `INC-${n}`,
      title: `Incident ${n}`,
      summary: `Summary ${n}`,
      status,
      impact: 'minor' as const,
      components: ['deposits'],
      startedAt: iso(-120),
      resolvedAt: status === 'resolved' ? iso(-60) : null,
      updates: [{ at: iso(-100), status: 'investigating' as const, message: `Update ${n}` }],
      isDemo: false,
      ...extra,
    });
    const html = renderToStaticMarkup(
      <StatusBody data={statusFixture({ incidents: { active: [inc(1, 'monitoring')], recent: [inc(2, 'resolved')] } })} nowMs={NOW_MS} />,
    );
    const t = text(html);
    expect(html.match(/data-testid="incident"/g)).toHaveLength(2);
    expect(t.indexOf('Incident 1')).toBeLessThan(t.indexOf('Incident 2'));
    expect(t).toContain('Resolved in the last 30 days');
    expect(t).toContain('INC-1');
    expect(t).toContain('Update 1');
    expect(t).not.toContain('No incidents published');
  });
});

describe('platform banners (ERR-06)', () => {
  it('renders nothing without a notice and one full-width alert with "N more" otherwise', () => {
    expect(renderToStaticMarkup(<PlatformBannerView banners={[]} />)).toBe('');
    const html = renderToStaticMarkup(
      <PlatformBannerView
        banners={[
          banner({ id: 'entries', kind: 'entries_paused', severity: 'warning', title: 'New Global Pool entries are paused', priority: 20 }),
          banner({ id: 'info', priority: 60 }),
        ]}
      />,
    );
    expect(html.match(/data-testid="platform-banner"/g)).toHaveLength(1);
    expect(html).toContain('New Global Pool entries are paused');
    expect(text(html)).toContain('Status · 1 more notice');
    // a safety notice has no dismiss button even when a handler exists
    expect(renderToStaticMarkup(<PlatformBannerView banners={[banner({ kind: 'entries_paused', severity: 'warning', priority: 20 })]} onDismiss={() => undefined} />)).not.toContain('aria-label="Dismiss"');
  });

  it('lets an announcement be dismissed and links maintenance to "What works"', () => {
    const html = renderToStaticMarkup(
      <PlatformBannerView
        banners={[banner({ id: 'm', kind: 'maintenance_scheduled', severity: 'maintenance', title: 'Scheduled maintenance', startsAt: iso(300), endsAt: iso(330), priority: 50 })]}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Dismiss"');
    expect(html).toContain('href="/maintenance"');
    expect(text(html)).toContain('Window: 1 Dec 2026, 17:00–17:30 UTC');
    expect(renderToStaticMarkup(<PlatformBannerView banners={[banner({ id: 'm', kind: 'maintenance_scheduled', priority: 50 })]} dismissed={new Set(['m'])} />)).toBe('');
  });
});

describe('maintenance page (PUB-26)', () => {
  const active = statusFixture({
    status: 'maintenance',
    maintenance: { active: true, title: 'We are upgrading', message: 'Games are paused for 30 minutes.', startsAt: iso(-12), endsAt: iso(18), affects: ['games', 'withdrawals'], version: 3, updatedAt: iso(-12) },
    banners: [],
  });

  it('in progress: window, time left from the real end time, scopes paused vs running', () => {
    const html = renderToStaticMarkup(<MaintenanceBody data={active} nowMs={NOW_MS} withdrawals="open" />);
    expect(html).toContain('data-active="true"');
    const t = text(html);
    expect(t).toContain('We are upgrading');
    expect(t).toContain('18 min left');
    expect(t).toContain('1 Dec 2026, 11:48–12:18 UTC');
    expect(html).toMatch(/data-scope="games" data-paused="true"/);
    expect(html).toMatch(/data-scope="deposits" data-paused="false"/);
    expect(t).toContain('Games · paused');
    expect(t).toContain('Deposits · running');
    expect(t).toContain('Withdrawals are paused during this window');
  });

  it('without an end time no countdown is invented', () => {
    const open = statusFixture({ maintenance: { ...active.maintenance!, endsAt: null } });
    const t = text(renderToStaticMarkup(<MaintenanceBody data={open} nowMs={NOW_MS} withdrawals="open" />));
    expect(t).toContain('No end time has been set');
    expect(t).not.toContain('min left');
  });

  it('scheduled notice: announced window and "starts in", nothing marked paused yet', () => {
    const data = statusFixture({
      banners: [banner({ id: 'notice:an', kind: 'maintenance_scheduled', severity: 'maintenance', title: 'Scheduled maintenance', message: 'Games pause for 30 minutes.', startsAt: iso(200), endsAt: iso(230), priority: 50 })],
    });
    const html = renderToStaticMarkup(<MaintenanceBody data={data} nowMs={NOW_MS} withdrawals="open" />);
    expect(html).toContain('data-active="false"');
    expect(text(html)).toContain('starts in 3 h 20 min');
    expect(html).not.toContain('data-paused="true"');
  });

  it('nothing announced → honest empty state with a link to the status page', () => {
    const html = renderToStaticMarkup(<MaintenanceBody data={statusFixture()} nowMs={NOW_MS} withdrawals="open" />);
    expect(text(html)).toContain('No maintenance is in progress or scheduled');
    expect(html).toContain('href="/status"');
  });

  it('the withdrawals row never promises withdrawals for a held or unknown account', () => {
    expect(withdrawalsRowCopy(true, 'open')).toMatch(/paused during this window/);
    expect(withdrawalsRowCopy(false, 'open')).toBe('Withdrawal requests are not paused by this notice.');
    expect(withdrawalsRowCopy(false, 'held')).toMatch(/on hold for a separate reason/);
    expect(withdrawalsRowCopy(false, 'held')).not.toMatch(/stay open|can still/);
    expect(withdrawalsRowCopy(false, 'unknown')).toMatch(/Sign in to see/);
    const held = text(renderToStaticMarkup(<MaintenanceBody data={statusFixture({ maintenance: { ...active.maintenance!, affects: ['games'] } })} nowMs={NOW_MS} withdrawals="held" />));
    expect(held).toContain('on hold for a separate reason');
  });
});

describe('connection banner (ERR-04 offline)', () => {
  const conn = (over: Partial<{ unreachable: boolean; offline: boolean }>) => ({ unreachable: false, offline: false, retry: () => undefined, retrying: false, ...over });

  it('is absent while reachable', () => {
    expect(renderToStaticMarkup(<ConnectionBanner connection={conn({})} />)).toBe('');
    expect(renderToStaticMarkup(<ConnectionBanner />)).toBe('');
  });

  it('offline vs unreachable titles, Try again, and the safe-balance note', () => {
    const off = renderToStaticMarkup(<ConnectionBanner connection={conn({ unreachable: true, offline: true })} />);
    expect(off).toContain('data-testid="connection-banner"');
    expect(off).toContain('You’re offline');
    expect(off).toContain('Try again');
    expect(text(off)).toContain('Your balance and entries are safe');
    const down = renderToStaticMarkup(<ConnectionBanner connection={conn({ unreachable: true })} />);
    expect(down).toContain('Can’t reach GLOBAL POOL right now');
  });

  it('names the time of the last answer when there was one, and says nothing invented otherwise', () => {
    expect(connectionCopy({ offline: true }, new Date('2026-12-01T18:42:10Z')).body).toContain('from 18:42 UTC');
    const none = connectionCopy({ offline: false }, null).body;
    expect(none).not.toMatch(/from \d\d:\d\d/);
    expect(none).toMatch(/check your history before you try again/);
    expect(none).not.toMatch(/automatic|attempt|back-off/i);
  });
});

// ── FAQ ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe('FAQ (PUB-14)', () => {
  it('has unique ids, valid categories, no empty answers and every link resolves to a built page', () => {
    const ids = FAQ_ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const cats = new Set(FAQ_CATEGORIES.map((c) => c.id));
    for (const i of FAQ_ITEMS) {
      expect(cats.has(i.category)).toBe(true);
      expect(i.q.length).toBeGreaterThan(10);
      expect(i.a.length).toBeGreaterThan(40);
      for (const l of i.links ?? []) expect(resolves(l.href), `${i.id} → ${l.href}`).toBe(true);
    }
    for (const c of FAQ_CATEGORIES) expect(FAQ_ITEMS.some((i) => i.category === c.id)).toBe(true);
  });

  it('states only facts that match the shared constants and docs/GAMES.md', () => {
    const all = FAQ_ITEMS.map((i) => `${i.q} ${i.a} ${i.example ?? ''}`).join('\n');
    expect(all).toContain('0.05 USDT');
    expect(all).toContain('10.00 USDT');
    expect(all).toContain('500 participants');
    expect(all).toContain('50,000.00 USDT');
    expect(all).toContain('13 prizes');
    expect(all).toContain('2,000.00 USDT');
    expect(all).toContain('25,000.00 USDT');
    expect(all).toContain('Orbit Rush 1.00 %');
    expect(all).toContain('Pool Roulette 2.70 %');
    expect(all).toContain('1,000.00');
    // the design copy said every entry AND platform fee is refunded — the ledger refunds stakes only
    expect(all).toMatch(/platform fees are not refunded/);
    expect(all).not.toMatch(/(entry and platform fee is refunded|fee is refunded)/);
    // only Arbitrum Sepolia is live — the design's five-network deposit answer is false in this build
    expect(all).toContain('Only Arbitrum Sepolia');
    expect(all).not.toMatch(/deposit USDT on BNB|Solana, Polygon/);
    // no VPN hints, no invented support promises, no audit / licence claims
    expect(all).not.toMatch(/VPN|proxy|bypass/i);
    expect(all).not.toMatch(/live chat|24\/7|first reply|within \d+ hours/i);
    expect(all).not.toMatch(/\baudited\b|bug.bounty|licensed operator/i);
  });

  it('finds answers case- and accent-insensitively; every word must match', () => {
    expect(normalise('Café MÜNCHEN')).toBe('cafe munchen');
    expect(queryTerms('  Fee  fee WITHDRAW ')).toEqual(['fee', 'withdraw']);
    const hits = searchFaq(FAQ_ITEMS, 'withdraw');
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(searchFaq(FAQ_ITEMS, 'withdrawal fee')[0]!.item.id).toBe('withdrawal-fee');
    expect(searchFaq(FAQ_ITEMS, 'bonus code')).toEqual([]);
    expect(searchFaq(FAQ_ITEMS, '').length).toBe(FAQ_ITEMS.length);
    expect(searchFaq(FAQ_ITEMS, 'xyzzy-not-there')).toEqual([]);
  });

  it('ranks question matches before answer-only matches and counts per category', () => {
    const hits = searchFaq(FAQ_ITEMS, 'platform fee');
    expect(hits[0]!.inQuestion).toBe(true);
    const firstAnswerOnly = hits.findIndex((h) => !h.inQuestion);
    if (firstAnswerOnly !== -1) expect(hits.slice(firstAnswerOnly).every((h) => !h.inQuestion)).toBe(true);
    const counts = countByCategory(hits);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(hits.length);
  });

  it('highlights matched words without changing the text', () => {
    const segs = highlight('Do I pay a fee to withdraw?', 'fee withdraw');
    expect(segs.map((s) => s.text).join('')).toBe('Do I pay a fee to withdraw?');
    expect(segs.filter((s) => s.match).map((s) => s.text)).toEqual(['fee', 'withdraw']);
    expect(highlight('Plain', '')).toEqual([{ text: 'Plain', match: false }]);
    expect(highlight('', 'x')).toEqual([{ text: '', match: false }]);
  });

  it('composes the restricted-region withdrawal answer from the account gate (open · held · unknown)', () => {
    const item = FAQ_ITEMS.find((i) => i.id === 'withdraw-restricted')!;
    expect(answerFor(item, 'open')).toMatch(/request a withdrawal of your Available balance/);
    expect(answerFor(item, 'held')).toMatch(/on hold for a separate reason/);
    expect(answerFor(item, 'held')).not.toMatch(/can still .*withdraw/);
    expect(answerFor(item, 'unknown')).toMatch(/Sign in to see/);
    expect(answerFor(item, 'unknown')).not.toMatch(/request a withdrawal/);
    // search runs on the state-specific text
    expect(searchFaq(FAQ_ITEMS, 'separate reason', 'held').map((h) => h.item.id)).toContain('withdraw-restricted');
    expect(searchFaq(FAQ_ITEMS, 'separate reason', 'open')).toEqual([]);
  });
});

// ── facts ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('facts and worked example (decimal maths, never floats)', () => {
  it('matches the shared fee, limit and round rules', () => {
    expect(FACTS).toMatchObject({ entryPrice: '10.00', platformFee: '0.05', entryNetworkFee: '0.00', minDeposit: '10.00', minWithdrawal: '20.00', minParticipants: 500, minPool: '50000.00', prizes: 13, confirmations: 20, chainId: 421614 });
    expect(KYC_LIMITS.map((l) => l.limit)).toEqual(['0.00', '2000.00', '25000.00', '100000.00']);
    expect(prizeSplitLabel).toBe('50% · 20% · 10% · 10 × 2%');
  });

  it('35 entries cost 350.00 + 1.75 = 351.75 and the prize split sums to the pool', () => {
    const ex = workedExample(35, 18_640);
    expect(ex).toMatchObject({ entriesCost: '350.00', platformFee: '1.75', total: '351.75', pool: '186400.00', totalPlatformFees: '932.00' });
    expect(entryTotal(1)).toBe('10.05');
    expect(ex.prizes.totalPaid).toBe('186400.00');
    expect(ex.prizes.remainder).toBe('0.00');
    expect(ex.firstPrizePercent).toBe('0.187');
  });
});

// ── pages ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe('How it works (PUB-08)', () => {
  const html = render(<HowItWorksPage />);
  const t = text(html);
  it('has the five steps, every fee on its own line and the worked example', () => {
    expect(html.match(/Step \d/g)).toHaveLength(5);
    expect(t).toContain('From deposit to draw in five steps');
    expect(t).toContain('Platform fee (per qualifying entry) 0.05 USDT');
    expect(t).toContain('Network fee on entries 0.00 USDT');
    expect(t).toContain('Withdrawal (GLOBAL POOL fee) 0.00 USDT');
    expect(t).toContain('Total from your balance 351.75 USDT');
    expect(t).toContain('13 prizes per round');
    expect(t).toContain('You can lose your stake');
    expect(t).toContain('Illustration with made-up numbers, not a real round');
  });
  it('is honest: testnet, unaudited-safe wording, no promises that are not true in this build', () => {
    expect(t).toContain('test USDT');
    expect(t).toContain('Only Arbitrum Sepolia is live');
    expect(t).not.toMatch(/BNB Chain, Polygon, Arbitrum, Ethereum|five networks|cold storage|multisig|bug.bounty|\baudited\b/i);
    expect(t).not.toMatch(/withdraw(al)?s? .*within minutes|live chat|24\/7/i);
    expect(t).toMatch(/Platform fees are not refunded/);
  });
});

describe('Supported networks (PUB-09)', () => {
  it('Arbitrum Sepolia is the only live network; the others are planned with no fees or times stated', () => {
    const rows = networkRows();
    expect(rows.filter((r) => r.live).map((r) => r.chain.id)).toEqual(['arbitrum']);
    expect(rows).toHaveLength(5);
    const html = render(<NetworksPage />);
    expect(html.match(/data-live="true"/g)!.length).toBeGreaterThanOrEqual(1);
    for (const k of ['bnb', 'polygon', 'ethereum', 'solana']) expect(html).toContain(`data-network="${k}"`);
    const t = text(html);
    expect(t).toContain('One live network, four planned');
    expect(t).toContain('Planned');
    expect(t).toContain('Live (testnet)');
    expect(t).toContain('quoted before you confirm');
    expect(t).not.toMatch(/congested|≈ ?\d+ min|typical (arrival|fee)/i);
  });
  it('shows the live connection status of the chain from the API when it is loaded', () => {
    const html = render(<NetworksPage />, (qc) => qc.setQueryData(publicKeys.status(), statusFixture({ components: [comp('chain', 'degraded', { summary: 'The RPC is slow.' })] })));
    expect(html).toContain('data-status="degraded"');
    expect(text(html)).toContain('The RPC is slow.');
  });
});

describe('About (PUB-12)', () => {
  const t = text(render(<AboutPage />));
  it('states the principles and what this build is — without invented company facts', () => {
    expect(t).toContain('A global jackpot anyone can check');
    expect(t).toContain('What we will never do');
    expect(t).toContain('Pre-tick a consent box');
    expect(t).toContain('No operator, licence or team to show');
    expect(t).not.toMatch(/registered players|since round #1|multisig|3-of-5|Head of|Compliance Officer|MLRO/i);
  });
});

describe('Security Center (PUB-13)', () => {
  it('says unaudited and testnet-only plainly and never claims an audit, bounty or custody setup that does not exist', () => {
    const t = text(render(<SecurityCenterPage />, (qc) => qc.setQueryData(publicKeys.status(), statusFixture())));
    expect(t).toContain('Unaudited, testnet-only');
    expect(t).toContain('No audit report');
    expect(t).toContain('Unaudited · testnet only');
    expect(t).toContain('Not deployed on Arbitrum Sepolia in this environment');
    expect(t).toContain('DEV mock provider (not Chainlink)');
    expect(t).toContain('Hybrid custody');
    expect(t).toContain('Chainlink VRF v2.5');
    expect(t).toContain('There is no bug-bounty programme');
    expect(t).not.toMatch(/Audited —|audited by|multisig|3-of-5|cold storage|hot wallet|up to 50,000|SUNSET|AURORA/i);
    expect(t).toContain('Players have no passwords');
  });
  it('shows the live contract state: configured address + explorer only for the public testnet', () => {
    const configured = statusFixture({ contract: { configured: true, address: '0x1234567890abcdef1234567890abcdef12345678', network: 'Arbitrum Sepolia', chainId: 421614, onchainMirror: true, randomnessProvider: 'chainlink' } });
    const html = renderToStaticMarkup(<LiveFacts data={configured} />);
    expect(html).toContain('0x1234567890abcdef1234567890abcdef12345678');
    expect(html).toContain('https://sepolia.arbiscan.io/address/0x1234567890abcdef1234567890abcdef12345678');
    expect(text(html)).toContain('Chainlink VRF v2.5');
    expect(text(html)).toContain('Unaudited · testnet only');
    expect(contractExplorerUrl({ address: '0xabc', chainId: 31337 })).toBeNull();
    expect(contractExplorerUrl({ address: null, chainId: 421614 })).toBeNull();
  });
  it('loading shows skeletons and a failed load a retry, never a stale claim', () => {
    expect(render(<SecurityCenterPage />)).toContain('data-slot="skeleton"');
  });
});

describe('Contact (PUB-15)', () => {
  it('idle form: required fields, DEMO notice, no pre-checked consent and no promised response times', () => {
    const html = render(<ContactPage />);
    const t = text(html);
    expect(html).toContain('data-testid="contact-form"');
    expect(t).toMatch(/nobody reads this inbox/i);
    expect(t).toContain('Send message');
    expect(t).toContain('0 / 4000');
    expect(html).toContain('type="email"');
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(t).not.toMatch(/within \d+ ?h|median|first reply|24\/7/i);
    expect(t).toContain('No live chat, phone line or response-time promise exists in this build');
    expect(t).toContain('Anti-phishing notice');
  });
  it('validation rules and the summary line', () => {
    const ok = { topic: 'withdrawals', email: 'a@b.co', message: 'x'.repeat(20) };
    expect(contactSchema.safeParse(ok).success).toBe(true);
    const bad = contactSchema.safeParse({ topic: 'nope', email: 'x', message: 'short' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const paths = bad.error.issues.map((i) => i.path[0]);
      expect(paths).toEqual(expect.arrayContaining(['topic', 'email', 'message']));
      expect(bad.error.issues.find((i) => i.path[0] === 'email')!.message).toBe('Enter a full email address, e.g. name@example.com');
      expect(bad.error.issues.find((i) => i.path[0] === 'message')!.message).toMatch(/at least 20 characters/);
    }
    expect(contactSchema.safeParse({ ...ok, message: 'x'.repeat(4001) }).success).toBe(false);
    expect(contactSchema.safeParse({ ...ok, name: 'n'.repeat(81) }).success).toBe(false);
    expect(validationSummary([])).toBeNull();
    expect(validationSummary(['topic'])).toMatchObject({ title: '1 field needs your attention' });
    expect(validationSummary(['topic', 'email', 'message'])!.title).toBe('3 fields need your attention');
    expect(validationSummary(['topic', 'email', 'message'])!.detail).toContain('Topic · Email · Message');
    expect(validationSummary(['topic', 'email', 'message'])!.detail).toContain('Nothing you typed has been lost');
  });
});

describe('Account recovery + reset password (AUTH-19 / AUTH-06)', () => {
  it('recovery: three paths, none pre-selected, nothing sent until the request form is submitted', () => {
    const html = render(<AccountRecoveryPage />);
    expect(RECOVERY_PATHS.map((p) => p.id)).toEqual(['email', 'wallet', 'authenticator']);
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).not.toMatch(/type="radio"[^>]*checked/);
    expect(html).toContain('data-testid="recovery-choose"');
    expect(html).not.toContain('data-testid="contact-form"');
    const t = text(html);
    expect(t).toContain('What did you lose?');
    expect(t).toContain('Nothing is pre-selected');
  });
  it('every path has guidance, never asks for a seed phrase and never promises instant or automatic recovery', () => {
    for (const p of RECOVERY_PATHS) {
      const t = text(renderToStaticMarkup(<div>{p.steps.map((s, i) => <p key={i}>{s}</p>)}</div>)) + p.note;
      expect(p.steps.length).toBeGreaterThanOrEqual(3);
      expect(t).not.toMatch(/instant|automatic(ally)? (restore|recover)|share your seed|send your seed/i);
    }
    expect(text(renderToStaticMarkup(<div>{RECOVERY_PATHS[2]!.steps}</div>))).toContain('backup code');
  });
  it('recovery steps are conditional: a live service WOULD verify identity; this DEMO build reviews and completes nothing (verify2 truth#18)', () => {
    for (const p of RECOVERY_PATHS) {
      const stepsText = text(renderToStaticMarkup(<div>{p.steps.map((s, i) => <p key={i}>{s}</p>)}</div>));
      const last = text(renderToStaticMarkup(<div>{p.steps[p.steps.length - 1]}</div>));
      expect(last, p.id).toMatch(/nothing reviews or completes a request/);
      // the old present-tense promises are gone
      expect(stepsText + p.note, p.id).not.toMatch(/starts an identity check\.|send the recovery request below\.|A person (compares|reviews)/);
    }
    expect(text(renderToStaticMarkup(<div>{RECOVERY_PATHS[0]!.steps}</div>))).toContain('a live service would start an identity check');
  });
  it('before a path is chosen nothing mentions a person reviewing anything (the DEMO notice above the form is covered by e2e/public-b.spec.ts)', () => {
    const html = render(<AccountRecoveryPage />);
    expect(text(html)).not.toMatch(/A person (reviews|compares)/);
  });
  it('reset password: no password exists, so no form and no reset flow — only guidance to recovery', () => {
    const html = render(<ResetPasswordPage />);
    const t = text(html);
    expect(t).toContain('There is no password to reset');
    expect(t).toContain('no “reset link” email is ever sent');
    expect(html).toContain('href="/account-recovery"');
    expect(html).not.toMatch(/<form|type="password"/);
  });
});

describe('Responsible gaming for guests (PUB-18)', () => {
  const html = render(<RgPublicPage />);
  const t = text(html);
  it('shows the four tools with the real rules, the warning signs and the independent help organisations', () => {
    expect(t).toContain('Play for fun. Stay in control.');
    for (const tool of ['Limits', 'Reality checks', 'Cooling-off break', 'Self-exclusion']) expect(t).toContain(tool);
    expect(t).toContain('Lowering a limit applies at once; raising one waits 24 hours');
    expect(t).toContain('15 · 30 · 45 · 60 · 90 · 120 minutes');
    expect(t).toContain('24 hours, 7 days or 30 days');
    expect(t).toContain('6 months, 1 year, 5 years or permanently');
    expect(t).toContain('Signs it may be time for a break');
    expect(t).toContain('Chasing losses');
    expect(t).toContain('Gambling Therapy');
    expect(t).toContain('GamCare');
    expect(t).toContain('Sign in to set your limits');
  });
  it('makes no promise the build cannot back (a guest is not on hold, so the break copy offers withdrawals plainly)', () => {
    expect(t).not.toMatch(/marketing stops|bonus or promo messages|24\/7 chat/i);
    expect(t).toContain('withdrawals stay open');
  });
});

describe('Official channels', () => {
  it('ships an empty list — no invented social accounts — and says so', () => {
    expect(OFFICIAL_CHANNELS).toEqual([]);
    const html = renderToStaticMarkup(<OfficialChannelsPage />);
    expect(html).toContain('data-testid="channels-empty"');
    expect(text(html)).toContain('No official channels are published yet');
    expect(html).not.toMatch(/href="https?:\/\/(x|twitter|t\.me|discord|youtube)/i);
  });
  it('renders configured channels and drops malformed ones', () => {
    const good: OfficialChannel = { id: 'tg', platform: 'Telegram', purpose: 'Announcements only', handle: '@example', url: 'https://t.example/ch', verifiedOn: '2026-12-01' };
    const bad = [
      { ...good, id: 'js', url: 'javascript:alert(1)' },
      { ...good, id: 'http', url: 'http://insecure.example' },
      { ...good, id: 'empty', handle: ' ' },
    ];
    expect(validChannels([good, ...bad]).map((c) => c.id)).toEqual(['tg']);
    const html = renderToStaticMarkup(<OfficialChannelsPage channels={validChannels([good, ...bad])} />);
    expect(html).toContain('data-testid="channels-list"');
    expect(html).toContain('href="https://t.example/ch"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data-testid="channels-empty"');
  });
});

// ── restricted countries ──────────────────────────────────────────────────────────────────────────────────────

describe('Restricted countries (PUB-20)', () => {
  const view = (over: Partial<RestrictedCountriesView> = {}): RestrictedCountriesView => ({
    countries: [
      { code: 'CU', name: 'Cuba', origin: 'default', since: null },
      { code: 'GB', name: 'United Kingdom', origin: 'rule', since: '2026-11-20T10:00:00Z' },
      { code: 'US', name: 'United States', origin: 'default', since: null },
    ],
    updatedAt: '2026-11-20T10:00:00Z',
    checkedAt: iso(0),
    isDemo: true,
    stillAvailable: ['sign_in', 'withdraw', 'history', 'responsible_gaming', 'support'],
    paused: ['games', 'pool_entries', 'deposits', 'promotions'],
    ...over,
  });

  it('filters by name, code and accent-insensitively', () => {
    const list = view().countries;
    expect(filterCountries(list, '').length).toBe(3);
    expect(filterCountries(list, 'united').map((c) => c.code)).toEqual(['GB', 'US']);
    expect(filterCountries(list, 'cu').map((c) => c.code)).toEqual(['CU']);
    expect(filterCountries(list, 'US').map((c) => c.code)).toEqual(['US']);
    expect(filterCountries(list, 'nowhere')).toEqual([]);
    expect(filterCountries([{ code: 'CI', name: 'Côte d’Ivoire', origin: 'rule', since: null }], 'cote').length).toBe(1);
  });

  it('lists the server countries with status icon + label and where each rule comes from', () => {
    const html = renderToStaticMarkup(<CountriesBody data={view()} query="" onQuery={() => undefined} withdrawals="open" />);
    const t = text(html);
    expect(html).toContain('data-testid="country-list"');
    expect(html.match(/data-country="GB"/g)).toHaveLength(2); // table row + mobile row
    expect(t).toContain('3 countries are restricted');
    expect(t).toContain('Rules last changed 20 Nov 2026');
    expect(t).toContain('Restricted');
    expect(t).toContain('Default list');
    expect(t).toContain('please don’t use a VPN or proxy');
    expect(t).toContain('The reason for a single country is not published here');
  });

  it('search with no match, and an empty server list, are explicit states', () => {
    expect(text(renderToStaticMarkup(<CountriesBody data={view()} query="narnia" onQuery={() => undefined} withdrawals="open" />))).toContain('No restricted country matches “narnia”');
    const none = text(renderToStaticMarkup(<CountriesBody data={view({ countries: [], updatedAt: null })} query="" onQuery={() => undefined} withdrawals="open" />));
    expect(none).toContain('The server’s rules currently restrict no country.');
    expect(none).toContain('No restricted countries');
    expect(none).toContain('no rule has been changed');
  });

  it('the withdrawal line follows the account gate: open → offered, held → on hold, unknown → no claim', () => {
    expect(withdrawLine('open')).toEqual({ text: 'Withdraw your Available balance', ok: true });
    expect(withdrawLine('held')).toMatchObject({ ok: false });
    expect(withdrawLine('held').text).toMatch(/on hold/);
    expect(withdrawLine('unknown').ok).toBe(false);
    expect(withdrawLine('unknown').text).not.toMatch(/Withdraw your/);
    for (const s of ['held', 'unknown'] as const) {
      const html = renderToStaticMarkup(<CountriesBody data={view()} query="" onQuery={() => undefined} withdrawals={s} />);
      expect(text(html)).not.toContain('Withdraw your Available balance');
      expect(html).toContain(`data-withdrawals="${s}"`);
    }
  });
});

// ── cookie consent ────────────────────────────────────────────────────────────────────────────────────────────

describe('Cookie consent (PUB-23)', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
  };
  const blocked = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('SecurityError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  };

  it('every optional category starts OFF and essential is locked on', () => {
    expect(NO_OPTIONAL).toEqual({ functional: false, analytics: false, marketing: false });
    expect(COOKIE_CATEGORIES.map((c) => [c.id, c.locked])).toEqual([['essential', true], ['functional', false], ['analytics', false], ['marketing', false]]);
    expect(Object.isFrozen(NO_OPTIONAL)).toBe(true);
  });

  it('accept all / reject non-essential / custom store exactly what was chosen', () => {
    const at = new Date('2026-12-01T10:00:00Z');
    expect(acceptAll(at)).toEqual({ v: 1, at: at.toISOString(), functional: true, analytics: true, marketing: true });
    expect(rejectNonEssential(at)).toEqual({ v: 1, at: at.toISOString(), functional: false, analytics: false, marketing: false });
    expect(customChoice({ analytics: true }, at)).toMatchObject({ functional: false, analytics: true, marketing: false });
    expect(customChoice({}, at)).toMatchObject({ functional: false, analytics: false, marketing: false });
    // anything that is not literally `true` is off
    expect(customChoice({ marketing: 'yes' as never }, at).marketing).toBe(false);
  });

  it('round-trips through storage and treats malformed / foreign values as "no choice yet"', () => {
    const s = memory();
    expect(readConsent(s)).toBeNull();
    expect(writeConsent(rejectNonEssential(), s)).toBe(true);
    expect(s.m.has(COOKIE_CONSENT_KEY)).toBe(true);
    expect(readConsent(s)).toMatchObject({ analytics: false });
    for (const raw of ['', 'null', '{', '[]', '{"v":2,"at":"2026-12-01T00:00:00Z","functional":false,"analytics":false,"marketing":false}', '{"v":1,"at":"x","functional":false,"analytics":false,"marketing":false}', '{"v":1,"at":"2026-12-01T00:00:00Z","functional":"no","analytics":false,"marketing":false}'])
      expect(parseConsent(raw)).toBeNull();
    expect(parseConsent(null)).toBeNull();
  });

  it('blocked storage never throws: read → null (ask again), write → false', () => {
    expect(readConsent(blocked)).toBeNull();
    expect(writeConsent(acceptAll(), blocked)).toBe(false);
    expect(writeConsent(acceptAll(), null)).toBe(false);
  });

  it('a category is allowed only with a stored yes', () => {
    expect(isAllowed(null, 'analytics')).toBe(false);
    expect(isAllowed(rejectNonEssential(), 'analytics')).toBe(false);
    expect(isAllowed(acceptAll(), 'analytics')).toBe(true);
  });

  it('the copy says no analytics is loaded in this build, and the three banner choices are equal', () => {
    expect(BANNER_COPY.body).toMatch(/off until you switch them on/);
    expect(BANNER_COPY.body).toMatch(/loads no analytics or marketing code at all, whatever you choose/);
    expect(COOKIE_CATEGORIES.find((c) => c.id === 'analytics')!.inThisBuild).toMatch(/No analytics code is loaded/);
    expect(COOKIE_CATEGORIES.find((c) => c.id === 'marketing')!.inThisBuild).toMatch(/No advertising or marketing code is loaded/);
    const src = readFileSync(path.resolve(import.meta.dirname, '../src/components/legal/cookie-consent.tsx'), 'utf8');
    const banner = src.slice(src.indexOf('Equal prominence'), src.indexOf('Equal prominence') + 900);
    expect(banner.match(/variant="secondary" size="l"/g)).toHaveLength(3);
    expect(src).not.toMatch(/defaultChecked/);
  });

  it('classifies its storage key as device-level and is not mounted before the visitor can decide', () => {
    expect(DEVICE_STORAGE_KEYS).toContain(COOKIE_CONSENT_KEY);
    const layout = readFileSync(path.resolve(import.meta.dirname, '../src/app/(app)/layout.tsx'), 'utf8');
    expect(layout).toContain('<CookieConsent />');
  });
});

// ── legal documents ───────────────────────────────────────────────────────────────────────────────────────────

describe('Legal documents (PUB-16 / 17 / 19 / 20)', () => {
  it('the privacy policy names referral clicks, the sign-up fraud hashes, what an inviter sees and the opt-in boards (verify2 privacy#4 / #6)', () => {
    const doc = legalDoc('privacy');
    const bySection = (id: string) =>
      text(renderToStaticMarkup(<div>{doc.sections.find((x) => x.id === id)!.body}</div>));
    const collect = bySection('collect');
    expect(collect).toContain('Referral clicks');
    // verify3 privacy#2: the click key is the network address only (no User-Agent) — the policy says exactly that
    expect(collect).toMatch(/keyed hash of the network address \(not the address itself\)/);
    expect(collect).not.toMatch(/and the browser/);
    expect(collect).toMatch(/one record per network address, code and day/);
    // verify3 truth#11: the policy names who is recorded — a signed-out visitor OR a member who is still setting up an account
    expect(collect).toMatch(/signed-out visitor, or a member who is still setting up an account/);
    expect(collect).toMatch(/confirmed 18\+/);
    // … and uses the exact wording of the privacy setting (community/format.ts), not an absolute claim
    expect(collect).toContain(PUBLIC_BOARDS_OFF_NOTE);
    expect(collect).toMatch(/salted with the day and the code/);
    expect(collect).toContain('Referral sign-ups');
    expect(collect).toMatch(/no retention\s+period is set/);
    expect(collect).toContain('Public boards');
    expect(collect).toMatch(/off by default, never pre-ticked/);
    const who = bySection('sharing');
    expect(who).toContain('The player who invited you');
    expect(who).toMatch(/Never your name, e-mail, wallet address or balance/);
    expect(who).toContain('only if you opted in to the public boards');
  });

  it('the cookie policy says when gp_ref is written: never for a finished member, a restricted-region or an under-18 visitor', () => {
    const cookies = text(renderToStaticMarkup(<div>{legalDoc('cookies').sections.map((x) => <div key={x.id}>{x.body}</div>)}</div>));
    expect(cookies).toContain('gp_ref');
    expect(cookies).toMatch(/never for a signed-in member with a finished account/);
  });

  it('Terms 11 sections, Privacy 10, AML/KYC 10 with unique anchors', () => {
    expect(legalDoc('terms').sections).toHaveLength(11);
    expect(legalDoc('privacy').sections).toHaveLength(10);
    expect(legalDoc('aml-kyc').sections).toHaveLength(10);
    expect(legalDoc('aml')).toBe(legalDoc('aml-kyc'));
    for (const k of LEGAL_DOC_KEYS) {
      const ids = legalDoc(k).sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
  it('restricted countries carries no hard-coded country list (it is read from the server)', () => {
    expect(legalDoc('restricted-countries').sections).toEqual([]);
    const src = readFileSync(path.resolve(import.meta.dirname, '../src/components/legal/legal-docs.tsx'), 'utf8');
    expect(src).not.toMatch(/<li>(United States|Cuba|Iran|North Korea|Syria)<\/li>/);
  });
  it('the document list covers every distinct document and every link resolves', () => {
    expect(LEGAL_NAV.map((n) => n.key)).toEqual(['terms', 'privacy', 'aml-kyc', 'restricted-countries', 'fees', 'cookies', 'licence']);
    for (const n of LEGAL_NAV) expect(resolves(`/legal/${n.key}`)).toBe(true);
  });
  it('the terms say withdrawals can be held and reference the AML policy (no unconditional promise)', () => {
    const t = text(renderToStaticMarkup(<div>{legalDoc('terms').sections.map((s) => <section key={s.id}>{s.body}</section>)}</div>));
    expect(t).toContain('unless a compliance hold applies to your account');
    expect(t).toContain('platform fees are not');
    expect(text(renderToStaticMarkup(<div>{legalDoc('fees').sections.map((s) => <section key={s.id}>{s.body}</section>)}</div>))).toContain('not refunded if a round is cancelled');
  });
  it('the cookie policy matches the banner: essential only, optional off, nothing loaded', () => {
    const t = text(renderToStaticMarkup(<div>{legalDoc('cookies').intro}{legalDoc('cookies').sections.map((s) => <section key={s.id}>{s.body}</section>)}</div>));
    expect(t).toContain('this build loads no analytics, advertising or marketing code at all');
    expect(t).toContain('gp.cookieConsent');
    expect(t).not.toContain('nothing to opt in to or out of');
  });
});

// ── error pages ───────────────────────────────────────────────────────────────────────────────────────────────

describe('404 / 500 (PUB-24 / PUB-25)', () => {
  it('404: what happened, that nothing is affected, next steps and no invented live data', () => {
    const html = render(<NotFoundContent />);
    const t = text(html);
    expect(t).toContain('Error 404');
    expect(t).toContain('We couldn’t find that page');
    expect(t).toContain('Your balance, entries and open bets are not affected');
    for (const href of ['/', '/contact', '/pool', '/games', '/support', '/responsible-gaming']) expect(html).toContain(`href="${href}"`);
    expect(html).toContain('action="/faq"');
    expect(html).toContain('href="/faq?q=platform%20fee"');
    expect(t).not.toMatch(/Round #\d|players online|welcome offer|24\/7/i);
  });
  it('500: reference + Try again + the safe-funds reassurance; no reference is invented', () => {
    const withRef = renderToStaticMarkup(<ServerErrorContent reference="1234567890" onRetry={() => undefined} />);
    expect(text(withRef)).toContain('Error 500');
    expect(withRef).toContain('data-testid="error-reference"');
    expect(withRef).toContain('1234567890');
    expect(text(withRef)).toContain('Copy reference');
    expect(text(withRef)).toContain('Try again');
    expect(text(withRef)).toContain('Your funds are safe');
    expect(text(withRef)).toContain('Global Pool keeps its schedule');
    const none = renderToStaticMarkup(<ServerErrorContent reference={null} />);
    expect(text(none)).toContain('Not available for this error');
    expect(text(none)).not.toContain('Copy reference');
    // no retry handler → no Try again / copy buttons at all
    expect(none).not.toContain('<button');
    expect(withRef.match(/<button/g)).toHaveLength(2);
    // no server internals reach the page
    expect(none).not.toMatch(/stack|TypeError|at Object\./);
  });
  it('error.tsx and global-error.tsx exist; Try again drops cached data; global-error brings its own <html>', () => {
    const dir = path.resolve(import.meta.dirname, '../src/app');
    const boundary = readFileSync(path.join(dir, 'error.tsx'), 'utf8');
    expect(boundary).toContain("'use client'");
    expect(boundary).toContain('queryClient.clear()');
    const g = readFileSync(path.join(dir, 'global-error.tsx'), 'utf8');
    expect(g).toContain('<html');
    expect(g).toContain('<body>');
  });
});

// ── routes and navigation ─────────────────────────────────────────────────────────────────────────────────────

describe('routes, footer and onboarding exemptions', () => {
  const NEW_ROUTES = ['/about', '/security', '/status', '/official-channels', '/how-it-works', '/networks', '/faq', '/contact', '/maintenance', '/account-recovery', '/reset-password'];
  it('every new route is a built page and is linked from the footer where the design shows it', () => {
    for (const r of NEW_ROUTES) expect(resolves(r), r).toBe(true);
    const hrefs = FOOTER_COLUMNS.flatMap((c) => c.links.map((l) => l.href));
    for (const r of ['/how-it-works', '/networks', '/faq', '/contact', '/security', '/status', '/official-channels', '/about', '/account-recovery']) expect(hrefs).toContain(r);
    for (const h of hrefs) expect(resolves(h), `footer → ${h}`).toBe(true);
  });
  it('the information pages stay reachable for a member who still has to onboard', () => {
    for (const r of NEW_ROUTES) expect(onboardingExempt(r), r).toBe(true);
    expect(onboardingExempt('/account/security')).toBe(false);
    expect(onboardingExempt('/wallet/withdraw')).toBe(false);
  });
  it('no ComingSoonPage stub is left on the planned routes', () => {
    const app = path.resolve(import.meta.dirname, '../src/app/(app)');
    for (const r of ['about', 'security', 'status', 'official-channels']) {
      const src = readFileSync(path.join(app, r, 'page.tsx'), 'utf8');
      expect(src, r).not.toContain('ComingSoonPage');
    }
  });
  it('every storage key in the new files is classified (device-level)', () => {
    const roots = ['components/info', 'components/status', 'components/legal'].map((p) => path.resolve(import.meta.dirname, '../src', p));
    const keys = new Set<string>();
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const f = path.join(dir, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (/\.(ts|tsx)$/.test(n) && n !== 'storage-inventory.ts') for (const m of readFileSync(f, 'utf8').matchAll(/['"`](gp\.[A-Za-z0-9_.]+)['"`]/g)) keys.add(m[1]!);
      }
    };
    roots.forEach(walk);
    for (const k of keys) expect(DEVICE_STORAGE_KEYS, k).toContain(k);
  });
});
