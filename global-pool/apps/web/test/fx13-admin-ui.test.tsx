/**
 * fx13 (wave-3 admin verification, pass 2): the shared admin building blocks and the pure helpers behind the fixes.
 *
 *   truth#0   no reason category is pre-selected; one must be chosen whenever a dialog offers categories
 *   truth#1   a failed write says "nothing was changed" ONLY for a definite 4xx
 *   truth#2   no "IT security was alerted / notified" claim on the sign-in screens
 *   truth#5/6 one request at a time; the form resets on the open transition only
 *   truth#12  a 401 / 403 on a refresh unmounts the data; "Live" labels follow the query state
 *   truth#13  an offline (paused) query says so instead of showing a skeleton forever
 *   truth#15  a click on a control inside a row does not also open the row
 *   truth#16  scroll regions (horizontal) and the histogram's table twin
 *   truth#22  the command palette honours `allOf`
 *   runner#4  raw request targets become titles in the inbox
 *   runner#10 "test USDT" on the chain console
 *
 * These are static-markup / pure-function tests (the web unit environment has no DOM). The behaviours that need a browser —
 * the in-flight guard, the focus move, the keyboard walk, the policy-row layout — run in `e2e/fx13-admin-ui.spec.ts`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/games',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));

import { approvalSummaryTitle, approvalTargetTitle, humanizeKey } from '@/components/admin-a/approval-titles';
import { adminConnectionCopy } from '@/components/admin-a/connection-banner';
import { ADMIN_NAV, adminDestinations, navChildAllowed } from '@/components/admin-a/nav-config';
import {
  CopyHash,
  DataTable,
  OfflinePanel,
  QueryView,
  RevealRegion,
  ScrollX,
  StaleBanner,
  isAuthFailure,
  isInteractiveRowClick,
  liveCaption,
  liveState,
  type Column,
} from '@/components/admin-b/primitives';
import {
  EMPTY_REASON_VALUES,
  OUTCOME_UNKNOWN_MESSAGE,
  adminWriteErrorMessage,
  adminWriteErrorToast,
  categoryRequired,
  createSubmitGuard,
  shouldResetOnOpen,
  submitFailureSurface,
} from '@/components/admin-b/reason-logic';
import { serverErrorMessage } from '@/components/admin-b/reason-dialog';
import { testUsdt } from '@/components/admin/blockchain/format';
import { Histogram } from '@/components/admin/games/charts';
import { deviationText } from '@/components/admin/games/format';
import { isOverflowing, scrollRegionAttrs } from '@/components/ui/scroll-region';
import { ApiNetworkError, ApiRequestError, ApiTimeoutError } from '@/lib/api/client';

const apiErr = (status: number, code = 'X', message = 'The API says no.') =>
  new ApiRequestError(status, '/admin/x', message, code, 'req-9', undefined, undefined);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
const html = (ui: React.ReactElement) =>
  renderToStaticMarkup(<QueryClientProvider client={client()}>{ui}</QueryClientProvider>);

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(f)) out.push(p);
  }
  return out;
}
const SRC = join(__dirname, '..', 'src');
const ADMIN_FILES = ['components/admin', 'components/admin-a', 'components/admin-b'].flatMap((d) =>
  walk(join(SRC, d)),
);

// ── truth#0 ────────────────────────────────────────────────────────────────────────────────────

describe('truth#0 — no reason category is pre-selected', () => {
  it('the empty form value is "" and a category is required whenever categories are offered', () => {
    expect(EMPTY_REASON_VALUES.reasonCategory).toBe('');
    expect(categoryRequired(['Hot wallet topped up', 'Other'])).toBe(true);
    expect(categoryRequired([])).toBe(false);
    expect(categoryRequired(undefined)).toBe(false);
  });
  it('the shared dialog never reads categories[0] as a default (source guard on every admin component)', () => {
    for (const f of ADMIN_FILES) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/categories\??\.?\[0\]/);
      expect(src, f).not.toMatch(/reasonCategory:\s*[A-Z_]+_CATEGORIES\[0\]/);
    }
  });
  it('the dialog requires the choice (schema) and disables confirm until it is made', () => {
    const src = readFileSync(join(SRC, 'components/admin-b/reason-dialog.tsx'), 'utf8');
    expect(src).toMatch(/Choose a reason category/);
    expect(src).toMatch(/disabled=\{needsCategory \|\| Boolean\(blockedBecause\)\}/);
    expect(src).toMatch(/placeholder="Choose a category"/);
  });
});

// ── truth#1 ────────────────────────────────────────────────────────────────────────────────────

describe('truth#1 — a failed write only says "nothing was changed" when that is known', () => {
  it('a definite 4xx keeps the API message; the toast adds "Nothing was changed."', () => {
    const e = apiErr(422, 'VALIDATION_FAILED', 'The reason is too short');
    expect(adminWriteErrorMessage(e)).toBe('The reason is too short');
    expect(adminWriteErrorToast(e)).toBe('The reason is too short. Nothing was changed.');
    expect(serverErrorMessage(e)).toBe('The reason is too short');
  });
  it('a timeout, a network drop, a 5xx / 408 and an in-flight 409 may already have been applied', () => {
    const unknown: unknown[] = [
      new ApiTimeoutError('/admin/x', 20_000),
      new ApiNetworkError('/admin/x'),
      new Error('x'),
      apiErr(500, 'INTERNAL'),
      apiErr(503, 'SERVICE_UNAVAILABLE'),
      apiErr(504, 'HTTP_ERROR'),
      apiErr(408, 'HTTP_ERROR'),
      apiErr(409, 'CONFLICT'),
    ];
    for (const e of unknown) {
      expect(adminWriteErrorMessage(e)).toContain(OUTCOME_UNKNOWN_MESSAGE);
      expect(adminWriteErrorMessage(e)).not.toMatch(/Nothing was changed/i);
      expect(adminWriteErrorToast(e)).not.toMatch(/Nothing was changed/i);
      expect(adminWriteErrorToast(e)).toMatch(/may already have been applied/);
      expect(adminWriteErrorToast(e)).toMatch(/request list or the audit log/);
    }
    // the reference of a server error is kept for support
    expect(adminWriteErrorMessage(apiErr(500, 'INTERNAL'))).toContain('(ref req-9)');
  });
  it('a 409 that is not an in-flight conflict (already decided) is a definite answer', () => {
    expect(adminWriteErrorMessage(apiErr(409, 'ALREADY_DECIDED', 'Already decided.'))).toBe('Already decided.');
  });
  it('no admin source prints "nothing was changed" for a failure it cannot know (source guard)', () => {
    const allowed = [
      // read-only / refused-before-acting contexts where it is true by construction
      'admin/marketing/item-pages.tsx',
      'admin-b/primitives.tsx',
      'admin/games/pf-page.tsx',
      'admin/compliance/shared.tsx',
      'admin/blockchain/change-requests.tsx',
      'admin-b/reason-logic.ts',
      // the definite-4xx branch of the comment form (the unknown-outcome branch has its own text)
      'admin/marketing/workspace.tsx',
    ];
    for (const f of ADMIN_FILES) {
      if (allowed.some((a) => f.endsWith(a))) continue;
      const src = readFileSync(f, 'utf8');
      // "— nothing was changed." after an expired / rejected / withdrawn request is a status line, not a failure message
      const hits = [...src.matchAll(/[^\n]*nothing was changed[^\n]*/gi)].map((m) => m[0]).filter(
        (l) => !/Nobody decided|Withdrawn|Rejected|Closes your own request|Too many incorrect codes/.test(l) && !/\$\{[^}]*(expiredAfter|decidedBy)/.test(l),
      );
      expect(hits, f).toEqual([]);
    }
  });
});

