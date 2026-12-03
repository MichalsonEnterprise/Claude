/**
 * fx9 (wave-3 admin verification fixes, web UI): the shared admin building blocks and the pure helpers behind the fixes.
 *
 *   truth#3   DataTable rows have a real keyboard action (a <button> in the first cell, named after the row)
 *   truth#21  QueryView keeps the data of a failed BACKGROUND refetch on screen (children stay mounted) + a stale banner
 *   truth#20  a "country code" error is not a 2FA error; the dialog ignores dismissal while submitting
 *   truth#22  CopyHash never throws without a clipboard and announces "Copied"; 44 px targets below 768 px
 *   truth#23  the Compliance tab row and the section index follow the role's permissions
 *   truth#19  "Review change requests" opens the game that HAS the request; module requests keep their role label
 *   truth#10  the version history never prints "(pending)" for a version that is not pending
 *   truth#18  the System maintenance forms are UTC (round trip, independent of the browser's time zone)
 *   runner#3  the inbox's "Decided today" row can shrink (no overflow with the longest wave-3 label)
 *
 * These are static-markup / pure-function tests (the web unit environment has no DOM); the keyboard walk, the in-flight
 * dialog and the stale-banner-with-an-open-editor behaviour run in a real browser in `e2e/fx9-admin-ui.spec.ts`.
 */
import { Permission, ROLE_PERMISSIONS, type AdminRole } from '@gp/shared/enums';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/compliance/aml',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));

import { opensInModule } from '@/components/admin-a/four-eyes';
import { ADMIN_NAV, navChildAllowed } from '@/components/admin-a/nav-config';
import { COMPLIANCE_NAV, firstPermittedHref, permittedNav } from '@/components/admin-b/nav';
import {
  type Column,
  CopyHash,
  DataTable,
  ModuleHeader,
  QueryView,
  StaleBanner,
  copyToClipboard,
} from '@/components/admin-b/primitives';
import { serverErrorMessage, serverErrorTarget } from '@/components/admin-b/reason-dialog';
import { SYSTEM_NAV } from '@/components/admin/system/nav';
import { isoToUtcInput, utcInputToIso } from '@/components/admin/compliance/format';
import { versionTrail } from '@/components/admin/games/format';
import { SearchInput } from '@/components/ui/search-input';
import { reviewRequestsHref } from '@/lib/api/admin-games';
import { adminBKeys } from '@/lib/api/admin-b';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
const html = (ui: React.ReactElement, qc = client()) =>
  renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const apiErr = (code: string, status = 400) =>
  new ApiRequestError(status, '/admin/x', 'boom', code, 'req-1', undefined, undefined);

interface Row {
  id: string;
  ref: string;
  label: string;
}
const ROWS: Row[] = [
  { id: 'a', ref: 'SCR-12', label: 'Ivan Petrovitch Sidorov' },
  { id: 'b', ref: 'SCR-13', label: 'Maria Silva' },
  { id: 'c', ref: 'SCR-14', label: 'Jean Dupont' },
];
const COLS: Column<Row>[] = [
  { key: 'ref', header: 'Ref', cell: (r) => <span>{r.ref}</span> },
  { key: 'label', header: 'Name', cell: (r) => r.label },
];
const table = (props: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}) =>
  html(
    <DataTable<Row>
      caption="Screenings"
      columns={COLS}
      rows={ROWS}
      rowKey={(r) => r.id}
      {...props}
    />,
  );

/** Every opening tag of a <button data-row-action> with its attributes. */
const rowButtons = (h: string) => h.match(/<button[^>]*data-row-action[^>]*>/g) ?? [];

// ── truth#3 · DataTable keyboard action ──────────────────────────────────────────────────────