// ── truth#2 ────────────────────────────────────────────────────────────────────────────────────

describe('truth#2 — the sign-in screens do not claim an alert nobody receives', () => {
  it('no "IT security … alerted / notified" claim anywhere in the admin console', () => {
    for (const f of ADMIN_FILES) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/IT security (has already been |was |is )?(alerted|notified)/i);
      expect(src, f).not.toMatch(/(?<!nobody |not |no one )\b(was|is|were) (alerted|notified) automatically/i);
    }
  });
  it('the lockout says what is recorded and that the minutes are the default', () => {
    const src = readFileSync(join(SRC, 'components/admin-a/login.tsx'), 'utf8');
    expect(src).toMatch(/recorded in the audit log/);
    expect(src).toMatch(/15 minutes by default/);
  });
});

describe('truth#3 — no MLRO process is presented that does not exist', () => {
  it('MLRO appears only in a sentence that says there is no such queue', () => {
    for (const f of ADMIN_FILES) {
      const src = readFileSync(f, 'utf8');
      for (const line of src.split('\n').filter((l) => /MLRO/.test(l))) expect(line, f).toMatch(/no MLRO queue exists/);
      expect(src, f).not.toMatch(/Escalate to MLRO|Escalates the alert to the MLRO/);
    }
  });
});