describe('truth#3 DataTable: a clickable row has a keyboard action', () => {
  it('without onRowClick there is no row button (nothing to open)', () => {
    expect(rowButtons(table())).toHaveLength(0);
  });

  it('with onRowClick EVERY row gets exactly one real <button type="button"> in its first cell', () => {
    const buttons = rowButtons(table({ onRowClick: () => undefined }));
    expect(buttons).toHaveLength(ROWS.length);
    for (const b of buttons) {
      expect(b).toContain('type="button"');
      // it is a normal tab stop: never removed from the tab order, no role override
      expect(b).not.toContain('tabindex="-1"');
      expect(b).not.toContain('role=');
      // the global 2 px mint focus ring (not suppressed with outline-none), pulled inside the cell
      expect(b).not.toContain('outline-none');
      expect(b).toContain('focus-visible:-outline-offset-2');
    }
  });

  it('the button is named after the row: "Open" + the first cell text (aria-labelledby = itself + the cell)', () => {
    const h = table({ onRowClick: () => undefined });
    const m = [...h.matchAll(/<button[^>]*id="([^"]+)"[^>]*data-row-action[^>]*aria-label="Open"[^>]*aria-labelledby="([^"]+)"/g)];
    expect(m).toHaveLength(ROWS.length);
    for (const [, id, labelledby] of m) {
      const [self, cell] = labelledby!.split(' ');
      expect(self).toBe(id);
      // …and the referenced cell wrapper exists and holds the first-cell content
      expect(h).toMatch(new RegExp(`<div id="${cell!.replace(/[:]/g, '\\$&')}" class="contents">`));
    }
    expect(text(h)).toContain('SCR-12');
  });

  it('rowLabel gives the button an explicit accessible name', () => {
    const h = table({
      onRowClick: () => undefined,
      rowLabel: (r) => `Open sanctions screening ${r.ref}`,
    });
    expect(h).toContain('aria-label="Open sanctions screening SCR-12"');
    expect(h).toContain('aria-label="Open sanctions screening SCR-14"');
    expect(h).not.toContain('aria-labelledby');
  });

  it('aria-pressed follows selectedKey when the table has one, and is absent when it does not', () => {
    const selected = table({ onRowClick: () => undefined, selectedKey: 'b' });
    const pressed = rowButtons(selected).map((b) => /aria-pressed="(true|false)"/.exec(b)?.[1]);
    expect(pressed).toEqual(['false', 'true', 'false']);
    // no selectedKey prop (rows open a drawer): a plain button, no pressed state
    for (const b of rowButtons(table({ onRowClick: () => undefined }))) expect(b).not.toContain('aria-pressed');
  });

  it('rowAction="none" (rows that already carry an explicit per-row button) adds no second tab stop', () => {
    expect(rowButtons(table({ onRowClick: () => undefined, rowAction: 'none' }))).toHaveLength(0);
  });

  it('a link row (rowHref) keeps its link and gets no extra button', () => {
    const h = table({ rowHref: (r) => `/admin/x/${r.id}`, onRowClick: undefined });
    expect(rowButtons(h)).toHaveLength(0);
    expect(h).toContain('href="/admin/x/a"');
  });

  it('the button never intercepts the mouse: links and copy buttons inside the first cell keep working', () => {
    for (const b of rowButtons(table({ onRowClick: () => undefined }))) expect(b).toContain('pointer-events-none');
  });

  it('the phone list keeps its own button per row', () => {
    const h = table({
      onRowClick: () => undefined,
      mobileCard: (r) => <span>{r.label}</span>,
    });
    // phone list buttons (no data-row-action) + one table button per row
    expect((h.match(/<button/g) ?? []).length).toBe(ROWS.length * 2);
  });
});

// ── truth#21 · QueryView keeps data on a failed refetch ──────────────────────────────────────

function Probe({ k }: { k: string }) {
  const q = useQuery({ queryKey: ['fx9', k], queryFn: () => Promise.resolve({ n: 1 }) });
  return (
    <QueryView query={q}>
      {(d) => <div data-testid="kept-dialog">open draft {d.n}</div>}
    </QueryView>
  );
}
function seeded(k: string, mode: 'ok' | 'refetch-failed' | 'first-load-failed') {
  const qc = client();
  const key = ['fx9', k];
  if (mode !== 'first-load-failed') qc.setQueryData(key, { n: 1 });
  const q = qc.getQueryCache().build(qc, { queryKey: key });
  if (mode === 'refetch-failed')
    q.setState({
      ...q.state,
      status: 'error',
      error: new ApiNetworkError('/admin/x'),
      fetchStatus: 'idle',
      errorUpdateCount: 1,
      dataUpdatedAt: Date.parse('2026-12-01T10:05:00Z'),
    } as never);
  if (mode === 'first-load-failed')
    q.setState({
      ...q.state,
      status: 'error',
      error: new ApiNetworkError('/admin/x'),
      data: undefined,
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    } as never);
  return qc;
}