// ── truth#5 / truth#6 ──────────────────────────────────────────────────────────────────────────

describe('truth#5 — one request at a time', () => {
  it('a second submit in the same tick never calls the handler; nothing is sent after a success', async () => {
    const g = createSubmitGuard();
    let calls = 0;
    let release: () => void = () => undefined;
    const slow = () =>
      new Promise<void>((resolve) => {
        calls += 1;
        release = resolve;
      });
    const first = g.run(slow);
    const second = g.run(slow); // double click / double Enter
    expect(g.inFlight).toBe(true);
    release();
    expect(await second).toEqual({ ran: false });
    expect((await first).ran).toBe(true);
    expect(calls).toBe(1);
    // the request succeeded: a late click in the closing animation sends nothing
    expect(g.succeeded).toBe(true);
    expect(await g.run(slow)).toEqual({ ran: false });
    expect(calls).toBe(1);
    // reopened: a new decision may be submitted
    g.reset();
    const third = g.run(() => Promise.resolve('ok'));
    expect(await third).toEqual({ ran: true, value: 'ok' });
  });
  it('a failed request leaves the guard open for a retry', async () => {
    const g = createSubmitGuard();
    await expect(g.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(g.inFlight).toBe(false);
    expect(g.succeeded).toBe(false);
    expect((await g.run(() => Promise.resolve(1))).ran).toBe(true);
  });
  it('a failure after our own success is ignored; otherwise it lands on the form, or in a toast once the form is gone', () => {
    expect(submitFailureSurface({ succeededBefore: true, formGone: true })).toBe('ignore');
    expect(submitFailureSurface({ succeededBefore: true, formGone: false })).toBe('ignore');
    expect(submitFailureSurface({ succeededBefore: false, formGone: true })).toBe('toast');
    expect(submitFailureSurface({ succeededBefore: false, formGone: false })).toBe('form');
  });
});

describe('truth#6 — the form resets on the open transition only', () => {
  it('closed → open resets; a re-render while open (a new categories array) does not', () => {
    expect(shouldResetOnOpen(false, true)).toBe(true);
    expect(shouldResetOnOpen(true, true)).toBe(false);
    expect(shouldResetOnOpen(true, false)).toBe(false);
    expect(shouldResetOnOpen(false, false)).toBe(false);
  });
  it('the reset effect does not depend on `categories` (source guard)', () => {
    const src = readFileSync(join(SRC, 'components/admin-b/reason-dialog.tsx'), 'utf8');
    expect(src).not.toMatch(/\[open, categories/);
    expect(src).toMatch(/shouldResetOnOpen\(wasOpen\.current, open\)/);
  });
});

// ── truth#12 / truth#13 ────────────────────────────────────────────────────────────────────────

type Q = Parameters<typeof QueryView<{ who: string }>>[0]['query'];
const base = (over: Partial<Q>): Q => ({
  data: undefined,
  isPending: false,
  isError: false,
  error: null,
  refetch: () => undefined,
  ...over,
});
const PLAYER_DATA = { who: 'player-level-data-visible' };
const view = (query: Q) =>
  html(<QueryView query={query}>{(d: { who: string }) => <p>{d.who}</p>}</QueryView>);

describe('truth#12 / security#14 — QueryView on a failed refresh', () => {
  it('a 403 refresh unmounts the data and shows the "can’t open this page" panel', () => {
    const out = view(base({ data: PLAYER_DATA, isError: true, error: apiErr(403, 'FORBIDDEN') }));
    expect(out).not.toContain('player-level-data-visible');
    expect(text(out)).toMatch(/Your role can’t open this page/);
    expect(out).not.toMatch(/Try again|Retry/);
  });
  it('a 401 refresh unmounts the data too (the session ended)', () => {
    const out = view(base({ data: PLAYER_DATA, isError: true, error: apiErr(401, 'UNAUTHENTICATED') }));
    expect(out).not.toContain('player-level-data-visible');
    expect(text(out)).toMatch(/Your admin session has ended/);
  });
  it('a 500 refresh keeps the data with a stale banner (the first-load rule is unchanged)', () => {
    const out = view(base({ data: PLAYER_DATA, isError: true, error: apiErr(500, 'INTERNAL'), dataUpdatedAt: Date.parse('2026-12-01T10:00:00Z') }));
    expect(out).toContain('player-level-data-visible');
    expect(text(out)).toMatch(/Could not refresh — showing data from 10:00/);
  });
  it('isAuthFailure is true for 401 / 403 only', () => {
    expect(isAuthFailure(apiErr(401))).toBe(true);
    expect(isAuthFailure(apiErr(403))).toBe(true);
    expect(isAuthFailure(apiErr(500))).toBe(false);
    expect(isAuthFailure(new Error('x'))).toBe(false);
  });
  it('the "Live" label follows the query: only a healthy, online refresh is live', () => {
    expect(liveState({ isError: false, fetchStatus: 'fetching' })).toBe('live');
    expect(liveState({ isError: false, fetchStatus: 'idle' })).toBe('live');
    expect(liveState({ isError: true, fetchStatus: 'idle' })).toBe('stale');
    expect(liveState({ isError: false, fetchStatus: 'paused' })).toBe('offline');
    expect(liveCaption('live', '10:00 UTC')).toBe('Live · refreshed 10:00 UTC');
    expect(liveCaption('stale', '10:00 UTC')).toMatch(/^Not live: the last refresh failed · data from 10:00 UTC/);
    expect(liveCaption('offline', '10:00 UTC')).toMatch(/^Not live: you are offline/);
    expect(liveCaption('stale', '10:00 UTC')).not.toMatch(/^Live/);
  });
});

describe('truth#13 — offline', () => {
  it('a first load that is paused offline says "You are offline", not a skeleton', () => {
    const out = view(base({ isPending: true, fetchStatus: 'paused' }));
    expect(text(out)).toMatch(/You are offline/);
    expect(out).not.toMatch(/Loading…/);
    expect(out).toContain('data-testid="offline-panel"');
  });
  it('a paused refresh keeps the data and says the figures may be old', () => {
    const out = view(base({ data: PLAYER_DATA, fetchStatus: 'paused', dataUpdatedAt: Date.parse('2026-12-01T10:00:00Z') }));
    expect(out).toContain('player-level-data-visible');
    expect(text(out)).toMatch(/You are offline — showing data from 10:00/);
    expect(text(out)).toMatch(/may be out of date/);
  });
  it('a normal pending query still shows the skeleton', () => {
    const out = view(base({ isPending: true, fetchStatus: 'fetching' }));
    expect(text(out)).toMatch(/Loading…/);
  });
  it('the offline panel and banner render on their own', () => {
    expect(text(html(<OfflinePanel onRetry={() => undefined} />))).toMatch(/Try again/);
    expect(text(html(<StaleBanner offline />))).toMatch(/You are offline/);
  });
  it('the admin shell banner says what matters to an admin', () => {
    const c = adminConnectionCopy(true, new Date('2026-12-01T10:00:00Z'));
    expect(c.title).toBe('You are offline');
    expect(c.body).toMatch(/10:00/);
    expect(c.body).toMatch(/request list or the audit log/);
    expect(adminConnectionCopy(false, null).title).toBe('The API is not answering');
  });
});

// ── truth#15 / truth#16 ────────────────────────────────────────────────────────────────────────

describe('truth#15 — a control inside a row does not open the row', () => {
  const el = (matches: unknown) => ({ closest: () => matches });
  const row = (contains: boolean) => ({ contains: () => contains });
  it('a click on a link / button / input inside the row is its own action', () => {
    const hit = { hasAttribute: () => false };
    expect(isInteractiveRowClick(el(hit), row(true))).toBe(true);
  });
  it('the row’s own keyboard button (data-row-action) still opens it', () => {
    const rowButton = { hasAttribute: (n: string) => n === 'data-row-action' };
    expect(isInteractiveRowClick(el(rowButton), row(true))).toBe(false);
  });
  it('plain text in a cell, or a control outside the row, opens the row as before', () => {
    expect(isInteractiveRowClick(el(null), row(true))).toBe(false);
    expect(isInteractiveRowClick({}, row(true))).toBe(false);
    expect(isInteractiveRowClick(null, row(true))).toBe(false);
    expect(isInteractiveRowClick(el({ hasAttribute: () => false }), row(false))).toBe(false);
  });
  it('CopyHash and the explorer link stop the click from reaching the row', () => {
    expect(readFileSync(join(SRC, 'components/admin-b/primitives.tsx'), 'utf8')).toMatch(/e\.stopPropagation\(\);\s*void copyToClipboard/);
    expect(readFileSync(join(SRC, 'components/admin/blockchain/primitives.tsx'), 'utf8')).toMatch(/onClick=\{\(e\) => e\.stopPropagation\(\)\}/);
    expect(html(<CopyHash value="0xabcdef0123456789abcdef0123456789abcdef01" label="transaction hash" />)).toMatch(/Copy transaction hash/);
  });
});

describe('truth#16 — scroll regions and the chart twin', () => {
  it('a box that overflows sideways is measured on the x axis', () => {
    expect(isOverflowing({ scrollHeight: 100, clientHeight: 100, scrollWidth: 900, clientWidth: 400 }, 'x')).toBe(true);
    expect(isOverflowing({ scrollHeight: 100, clientHeight: 100, scrollWidth: 400, clientWidth: 400 }, 'x')).toBe(false);
    expect(isOverflowing({ scrollHeight: 300, clientHeight: 100, scrollWidth: 400, clientWidth: 400 }, 'y')).toBe(true);
    expect(isOverflowing({ scrollHeight: 300, clientHeight: 100 })).toBe(true);
  });
  it('an overflowing region is focusable and named; a fitting one is an ordinary box', () => {
    expect(scrollRegionAttrs(true, { label: 'Sessions (scrolls sideways)' })).toEqual({
      tabIndex: 0,
      role: 'region',
      'aria-label': 'Sessions (scrolls sideways)',
      'aria-labelledby': undefined,
    });
    expect(scrollRegionAttrs(false, { label: 'x' })).toEqual({});
  });
  it('DataTable and ScrollX keep the wrapper a plain box until it really overflows (no stray tab stop in the markup)', () => {
    type R = { id: string; a: string };
    const cols: Column<R>[] = [{ key: 'a', header: 'A', cell: (r) => r.a }];
    const out = html(<DataTable caption="Sessions" columns={cols} rows={[{ id: '1', a: 'x' }]} rowKey={(r) => r.id} />);
    expect(out).toMatch(/overflow-x-auto/);
    expect(out).not.toMatch(/role="region"/);
    expect(html(<ScrollX label="T"><table /></ScrollX>)).not.toMatch(/tabindex/i);
  });
  it('the wrapper wiring is in the source of DataTable, ScrollX, SettingsTable and the stats table', () => {
    const prim = readFileSync(join(SRC, 'components/admin-b/primitives.tsx'), 'utf8');
    expect(prim).toMatch(/useScrollRegion<HTMLDivElement>\('x'\)/);
    expect(prim).toMatch(/scrollRegionAttrs\(overflowing, \{ label: `\$\{caption\} \(scrolls sideways\)` \}\)/);
    expect(readFileSync(join(SRC, 'components/admin/games/config-page.tsx'), 'utf8')).toMatch(/useScrollRegion<HTMLDivElement>\('x'\)/);
    expect(readFileSync(join(SRC, 'components/admin/games/stats-page.tsx'), 'utf8')).toMatch(/<ScrollX label="Per-title performance">/);
  });
  it('the Pool Dice histogram has a table twin with one row per bin (from, to, rolls)', () => {
    const bins = Array.from({ length: 20 }, (_, i) => ({
      from: (i * 5).toFixed(2),
      to: (i * 5 + 4.99).toFixed(2),
      count: i + 1,
    }));
    const out = html(<Histogram bins={bins} expected="10" label="Roll distribution" />);
    expect(out).toContain('data-testid="histogram-table"');
    // inside a clipped `.sr-only` box: a bare sr-only <table> is as wide as its content and widened the page at 390 px
    expect(out).toMatch(/<div class="sr-only">\s*<table data-testid="histogram-table"/);
    expect(out.match(/<tr>/g)?.length).toBe(21); // header + 20 bins
    expect(out).toMatch(/<th scope="col">From<\/th><th scope="col">To<\/th><th scope="col">Rolls<\/th>/);
    expect(out).toMatch(/<td>95\.00<\/td><td>99\.99<\/td><td>20<\/td>/);
  });
});

describe('truth#14 — a row that opens its detail elsewhere moves focus to it', () => {
  it('RevealRegion is a named, programmatically focusable section (no tab stop)', () => {
    const out = html(<RevealRegion label="Case AML-7K2Q detail" token={0}><p>x</p></RevealRegion>);
    expect(out).toMatch(/<section[^>]*tabindex="-1"/);
    expect(out).toMatch(/aria-label="Case AML-7K2Q detail"/);
  });
  it('every page that opens a detail elsewhere wires it (source guard)', () => {
    const wired = [
      'components/admin/compliance/sanctions-page.tsx',
      'components/admin/compliance/cases-page.tsx',
      'components/admin/games/history-page.tsx',
      'components/admin/games/rounds-page.tsx',
      'components/admin/affiliates/payouts-page.tsx',
      'components/admin/affiliates/fraud-page.tsx',
      'components/admin/affiliates/commissions-page.tsx',
    ];
    for (const f of wired) {
      const src = readFileSync(join(SRC, f), 'utf8');
      expect(src, f).toMatch(/<RevealRegion/);
      expect(src, f).toMatch(/bumpReveal\(\)/);
    }
  });
});

// ── truth#22 / runner#4 / runner#10 ────────────────────────────────────────────────────────────

describe('truth#22 — the command palette honours allOf', () => {
  it('adminDestinations carries allOf for the self-exclusion register (rg.read AND aml.read)', () => {
    const d = adminDestinations().find((x) => x.href === '/admin/compliance/self-exclusion');
    expect(d?.allOf).toEqual(['rg.read']);
    const has = (perms: string[]) => (p: string) => perms.includes(p);
    expect(navChildAllowed(d!, has(['aml.read']))).toBe(false);
    expect(navChildAllowed(d!, has(['aml.read', 'rg.read']))).toBe(true);
    // every nav child's allOf survives into the destinations list
    const children = ADMIN_NAV.flatMap((g) => g.children ?? []).filter((c) => c.allOf);
    for (const c of children) expect(adminDestinations().find((x) => x.href === c.href)?.allOf).toEqual(c.allOf);
  });
});

describe('runner#4 — the inbox prints titles, not raw keys', () => {
  const item = (action: string, targetId: string, label: string, payload: Record<string, unknown> = {}) => ({
    action,
    targetId,
    payload,
    summary: `${label} · ${targetId}`,
  });
  it('maps game slugs, the maintenance key and country codes to names', () => {
    expect(approvalSummaryTitle(item('games.config.change', 'orbit-rush', 'Change game configuration'))).toBe(
      'Change game configuration · Orbit Rush',
    );
    expect(approvalSummaryTitle(item('games.status.change', 'pool-dice', 'Change game status'))).toBe(
      'Change game status · Pool Dice',
    );
    expect(approvalSummaryTitle(item('system.maintenance.change', 'status.maintenance', 'Change maintenance mode'))).toBe(
      'Change maintenance mode · Maintenance mode',
    );
    expect(approvalSummaryTitle(item('compliance.geo_rule.change', 'PT', 'Change a restricted country'))).toBe(
      'Change a restricted country · Portugal (PT)',
    );
  });
  it('uses the label the request carries, humanises other keys and leaves opaque ids alone', () => {
    expect(approvalSummaryTitle(item('system.flag.change', 'deposits.enabled', 'Change an operational feature flag', { label: 'New deposits' }))).toBe(
      'Change an operational feature flag · New deposits',
    );
    expect(approvalTargetTitle(item('system.api_setting.change', 'chain.rpc_timeout', 'x'))).toBe('Chain rpc timeout');
    const uuid = '3f2b8c1e-aaaa-bbbb-cccc-1234567890ab';
    expect(approvalSummaryTitle(item('chain.broadcast.retry', uuid, 'Retry broadcast', { reference: 'WD-1042' }))).toBe(
      'Retry broadcast · WD-1042',
    );
    expect(approvalSummaryTitle(item('chain.broadcast.retry', uuid, 'Retry broadcast'))).toBe(`Retry broadcast · ${uuid}`);
    expect(humanizeKey('pool.entries.enabled')).toBe('Pool entries enabled');
  });
  it('a summary that does not end with its target is returned unchanged', () => {
    expect(approvalSummaryTitle({ action: 'withdrawal.approve', targetId: 'abc', summary: 'Release flagged withdrawal WD-1 · 5 USDT' })).toBe(
      'Release flagged withdrawal WD-1 · 5 USDT',
    );
  });
});

describe('runner#10 — test USDT on the chain console', () => {
  it('a bare USDT becomes "test USDT"; an amount that already says so is left alone', () => {
    expect(testUsdt('10.00 USDT')).toBe('10.00 test USDT');
    expect(testUsdt('Minimum withdrawal: 10.00 USDT · maximum 2000.00 USDT')).toBe(
      'Minimum withdrawal: 10.00 test USDT · maximum 2000.00 test USDT',
    );
    expect(testUsdt('10.00 test USDT')).toBe('10.00 test USDT');
    expect(testUsdt('Test USDT (Arbitrum Sepolia)')).toBe('Test USDT (Arbitrum Sepolia)');
  });
});

describe('runner#3 — no deviation for a title that cannot be compared', () => {
  it('shows a dash for "Not compared" and "Not enough data", the figure otherwise', () => {
    expect(deviationText('-100.50', 'not_compared')).toBe('—');
    expect(deviationText('-100.50', 'insufficient')).toBe('—');
    expect(deviationText('-0.40', 'in_tolerance')).toBe('−0.40 pp');
    expect(deviationText('2.10', 'review')).toBe('+2.10 pp');
  });
});