describe('truth#21 QueryView: a failed background refetch does not unmount the page', () => {
  it('data + isError → the children stay rendered (an open editor / dialog would survive) with a status banner and Retry', () => {
    const h = html(<Probe k="a" />, seeded('a', 'refetch-failed'));
    expect(h).toContain('data-testid="kept-dialog"');
    expect(h).toContain('role="status"');
    expect(text(h)).toContain('Could not refresh — showing data from 10:05 UTC.');
    expect(text(h)).toContain('Retry');
    // …and NOT the full error panel
    expect(text(h)).not.toMatch(/could not be loaded|Try again/i);
  });

  it('the FIRST load that fails still shows the full error panel with Try again, and no children', () => {
    const h = html(<Probe k="b" />, seeded('b', 'first-load-failed'));
    expect(h).not.toContain('kept-dialog');
    expect(h).not.toContain('stale-banner');
    expect(text(h)).toMatch(/Try again/);
  });

  it('a healthy query shows only the children', () => {
    const h = html(<Probe k="c" />, seeded('c', 'ok'));
    expect(h).toContain('kept-dialog');
    expect(h).not.toContain('stale-banner');
  });

  it('401 / 403 on a refresh: said plainly, and no Retry that could not succeed', () => {
    const forbidden = html(
      <StaleBanner error={apiErr('FORBIDDEN', 403)} updatedAt={Date.parse('2026-12-01T10:05:00Z')} onRetry={() => undefined} />,
    );
    expect(text(forbidden)).toContain('Your role can’t refresh this page any more');
    expect(text(forbidden)).not.toContain('Retry');
    const offline = html(<StaleBanner error={new ApiNetworkError('/x')} onRetry={() => undefined} />);
    expect(text(offline)).toContain('Could not refresh — showing the data already loaded.');
    expect(text(offline)).toContain('Retry');
  });
});

// ── truth#20 · error routing + dismissal ─────────────────────────────────────────────────────

describe('truth#20 ReasonDialog routes a failure by its CODE, never by words in the message', () => {
  it('a "country code" error goes to the form, not to the 2FA field (it used to match /code/i)', () => {
    const e = new ApiRequestError(400, '/admin/x', 'Unknown country code ZZ', 'VALIDATION_FAILED', 'r', undefined, { field: 'country' });
    expect(serverErrorTarget(e)).toBe('form');
    expect(serverErrorMessage(e)).toBe('Unknown country code ZZ');
    expect(serverErrorTarget(new ApiRequestError(400, '/x', 'Invalid promo code', 'BAD_REQUEST', 'r', undefined, undefined))).toBe('form');
  });

  it('the 2FA field gets STEP_UP_REQUIRED / STEP_UP_LOCKED / UNAUTHENTICATED, a mfaCode field detail, or a mfaCode issue', () => {
    for (const code of ['STEP_UP_REQUIRED', 'STEP_UP_LOCKED', 'UNAUTHENTICATED'])
      expect(serverErrorTarget(apiErr(code)), code).toBe('mfaCode');
    expect(serverErrorTarget(new ApiRequestError(400, '/x', 'm', 'VALIDATION_FAILED', 'r', undefined, { field: 'mfaCode' }))).toBe('mfaCode');
    expect(
      serverErrorTarget(new ApiRequestError(400, '/x', 'm', 'VALIDATION_FAILED', 'r', [{ path: ['mfaCode'], message: 'bad' }], undefined)),
    ).toBe('mfaCode');
  });

  it('a reason problem goes to the reason field; anything else (and a non-API failure) to the form', () => {
    expect(serverErrorTarget(new ApiRequestError(400, '/x', 'm', 'VALIDATION_FAILED', 'r', undefined, { field: 'reason' }))).toBe('reason');
    expect(serverErrorTarget(apiErr('INTERNAL'))).toBe('form');
    expect(serverErrorTarget(new Error('x'))).toBe('form');
    // verify2 truth#1: a failure with no definite answer never claims that nothing changed
    expect(serverErrorMessage(new Error('x'))).toMatch(/may already have been applied/);
    expect(serverErrorMessage(new Error('x'))).not.toMatch(/Nothing was changed/);
  });
});

// ── truth#22 · CopyHash, SearchInput, targets ────────────────────────────────────────────────

describe('truth#22 CopyHash and SearchInput', () => {
  it('copyToClipboard never throws and never rejects: no clipboard (non-secure context), a refusal and a success', async () => {
    expect(await copyToClipboard('0xabc', undefined)).toBe(false);
    expect(await copyToClipboard('0xabc', null)).toBe(false);
    expect(await copyToClipboard('0xabc', {} as Clipboard)).toBe(false);
    const refused = { writeText: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')) };
    expect(await copyToClipboard('0xabc', refused)).toBe(false);
    const ok = { writeText: vi.fn().mockResolvedValue(undefined) };
    expect(await copyToClipboard('0xabc', ok)).toBe(true);
    expect(ok.writeText).toHaveBeenCalledWith('0xabc');
  });

  it('CopyHash: 44 px button below 768 px, focus ring, an announcing status region, name "Copy …"', () => {
    const h = html(<CopyHash value={`0x${'ab'.repeat(32)}`} label="transaction hash" />);
    expect(h).toContain('aria-label="Copy transaction hash"');
    expect(h).toContain('max-tablet:size-11');
    expect(h).toContain('focus-visible:shadow-focus-ring');
    expect(h).toContain('role="status"');
  });

  it('SearchInput is 44 px below 768 px, and so is its clear button', () => {
    const filled = html(<SearchInput value="abc" onChange={() => undefined} onClear={() => undefined} />);
    // fx26: the field's own 44 px rule is the shared `touch-target` utility now (44 x 44 minimum below 1024 px, which includes < 768);
    // it replaced `max-tablet:h-11`. The clear button keeps its own `max-tablet:size-11`.
    expect(filled).toContain('class="touch-target group/input');
    expect(filled).not.toContain('max-tablet:h-11');
    expect(filled).toContain('max-tablet:size-11');
    expect(filled).toContain('aria-label="Clear search"');
  });
});

// ── truth#23 · Compliance tabs and section index follow permissions ──────────────────────────

describe('truth#23 permission-aware Compliance tab row and section index', () => {
  const labels = (perms: string[]) => permittedNav(COMPLIANCE_NAV, perms).map((i) => i.label);

  it('the tab row IS the sidebar group (one source for the permission lists)', () => {
    const group = ADMIN_NAV.find((g) => g.key === 'compliance')!;
    expect(COMPLIANCE_NAV.map((n) => [n.href, n.label, n.anyOf])).toEqual(
      group.children!.map((c) => [c.href, c.label, c.anyOf]),
    );
    expect(COMPLIANCE_NAV.find((n) => n.href === '/admin/compliance/kyc')?.prefix).toBe(true);
  });

  it('a role with only rg.read is not offered the KYC queue', () => {
    expect(labels([Permission.RG_READ])).not.toContain('KYC queue');
    expect(labels([Permission.RG_READ])).toContain('RG reports');
  });

  it('a role with only aml.read gets the AML pages, not KYC, not RG', () => {
    expect(labels([Permission.AML_READ])).toEqual([
      'AML alerts',
      'Suspicious transactions',
      'Sanctions screening',
      'Restricted countries',
    ]);
  });

  it('the section index lands on the FIRST permitted child (KYC only for a role that can open it)', () => {
    expect(firstPermittedHref(COMPLIANCE_NAV, [Permission.KYC_READ])).toBe('/admin/compliance/kyc');
    expect(firstPermittedHref(COMPLIANCE_NAV, [Permission.AML_READ])).toBe('/admin/compliance/aml');
    expect(firstPermittedHref(COMPLIANCE_NAV, [Permission.RG_READ])).not.toBe('/admin/compliance/kyc');
    expect(firstPermittedHref(COMPLIANCE_NAV, [Permission.RG_READ])).toBe('/admin/compliance/rg-reports');
    expect(firstPermittedHref(COMPLIANCE_NAV, [Permission.DASHBOARD_READ])).toBeNull();
  });

  it('the Self-exclusion register needs rg.read AND aml.read (its API route does): Support gets no tab, no sidebar link', () => {
    const register = COMPLIANCE_NAV.find((n) => n.href === '/admin/compliance/self-exclusion')!;
    expect(register.allOf).toEqual(['rg.read']);
    expect(permittedNav([register], ['rg.read'])).toEqual([]);
    expect(permittedNav([register], ['aml.read'])).toEqual([]);
    expect(permittedNav([register], ['aml.read', 'rg.read'])).toHaveLength(1);
    const child = ADMIN_NAV.find((g) => g.key === 'compliance')!.children!.find((c) => c.href === register.href)!;
    const has = (perms: string[]) => (p: string) => perms.includes(p);
    expect(navChildAllowed(child, has(['rg.read']))).toBe(false);
    expect(navChildAllowed(child, has(['rg.read', 'aml.read']))).toBe(true);
  });

  it('no default role is offered a Compliance tab its API route would refuse (nav ⊆ API, per role)', () => {
    // what each page's route requires (admin-compliance controller / admin-ops): [every of, any of]
    const route: Record<string, { all?: string[]; any?: string[] }> = {
      '/admin/compliance/kyc': { all: ['kyc.read'] },
      '/admin/compliance/aml': { all: ['aml.read'] },
      '/admin/compliance/cases': { all: ['aml.read'] },
      '/admin/compliance/sanctions': { all: ['aml.read'] },
      '/admin/compliance/restricted-countries': { any: ['aml.read', 'kyc.read', 'compliance.geo_rules.manage'] },
      '/admin/compliance/self-exclusion': { all: ['rg.read', 'aml.read'] },
      '/admin/compliance/rg-reports': { all: ['rg.read'] },
    };
    for (const role of Object.keys(ROLE_PERMISSIONS) as AdminRole[]) {
      const held = ROLE_PERMISSIONS[role] as readonly string[];
      for (const tab of permittedNav(COMPLIANCE_NAV, held)) {
        const need = route[tab.href]!;
        expect(need, tab.href).toBeDefined();
        for (const p of need.all ?? []) expect(held, `${role} sees ${tab.label} but lacks ${p}`).toContain(p);
        if (need.any) expect(need.any.some((p) => held.includes(p)), `${role} sees ${tab.label}`).toBe(true);
      }
    }
  });

  it('System index: configuration first for the roles that can open it, else the first tab they can', () => {
    const items = [
      ...SYSTEM_NAV.filter((i) => i.href === '/admin/system/config'),
      ...SYSTEM_NAV.filter((i) => i.href !== '/admin/system/config'),
    ];
    expect(firstPermittedHref(items, [Permission.SYSTEM_READ])).toBe('/admin/system/config');
    expect(firstPermittedHref(items, [Permission.AUDIT_READ])).toBe('/admin/audit');
    expect(firstPermittedHref(items, [Permission.RG_READ])).toBeNull();
  });

  it('ModuleHeader (Compliance) renders only the tabs of the signed-in role', () => {
    const qc = client();
    qc.setQueryData(adminBKeys.me(), {
      id: 'a1',
      email: 'x@globalpool.example',
      name: 'X',
      roles: ['custom'],
      permissions: [Permission.RG_READ],
    });
    const h = html(<ModuleHeader module="Compliance" title="RG reports" />, qc);
    expect(text(h)).toContain('RG reports');
    // the register needs aml.read as well (its API route does), so a role with only rg.read has no Self-exclusion tab
    expect(h).not.toContain('Self-exclusion');
    expect(h).not.toContain('/admin/compliance/kyc"');
    expect(h).not.toContain('KYC queue');
  });
});

// ── truth#19 · review link + module requests ─────────────────────────────────────────────────

describe('truth#19 "Review change requests" and module-owned requests', () => {
  const req = (kind: 'config' | 'status', slug: string, status: 'pending' | 'approved' = 'pending') => ({
    kind,
    status,
    game: { slug, name: slug },
  });
  it('opens the game that has the first pending request, not always the default game', () => {
    expect(reviewRequestsHref([req('config', 'pool-dice', 'approved'), req('config', 'pool-roulette'), req('config', 'twenty-one')])).toBe(
      '/admin/games/config?game=pool-roulette',
    );
  });
  it('a pending status (pause / maintenance) request opens the Game status page; none known → the default Configuration page', () => {
    expect(reviewRequestsHref([req('status', 'orbit-rush')])).toBe('/admin/games/status');
    expect(reviewRequestsHref([req('config', 'orbit-rush', 'approved')])).toBe('/admin/games/config');
    expect(reviewRequestsHref(undefined)).toBe('/admin/games/config');
  });

  it('only an admin who CAN decide a module request gets the link into its module; everybody else keeps their role label', () => {
    const base = { decideAt: '/admin/games/config?game=orbit-rush' };
    expect(opensInModule({ ...base, yourRole: 'can_decide' })).toBe(true);
    expect(opensInModule({ ...base, yourRole: 'external' })).toBe(true); // older API answers
    expect(opensInModule({ ...base, yourRole: 'requester' })).toBe(false);
    expect(opensInModule({ ...base, yourRole: 'not_eligible' })).toBe(false);
    expect(opensInModule({ ...base, yourRole: 'decided' })).toBe(false);
    // a request that is decided in the inbox itself has no module link at all
    expect(opensInModule({ decideAt: null, yourRole: 'can_decide' })).toBe(false);
  });
});

// ── truth#10 · version history ───────────────────────────────────────────────────────────────

describe('truth#10 version history trail', () => {
  const v = (state: string, over: Record<string, string | null> = {}) => ({
    state,
    requestedBy: 'S. Iyer',
    approvedBy: null,
    decidedBy: null,
    ...over,
  });
  it('says what happened to every state and never "(pending)" for one that is not pending', () => {
    expect(versionTrail(v('proposed'))).toBe('S. Iyer → awaiting approver');
    expect(versionTrail(v('withdrawn'))).toBe('withdrawn by S. Iyer');
    expect(versionTrail(v('expired'))).toBe('S. Iyer → expired — nobody decided');
    expect(versionTrail(v('rejected', { decidedBy: 'K. Osei' }))).toBe('S. Iyer → rejected by K. Osei');
    expect(versionTrail(v('rejected'))).toBe('S. Iyer → rejected');
    expect(versionTrail(v('in_force', { approvedBy: 'K. Osei' }))).toBe('S. Iyer → K. Osei');
    expect(versionTrail(v('superseded', { decidedBy: 'K. Osei' }))).toBe('S. Iyer → K. Osei');
    for (const s of ['proposed', 'withdrawn', 'expired', 'rejected', 'in_force', 'superseded'])
      expect(versionTrail(v(s))).not.toContain('(pending)');
  });
});

// ── truth#18 · UTC maintenance inputs ────────────────────────────────────────────────────────

describe('truth#18 System maintenance inputs are UTC', () => {
  it('a datetime-local value is READ AS UTC (never the browser zone) and round-trips', () => {
    expect(utcInputToIso('2026-12-03T16:30')).toBe('2026-12-03T16:30:00.000Z');
    expect(isoToUtcInput('2026-12-03T16:30:00.000Z')).toBe('2026-12-03T16:30');
    expect(isoToUtcInput(utcInputToIso('2026-06-30T23:59'))).toBe('2026-06-30T23:59');
    // a +02:00 instant is shown as its UTC wall time
    expect(isoToUtcInput('2026-12-03T18:30:00+02:00')).toBe('2026-12-03T16:30');
  });
  it('refuses garbage and empty values', () => {
    expect(utcInputToIso('')).toBeNull();
    expect(utcInputToIso('   ')).toBeNull();
    expect(utcInputToIso('03/12/2026 16:30')).toBeNull();
    expect(utcInputToIso('2026-13-45T99:99')).toBeNull();
    expect(isoToUtcInput(null)).toBe('');
    expect(isoToUtcInput('nope')).toBe('');
  });
  it('is independent of the machine time zone (the browser zone is never read)', () => {
    const before = process.env.TZ;
    try {
      for (const tz of ['UTC', 'Europe/Warsaw', 'America/Los_Angeles', 'Asia/Kolkata']) {
        process.env.TZ = tz;
        expect(utcInputToIso('2026-12-03T16:30'), tz).toBe('2026-12-03T16:30:00.000Z');
        expect(isoToUtcInput('2026-12-03T16:30:00.000Z'), tz).toBe('2026-12-03T16:30');
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});
