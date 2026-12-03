/**
 * fx15 (wave-3 admin verification, pass 3): the fixes of the third verification, as far as the node-only unit environment can
 * prove them (static markup + pure helpers + source scans). What needs a browser — the G3 dialog surviving a 15 s refresh, the
 * keyboard walk, offline, the layout — runs in `e2e/fx15-admin-ui.spec.ts`.
 *
 *   security#9 / runner#2  the export dialog starts with NO purpose chosen and needs one
 *   truth#3                the three charts have a table twin; the false comment is gone
 *   truth#4                a phone card with its own link is not a <button> around a link
 *   truth#5                (chain list pages: tests in admin-chain.test.tsx)
 *   truth#6 / truth#7      the no-access page names the PAGE and its own permissions; the access matrix follows ROLE_PERMISSIONS
 *   truth#9                the Retire dialog names what is removed and who sees it
 *   truth#10               client rules are checked before anything is sent (the typed code survives)
 *   truth#11               case notes: the button enables exactly when the API would accept the note
 *   truth#12 / truth#13    locked sidebar children are announced; the environment is a dash until health answers
 *   truth#14               nothing is pre-selected (G3 dialog, new promotion); "test ETH"
 *   runner#0               no admin dialog resets its form on a data dependency
 *   runner#4               the home winners strip says it failed instead of showing skeletons forever
 *   runner#5 / runner#6    role labels, no dash standing in for a count, no "Nothing was changed" on a read denial
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSIONS, ROLE_PERMISSIONS, type AdminRole, type Permission } from '@gp/shared/enums';
import { caseNoteSchema, type MarketingItemDetail, type MarketingItemRow } from '@gp/shared/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  role: 'support',
  permissions: [] as string[],
}));
const nav = vi.hoisted(() => ({ search: '', pathname: '/admin/no-access' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  ADMIN_WARNING_SECONDS: 120,
  useAdminSession: () => ({
    status: 'signed_in',
    admin: { name: 'Test Admin', email: 't@example.test', roles: [session.role], permissions: session.permissions, isDemo: true },
    idleDeadline: null,
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
  }),
}));

import { YourRole } from '@/components/admin-a/approvals';
import { envLabelFor } from '@/components/admin-a/shell';
import { ADMIN_NAV, navChildAllowed } from '@/components/admin-a/nav-config';
import {
  DUAL_CONTROL_ROLES,
  MODULE_ACTIONS,
  NoAccessPage,
  moduleCellState,
  needsLines,
} from '@/components/admin-a/no-access';
import { roleLabel } from '@/components/admin-a/primitives';
import { EXPORT_FORM_DEFAULTS, exportFormSchema } from '@/components/admin-b/export-dialog';
import {
  ChartTwinTable,
  DataTable,
  REQUESTER_STATE_LABEL,
  RequesterNotice,
  errorText,
  requesterBlocksApproval,
  requesterNoteFor,
} from '@/components/admin-b/primitives';
import {
  PreflightError,
  categoryRequired,
  isPreflightError,
  shouldResetOnOpen,
} from '@/components/admin-b/reason-logic';
import { DailyChart as AffiliateDailyChart } from '@/components/admin/affiliates/stats-page';
import { addressBlockedBecause } from '@/components/admin/blockchain/change-requests';
import { testNative } from '@/components/admin/blockchain/format';
import { DailyChart as GasDailyChart } from '@/components/admin/blockchain/gas-page';
import { Throughput } from '@/components/admin/blockchain/health-page';
import { CASE_NOTE_MIN, caseNoteAccepted } from '@/components/admin/compliance/cases-page';
import { geoBlockedBecause, geoCategoriesFor } from '@/components/admin/compliance/geo-page';
import { SCREENING_SUBJECT_MIN, screeningBlockedBecause } from '@/components/admin/compliance/sanctions-page';
import { engineTitlesPhrase } from '@/components/admin/games/list-page';
import { statusDialogInitial } from '@/components/admin/games/status-page';
import { defaultContent, validateContent } from '@/components/admin/marketing/forms';
import { ItemsTable } from '@/components/admin/marketing/lists';
import { retireImpact } from '@/components/admin/marketing/retire';
import { roleLabels } from '@/components/admin/system/security-page';
import { ApiRequestError } from '@/lib/api/client';

const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
const html = (ui: React.ReactElement) =>
  renderToStaticMarkup(<QueryClientProvider client={client()}>{ui}</QueryClientProvider>);

const SRC = join(import.meta.dirname, '../src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(f)) out.push(p);
  }
  return out;
}

// ── security#9 / runner#2 · the export dialog ──────────────────────────────────────────────────────────────────────────

describe('security#9 / runner#2 — the export dialog pre-selects nothing', () => {
  it('opens with an empty purpose, never the first entry of the list', () => {
    expect(EXPORT_FORM_DEFAULTS.reasonCategory).toBe('');
    expect(read('components/admin-b/export-dialog.tsx')).not.toMatch(/ADMIN_REASON_CATEGORIES\.export\[0\]/);
  });
  it('a purpose is required: the schema refuses an empty one, and accepts a chosen one', () => {
    const base = { ...EXPORT_FORM_DEFAULTS, reason: 'November close for the finance review' };
    const empty = exportFormSchema.safeParse(base);
    expect(empty.success).toBe(false);
    expect(empty.error?.issues.map((i) => i.message)).toContain('Choose a purpose');
    expect(exportFormSchema.safeParse({ ...base, reasonCategory: 'Audit' }).success).toBe(true);
  });
  it('the confirm button stays disabled until a purpose is chosen (like every reason dialog)', () => {
    const src = read('components/admin-b/export-dialog.tsx');
    expect(src).toMatch(/disabled=\{!chosenPurpose\}/);
    expect(src).toMatch(/placeholder="Choose a purpose"/);
  });
});

// ── truth#3 · chart table twins ────────────────────────────────────────────────────────────────────────────────────────

describe('truth#3 — every chart has a table twin with the exact value of each bucket', () => {
  it('ChartTwinTable: a clipped sr-only wrapper, a caption, column headers and one row per bucket', () => {
    const out = html(
      <ChartTwinTable testId="t" caption="Per day" columns={['Day', 'Clicks']} rows={[['2026-12-01', 4], ['2026-12-02', 9]]} />,
    );
    expect(out).toMatch(/class="sr-only"/);
    expect(out).toMatch(/<caption>Per day<\/caption>/);
    expect((out.match(/<tr>/g) ?? []).length).toBe(3); // header + 2 rows
    expect(out).toMatch(/<th scope="row">2026-12-02<\/th><td>9<\/td>/);
  });
  it('B6 network health throughput: one row per bucket, with the three series and the total', () => {
    const buckets = [
      { at: '2026-12-02T08:00:00.000Z', deposits: 2, withdrawals: 1, roundOps: 0 },
      { at: '2026-12-02T08:05:00.000Z', deposits: 0, withdrawals: 0, roundOps: 3 },
    ];
    const out = html(
      <Throughput data={{ windowMinutes: 10, bucketMinutes: 5, buckets, totals: { deposits: 2, withdrawals: 1, roundOps: 3 } }} />,
    );
    expect(out).toMatch(/data-testid="throughput-table"/);
    const t = text(out.slice(out.indexOf('data-testid="throughput-table"')));
    expect(t).toMatch(/Bucket starts \(UTC\) Deposits detected Withdrawals sent Round steps Total/);
    expect(t).toMatch(/2 1 0 3/); // the first bucket: 2 deposits, 1 withdrawal, 0 round steps, 3 in total
    expect(t).toMatch(/0 0 3 3/);
    // the picture is still role="img" and the table is NEXT to it, not inside it
    expect(out.indexOf('role="img"')).toBeLessThan(out.indexOf('data-testid="throughput-table"'));
  });
  it('B8 gas statistics daily chart: one row per day', () => {
    const daily = [
      { date: '2026-11-30', txCount: 3, withdrawal: 2, roundOp: 1 },
      { date: '2026-12-01', txCount: 0, withdrawal: 0, roundOp: 0 },
    ];
    const out = html(<GasDailyChart daily={daily} />);
    const t = text(out.slice(out.indexOf('data-testid="gas-daily-table"')));
    expect(t).toMatch(/Day \(UTC\) Transactions Withdrawals \(hot wallet\) Round mirroring/);
    expect(t).toMatch(/2026-11-30 3 2 1/);
    expect(t).toMatch(/2026-12-01 0 0 0/);
  });
  it('A2 referral statistics daily chart: one row per day, and the comment no longer claims a table that is not there', () => {
    const out = html(
      <AffiliateDailyChart daily={[{ day: '2026-12-01', clicks: 12, signups: 3 }, { day: '2026-12-02', clicks: 0, signups: 0 }] as never} />,
    );
    const t = text(out.slice(out.indexOf('data-testid="daily-clicks-table"')));
    expect(t).toMatch(/Day \(UTC\) Referral clicks Sign-ups/);
    expect(t).toMatch(/2026-12-01 12 3/);
    const src = read('components/admin/affiliates/stats-page.tsx');
    expect(src).not.toMatch(/the table below carries the exact values/);
  });
});

// ── truth#4 · a phone card with its own link ───────────────────────────────────────────────────────────────────────────

const row = (over: Partial<MarketingItemRow> = {}): MarketingItemRow => ({
  id: 'm1',
  kind: 'banner',
  ref: 'BN-0001',
  title: 'Weekly cashback banner',
  summary: 'Lobby side',
  detail: null,
  state: 'draft',
  latestVersion: 1,
  liveVersion: null,
  schedule: { startsAt: null, endsAt: null },
  audience: 'All members',
  review: { status: 'draft', by: null, at: null, submittedAt: null },
  author: 'M. Costa',
  updatedAt: '2026-12-02T08:00:00.000Z',
  ...over,
});

describe('truth#4 — the marketing phone card is not a <button> around a link', () => {
  it('ItemsTable: the phone list has the "Open →" link and no row button; the desktop row keeps its keyboard button', () => {
    const out = html(<ItemsTable rows={[row()]} kind="banner" onSelect={() => undefined} noun="banner" caption="Banners" />);
    const phone = out.slice(out.indexOf('<ul'), out.indexOf('</ul>'));
    expect(phone).toMatch(/href="\/admin\/marketing\/items\/m1"/);
    expect(phone).not.toMatch(/<button/);
    // no <a> sits inside a <button> anywhere on the page
    expect(out).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<a\b/);
    // the table (≥ 768) still opens the row by keyboard
    expect(out).toMatch(/data-row-action/);
  });
  it('a table that does NOT carry its own link keeps the whole-card button on phones (default)', () => {
    const out = html(
      <DataTable
        caption="Plain"
        columns={[{ key: 'a', header: 'A', cell: (r: { id: string }) => r.id }]}
        rows={[{ id: 'x' }]}
        rowKey={(r) => r.id}
        onRowClick={() => undefined}
        mobileCard={(r) => <span>{r.id}</span>}
      />,
    );
    expect(out.slice(out.indexOf('<ul'), out.indexOf('</ul>'))).toMatch(/<button type="button"/);
  });
});

// ── truth#6 / truth#7 · the no-access page ─────────────────────────────────────────────────────────────────────────────

const ROLES = Object.keys(ROLE_PERMISSIONS) as AdminRole[];

describe('truth#7 — "Your access by module" follows ROLE_PERMISSIONS', () => {
  const state = (key: string, kind: 'act' | 'approve', role: AdminRole) =>
    moduleCellState(MODULE_ACTIONS[key]![kind], kind, {
      can: (p: Permission) => ROLE_PERMISSIONS[role].includes(p),
      roles: [role],
    });
  it('Games: approving a status or configuration change needs games.configure (Super Admin, Compliance); Support and Marketing cannot', () => {
    expect(MODULE_ACTIONS.games!.approve.perms).toEqual(['games.configure']);
    expect(state('games', 'approve', 'compliance')).toBe('approval');
    expect(state('games', 'approve', 'super_admin')).toBe('approval');
    expect(state('games', 'approve', 'support')).toBe('denied');
    expect(state('games', 'act', 'support')).toBe('denied');
  });
  it('System: approve = admins.manage OR system.config.manage, so Compliance shows it (it is the second approver of maintenance and API settings)', () => {
    expect(MODULE_ACTIONS.system!.approve.perms).toEqual(['admins.manage', 'system.config.manage']);
    expect(state('system', 'approve', 'compliance')).toBe('approval');
    expect(state('system', 'approve', 'finance')).toBe('denied');
  });
  it('Blockchain and Pool: act / approve are BY ROLE (Super Admin, Finance, Compliance) — not N/A', () => {
    expect([...DUAL_CONTROL_ROLES]).toEqual(['super_admin', 'finance', 'compliance']);
    for (const key of ['blockchain', 'pool'] as const) {
      expect(MODULE_ACTIONS[key]!.approve.roles).toEqual(DUAL_CONTROL_ROLES);
      for (const role of ROLES) {
        const inList = (DUAL_CONTROL_ROLES as readonly string[]).includes(role);
        expect(state(key, 'approve', role), `${key} ${role}`).toBe(inList ? 'approval' : 'denied');
      }
    }
    expect(MODULE_ACTIONS.blockchain!.act.roles).toEqual(DUAL_CONTROL_ROLES);
    expect(state('blockchain', 'act', 'marketing')).toBe('denied');
  });
  it('every permission named in the matrix exists, and Overview is the only N/A row', () => {
    for (const [key, rules] of Object.entries(MODULE_ACTIONS)) {
      for (const p of [...rules.act.perms, ...rules.approve.perms]) expect(PERMISSIONS as readonly string[], `${key}: ${p}`).toContain(p);
      if (key !== 'overview') expect(rules.act.perms.length + (rules.act.roles?.length ?? 0), key).toBeGreaterThan(0);
    }
    expect(state('overview', 'act', 'super_admin')).toBe('na');
    expect(state('overview', 'approve', 'super_admin')).toBe('na');
    // every group of the sidebar has a row
    for (const g of ADMIN_NAV) expect(MODULE_ACTIONS[g.key], g.key).toBeDefined();
  });
  it('the Approve column agrees with the permissions the four-eyes routes check, for every role', () => {
    const expected: Record<string, readonly Permission[]> = {
      users: ['users.restrict'],
      finance: ['withdrawals.approve'],
      games: ['games.configure'],
      affiliates: ['affiliates.payouts.approve'],
      marketing: ['marketing.promotions.review'],
    };
    for (const [key, perms] of Object.entries(expected)) expect(MODULE_ACTIONS[key]!.approve.perms, key).toEqual(perms);
    expect(MODULE_ACTIONS.compliance!.approve.perms).toEqual(['compliance.geo_rules.manage', 'aml.resolve']);
  });
});

describe('truth#6 — a locked CHILD page names itself and its own permissions', () => {
  beforeEach(() => {
    session.role = 'support';
    session.permissions = [...ROLE_PERMISSIONS.support];
  });
  it('needsLines: any-of for a plain page, all-of for the register (rg.read AND aml.read), any + all otherwise', () => {
    expect(needsLines({ anyOf: ['kyc.read', 'aml.read', 'rg.read'] })).toEqual([
      { lead: 'Needs any of:', perms: ['kyc.read', 'aml.read', 'rg.read'] },
    ]);
    expect(needsLines({ anyOf: ['aml.read'], allOf: ['rg.read'] })).toEqual([
      { lead: 'Needs all of:', perms: ['aml.read', 'rg.read'] },
    ]);
    expect(needsLines({ anyOf: ['a.read', 'b.read'] as never, allOf: ['c.read'] as never })).toHaveLength(2);
  });
  it('Support on Self-exclusion: "You don\'t have access to Self-exclusion", needs aml.read AND rg.read — not the Compliance group', () => {
    nav.search = `page=${encodeURIComponent('/admin/compliance/self-exclusion')}`;
    const out = html(<NoAccessPage />);
    const t = text(out);
    expect(t).toMatch(/You don.t have access to Self-exclusion/);
    expect(t).not.toMatch(/You don.t have access to Compliance/);
    expect(t).toMatch(/Needs all of: aml\.read rg\.read/);
    expect(t).not.toMatch(/Needs any of: kyc\.read aml\.read rg\.read/);
    // the role CAN open other pages of the group, and the page says so
    expect(t).toMatch(/it can open other pages of Compliance/);
  });
  it('a group link keeps the group wording and the group permissions', () => {
    nav.search = 'area=compliance';
    session.permissions = [];
    const t = text(html(<NoAccessPage />));
    expect(t).toMatch(/You don.t have access to Compliance/);
    expect(t).toMatch(/Needs any of: kyc\.read aml\.read rg\.read/);
  });
  it('the access matrix prints "By role" under the chain row (Support is denied, with the three roles named)', () => {
    nav.search = 'area=blockchain';
    const t = text(html(<NoAccessPage />));
    expect(t).toMatch(/By role: Super Admin, Finance, Compliance/);
  });
  it('the compliance Self-exclusion nav entry needs BOTH permissions (what the page prints is what the sidebar enforces)', () => {
    const child = ADMIN_NAV.find((g) => g.key === 'compliance')!.children!.find((c) => c.href.endsWith('/self-exclusion'))!;
    expect(navChildAllowed(child, (p) => ROLE_PERMISSIONS.support.includes(p))).toBe(false);
    expect(navChildAllowed(child, (p) => ROLE_PERMISSIONS.compliance.includes(p))).toBe(true);
  });
});

// ── truth#12 / truth#13 · the shell ────────────────────────────────────────────────────────────────────────────────────

describe('truth#13 — the shell reports nothing it was not told', () => {
  it('while health is unknown or failed: a dash, no assumed environment, no version', () => {
    const e = envLabelFor(undefined);
    expect(e).toMatchObject({ known: false, short: '—', long: 'Environment —', version: null });
    expect(JSON.stringify(e)).not.toMatch(/development|0\.1\.0|testnet/);
  });
  it('once health answers it prints exactly what the API reported', () => {
    expect(envLabelFor({ environment: 'development', version: '1.4.2' })).toMatchObject({
      known: true,
      short: 'DEMO',
      long: 'DEMO · development · testnet',
      version: '1.4.2',
    });
    expect(envLabelFor({ environment: 'production', version: '2.0.0' }).short).toBe('PROD');
  });
  it('the shell has no fallback literals any more', () => {
    const src = read('components/admin-a/shell.tsx');
    expect(src).not.toMatch(/\?\? '0\.1\.0'/);
    expect(src).not.toMatch(/\?\? 'development'/);
  });
});

describe('truth#12 — a locked sidebar child is announced as locked', () => {
  it('SidebarChild carries an aria-label "<label> — no access for your role" when the role cannot open it', () => {
    const src = read('components/admin-a/shell.tsx');
    expect(src).toMatch(/aria-label=\{allowed \? undefined : `\$\{child\.label\} — no access for your role`\}/);
  });
});

// ── truth#10 · client rules before anything is sent ────────────────────────────────────────────────────────────────────

describe('truth#10 — rules the client knows are checked before a code is typed or sent', () => {
  it('PreflightError is recognised, carries its field and is not an API error', () => {
    const e = new PreflightError('Enter at least 3 characters to screen.');
    expect(isPreflightError(e)).toBe(true);
    expect(e.field).toBe('form');
    expect(e instanceof ApiRequestError).toBe(false);
    expect(isPreflightError(new Error('x'))).toBe(false);
    expect(new PreflightError('x', 'reasonCategory').field).toBe('reasonCategory');
  });
  it('the dialog shows a PreflightError on the form and returns BEFORE it clears the authenticator code', () => {
    const src = read('components/admin-b/reason-dialog.tsx');
    const preflight = src.indexOf('isPreflightError(err)');
    const clears = src.indexOf("form.setValue('mfaCode', '')");
    expect(preflight).toBeGreaterThan(-1);
    expect(clears).toBeGreaterThan(preflight);
    expect(src.slice(preflight, clears)).toMatch(/return;/);
  });
  it('the sentence that says WHY the confirm button waits sits above the footer, outside the scrolling body (a reason scrolled out of sight tells nobody anything)', () => {
    const src = read('components/admin-b/reason-dialog.tsx');
    expect(src).toMatch(/<\/DialogBody>\s*\{blockedNote\}\s*<DialogFooter>/);
    expect(src).toMatch(/<\/SheetBody>\s*\{blockedNote\}\s*<SheetFooter/);
    const body = src.slice(src.indexOf('const body = ('), src.indexOf('const blockedNote'));
    expect(body).not.toContain('reason-dialog-blocked');
    expect(src).toMatch(/aria-describedby=\{blockedBecause \? blockedId : undefined\}/);
  });
  it('geo: a country that is not an assigned ISO code blocks the confirm button, with the reason', () => {
    expect(geoBlockedBecause('')).toMatch(/two-letter ISO country code/);
    expect(geoBlockedBecause('X')).toMatch(/two-letter ISO country code/);
    expect(geoBlockedBecause('ZZ')).toMatch(/not an officially assigned ISO 3166-1/);
    expect(geoBlockedBecause('pt')).toBeNull();
    expect(geoBlockedBecause('IS')).toBeNull();
  });
  it('geo: a PERMIT offers only the legal-basis categories (shown before any code is typed); a restrict offers all of them', () => {
    expect([...geoCategoriesFor('permit')]).toEqual(['Licence condition', 'Legal advice']);
    expect(geoCategoriesFor('restrict')).toContain('Correcting a mistake');
    expect(categoryRequired(geoCategoriesFor('permit'))).toBe(true);
    expect(read('components/admin/compliance/geo-page.tsx')).toMatch(/data-testid="geo-permit-basis"/);
  });
  it('sanctions: a subject shorter than the floor blocks the confirm button', () => {
    expect(SCREENING_SUBJECT_MIN).toBe(3);
    expect(screeningBlockedBecause('ab')).toMatch(/at least 3 characters/);
    expect(screeningBlockedBecause('  ab  ')).toMatch(/at least 3 characters/);
    expect(screeningBlockedBecause('Ana')).toBeNull();
  });
  it('chain: a private key, a malformed address or no slot blocks the confirm button', () => {
    expect(addressBlockedBecause(false, '0x' + 'a'.repeat(40))).toMatch(/Choose which address/);
    expect(addressBlockedBecause(true, '0x' + '11'.repeat(32))).toMatch(/looks like a private key/);
    expect(addressBlockedBecause(true, '0x1234')).toMatch(/valid EVM address/);
    expect(addressBlockedBecause(true, '0x' + 'a'.repeat(40))).toBeNull();
  });
  it('no dialog of the admin consoles builds an ApiRequestError on the client any more', () => {
    for (const rel of [
      'components/admin/compliance/geo-page.tsx',
      'components/admin/compliance/sanctions-page.tsx',
      'components/admin/blockchain/change-requests.tsx',
      'components/admin/system/config-page.tsx',
      'components/admin/system/api-settings-page.tsx',
    ])
      expect(read(rel), rel).not.toMatch(/new ApiRequestError\(/);
  });
});

// ── truth#11 · case notes ──────────────────────────────────────────────────────────────────────────────────────────────

describe('truth#11 — "Add note" enables exactly when the API would accept the note', () => {
  it('the floor comes from the shared schema: 4 characters no, 5 yes', () => {
    expect(CASE_NOTE_MIN).toBe(5);
    expect(caseNoteSchema.safeParse({ note: 'abcd' }).success).toBe(false);
    expect(caseNoteSchema.safeParse({ note: 'abcde' }).success).toBe(true);
    expect(caseNoteAccepted('abc')).toBe(false);
    expect(caseNoteAccepted('abcd')).toBe(false);
    expect(caseNoteAccepted('  abcd  ')).toBe(false); // trimmed like the API
    expect(caseNoteAccepted('abcde')).toBe(true);
    expect(caseNoteAccepted('x'.repeat(1001))).toBe(false);
  });
  it('the helper text shows the floor, and the button no longer enables at 3', () => {
    const src = read('components/admin/compliance/cases-page.tsx');
    expect(src).toMatch(/At least \$\{CASE_NOTE_MIN\} characters/);
    expect(src).not.toMatch(/note\.trim\(\)\.length < 3/);
  });
});

// ── truth#14 · nothing pre-selected ────────────────────────────────────────────────────────────────────────────────────

describe('truth#14 — defaults the author or the admin did not choose', () => {
  it('the G3 request dialog starts empty unless a card (or ?game=) already chose', () => {
    expect(statusDialogInitial(null, null)).toEqual({ slug: '', action: '' });
    expect(statusDialogInitial('pool-dice', 'pause')).toEqual({ slug: 'pool-dice', action: 'pause' });
    expect(statusDialogInitial('orbit-rush', null)).toEqual({ slug: 'orbit-rush', action: '' });
    const src = read('components/admin/games/status-page.tsx');
    expect(src).not.toMatch(/data\.cards\[0\]/);
    expect(src).not.toMatch(/initialAction \?\? 'pause'/);
    expect(src).toMatch(/placeholder="Choose a game"/);
    expect(src).toMatch(/placeholder="Choose an action"/);
  });
  it('a new promotion has no programme chosen; it cannot be submitted until the author chooses one', () => {
    const c = defaultContent('promotion');
    expect(c.programme).toBe('');
    expect(Object.keys(validateContent('promotion', { ...c, headline: 'H', body: 'B' }))).toContain('programme');
  });
  it('the testnet native balance is "test ETH", next to "test USDT"', () => {
    const src = read('components/admin/blockchain/addresses-page.tsx');
    expect(src).toMatch(/\{v\.nativeBalance\} test ETH/);
    expect(src).not.toMatch(/\{v\.nativeBalance\} ETH/);
  });
  it('the gas page says "test ETH" too (testNative), and leaves an amount that already says "test" alone', () => {
    expect(testNative('ETH')).toBe('test ETH');
    expect(testNative('test ETH')).toBe('test ETH');
    expect(testNative('Test ETH')).toBe('Test ETH');
    const src = read('components/admin/blockchain/gas-page.tsx');
    expect(src).not.toMatch(/\$\{data\.nativeSymbol\}/);
    expect(src).not.toMatch(/unit=\{data\.nativeSymbol\}/);
  });
});

// ── the code boxes shrink instead of being clipped (390 screenshot of the G3 dialog) ────────────────────────────────────────

describe('OtpInput — the six boxes fit a narrow container', () => {
  it('the wrapper is capped to its container and the boxes may shrink, so a 310 px dialog body does not clip the sixth', () => {
    const src = read('components/ui/otp-input.tsx');
    expect(src).toMatch(/relative w-fit max-w-full/);
    expect(src).toMatch(/h-14 w-12 min-w-0 shrink/);
  });
});

// ── truth#9 · retire ───────────────────────────────────────────────────────────────────────────────────────────────────

describe('truth#9 — the Retire dialog says what goes and who sees it', () => {
  const version = (content: Record<string, unknown>) =>
    ({ version: 1, status: 'approved', content, changeNote: '', author: { id: 'a', name: 'A' } }) as never;
  const d = (over: Partial<MarketingItemDetail> & { content?: Record<string, unknown> }): Pick<
    MarketingItemDetail,
    'kind' | 'state' | 'liveVersion' | 'audience' | 'versions'
  > => ({
    kind: 'announcement',
    state: 'live',
    liveVersion: 1,
    audience: null,
    versions: [version(over.content ?? {})],
    ...over,
  });
  it('a live regulatory notice is essential and reaches every active account', () => {
    const i = retireImpact(d({ content: { type: 'regulatory' } }));
    expect(i.what).toBe('Regulatory notice announcement');
    expect(i.essential).toBe(true);
    expect(i.live).toBe(true);
    expect(i.who).toMatch(/every active account/);
  });
  it('an info announcement is not essential and reaches only opted-in players', () => {
    const i = retireImpact(d({ content: { type: 'info' } }));
    expect(i.essential).toBe(false);
    expect(i.who).toMatch(/recorded opt-in/);
  });
  it('a legal CMS page is essential and names its path; a help page is not', () => {
    const legal = retireImpact(d({ kind: 'cms_page', content: { category: 'legal', path: '/legal/terms' } }));
    expect(legal.what).toBe('Legal CMS page (/legal/terms)');
    expect(legal.essential).toBe(true);
    expect(retireImpact(d({ kind: 'cms_page', content: { category: 'help', path: '/help/faq' } })).essential).toBe(false);
  });
  it('an item that is not live says nobody sees it', () => {
    const i = retireImpact(d({ state: 'draft', liveVersion: null, content: { type: 'maintenance' } }));
    expect(i.live).toBe(false);
    expect(i.who).toMatch(/Nobody sees it now/);
  });
  it('a banner names its audience and the players who are never shown marketing', () => {
    const i = retireImpact(d({ kind: 'banner', audience: 'VIP members', content: {} }));
    expect(i.who).toMatch(/VIP members/);
    expect(i.who).toMatch(/self-excluded/);
  });
  it('the dialog no longer states "Removing content never needs a review" as policy; it says what is true', () => {
    const src = read('components/admin/marketing/workspace.tsx');
    expect(src).not.toMatch(/Removing content never needs a review/);
    expect(src).toMatch(/no second admin reviews it in this build/);
    expect(src).toMatch(/This notice or page is no longer needed/);
  });
});

// ── runner#0 · no dialog resets its form on a data dependency ──────────────────────────────────────────────────────────

/** Every `useEffect(() => { … }, [deps])` of a file: its body and its dependency list (brace matching, no parser needed). */
function effects(src: string): { body: string; deps: string[] }[] {
  const out: { body: string; deps: string[] }[] = [];
  const re = /React\.useEffect\(\(\) => \{/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      i++;
    }
    const tail = src.slice(i).match(/^,\s*\[([^\]]*)\]\)/);
    out.push({ body: src.slice(m.index, i), deps: (tail?.[1] ?? '').split(',').map((d) => d.trim()).filter(Boolean) });
  }
  return out;
}

describe('runner#0 — a dialog re-initialises when it OPENS, never because query data changed identity', () => {
  it('shouldResetOnOpen is the closed → open transition only', () => {
    expect(shouldResetOnOpen(false, true)).toBe(true);
    expect(shouldResetOnOpen(true, true)).toBe(false);
    expect(shouldResetOnOpen(true, false)).toBe(false);
  });
  it('no `useEffect` of an admin component that starts with `if (open …)` depends on anything but `open` (and the form object)', () => {
    const offenders: string[] = [];
    for (const f of walk(join(SRC, 'components/admin')).concat(walk(join(SRC, 'components/admin-b')), walk(join(SRC, 'components/admin-a')))) {
      const src = readFileSync(f, 'utf8');
      for (const e of effects(src)) {
        const startsWithOpen = /^React\.useEffect\(\(\) => \{\s*if \((?:!)?open\b/.test(e.body);
        const resets = /\.reset\(|set[A-Z]\w*\(/.test(e.body);
        const extra = e.deps.filter((d) => !['open', 'form', 'guard'].includes(d));
        if (startsWithOpen && resets && extra.length > 0) offenders.push(`${f.replace(SRC, '')}: [${e.deps.join(', ')}]`);
      }
    }
    expect(offenders).toEqual([]);
  });
  it('the G3 request dialog, the geo / chain / system dialogs and the export dialog use the open-transition hook', () => {
    for (const rel of [
      'components/admin/games/status-page.tsx',
      'components/admin/compliance/geo-page.tsx',
      'components/admin/blockchain/change-requests.tsx',
      'components/admin/system/config-page.tsx',
      'components/admin/system/api-settings-page.tsx',
      'components/admin-b/export-dialog.tsx',
    ])
      expect(read(rel), rel).toMatch(/useResetOnOpen\(/);
    expect(read('components/admin/games/status-page.tsx')).not.toMatch(/data\.cards\]\)/);
  });
});

// ── runner#4 · the home winners strip ──────────────────────────────────────────────────────────────────────────────────

describe('runner#4 — a failed winners feed says so, with a retry, instead of skeletons forever', () => {
  it('both strips of the home activity section render the shared error state for a failed query', () => {
    const src = read('components/home/activity.tsx');
    expect(src).toMatch(/wins\.isError && !wins\.data/);
    expect(src).toMatch(/bets\.isError/);
    expect((src.match(/<ErrorState/g) ?? []).length).toBe(2);
    expect(src).toMatch(/data-testid="recent-wins-error"/);
  });
  it('the row-count sentence under the table is NOT RENDERED for a failed feed (a CSS-hidden paragraph still sits in the DOM)', () => {
    const src = read('components/home/activity.tsx');
    expect(src).toMatch(/bets\.isError && !bets\.data \? null : \(/);
    expect(src).not.toMatch(/bets\.isError && !bets\.data && 'hidden'/);
  });
});

// ── runner#5 / runner#6 ────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#5 — role keys are printed as labels', () => {
  it('roleLabels maps every role key; nothing raw like super_admin or read_only is printed', () => {
    expect(roleLabels(['super_admin'])).toBe('Super Admin');
    expect(roleLabels(['read_only', 'support'])).toBe(`${roleLabel('read_only')}, ${roleLabel('support')}`);
    expect(roleLabels(['finance', 'compliance'])).not.toMatch(/_/);
    for (const r of ROLES) expect(roleLabels([r])).not.toMatch(/_/);
    const src = read('components/admin/system/security-page.tsx');
    expect(src).not.toMatch(/roles\.join\(/);
  });
});

describe('runner#6 — a denied READ page does not claim "Nothing was changed", and no count is a dash', () => {
  it('errorText(403) is the read denial without the write-failure sentence', () => {
    const e = errorText(new ApiRequestError(403, '/admin/games', 'no', 'FORBIDDEN', 'req-1', undefined, undefined));
    expect(e.title).toBe('Your role can’t open this page');
    expect(e.description).toBe('Ask a Super Admin for the permission if you need it.');
    expect(e.description).not.toMatch(/Nothing was changed/);
  });
  it('the games list description says "the engine titles" until the count is known', () => {
    expect(engineTitlesPhrase(undefined)).toBe('the engine titles');
    expect(engineTitlesPhrase(null)).toBe('the engine titles');
    expect(engineTitlesPhrase(11)).toBe('the 11 engine titles');
    expect(engineTitlesPhrase(0)).toBe('the 0 engine titles');
    expect(read('components/admin/games/list-page.tsx')).not.toMatch(/kpis\.playable \?\? '—'/);
  });
  it('the marketing "can’t create this" denial no longer ends with "Nothing was changed"', () => {
    expect(read('components/admin/marketing/item-pages.tsx')).not.toMatch(/Nothing was changed/);
  });
});

// ── power#3 (web half) · the requester state ────────────────────────────────────────────────────────────────────────────

describe('power#3 — the requester state: pure helpers, the notice and the inbox row', () => {
  it('only "disabled" and "lost_permission" block an approval; a missing state (older server) is active', () => {
    expect(requesterBlocksApproval('disabled')).toBe(true);
    expect(requesterBlocksApproval('lost_permission')).toBe(true);
    expect(requesterBlocksApproval('active')).toBe(false);
    expect(requesterBlocksApproval(undefined)).toBe(false);
    expect(requesterBlocksApproval(null)).toBe(false);
  });
  it('the note is the API sentence when there is one, a safe fallback otherwise, and nothing for an active requester', () => {
    expect(requesterNoteFor('disabled', 'Custom note.')).toBe('Custom note.');
    expect(requesterNoteFor('disabled')).toMatch(/no longer active/);
    expect(requesterNoteFor('lost_permission')).toMatch(/no longer holds the permission/);
    expect(requesterNoteFor('active', 'ignored')).toBeNull();
    expect(requesterNoteFor(undefined)).toBeNull();
  });
  it('RequesterNotice: a status line with the label and the sentence; nothing for an active requester', () => {
    const out = html(<RequesterNotice state="lost_permission" />);
    expect(out).toMatch(/role="status"/);
    expect(out).toMatch(/data-requester-state="lost_permission"/);
    expect(text(out)).toContain(REQUESTER_STATE_LABEL.lost_permission);
    expect(html(<RequesterNotice state="active" />)).toBe('');
    expect(html(<RequesterNotice state={undefined} />)).toBe('');
  });
  const row = (over: Record<string, unknown> = {}) =>
    ({
      id: 'a1',
      ref: 'AR-1A2B3C',
      yourRole: 'can_decide',
      decideAt: null,
      requiredPermission: 'games.configure',
      decidedBy: null,
      decidedAt: null,
      ...over,
    }) as never;
  it('the inbox row of a request the viewer could decide says "Requester disabled · decline only"', () => {
    const out = text(html(<YourRole a={row({ requesterState: 'disabled' })} />));
    expect(out).toMatch(/Requester disabled · decline only/);
    expect(out).not.toMatch(/You can decide/);
    expect(text(html(<YourRole a={row({ requesterState: 'lost_permission' })} />))).toMatch(/Requester lost permission · decline only/);
  });
  it('a request decided in ITS OWN module (yourRole external / decideAt) keeps the link and says the requester is disabled (the games, system, compliance, chain and payout requests all are)', () => {
    const external = (over: Record<string, unknown> = {}) =>
      row({ yourRole: 'external', decideAt: '/admin/games/status?game=pool-keno', ...over });
    const out = html(<YourRole a={external({ requesterState: 'disabled' })} />);
    expect(text(out)).toMatch(/Decide in its module/);
    expect(out).toContain('href="/admin/games/status?game=pool-keno"');
    expect(out).toContain('data-testid="inbox-requester-state"');
    expect(text(out)).toMatch(/Requester disabled · decline only/);
    expect(text(html(<YourRole a={external({ requesterState: 'lost_permission' })} />))).toMatch(
      /Requester lost permission · decline only/,
    );
    // an active (or unreported) requester: the link only
    for (const ok of [{}, { requesterState: 'active' }]) {
      const plain = html(<YourRole a={external(ok)} />);
      expect(text(plain)).toMatch(/Decide in its module/);
      expect(plain).not.toContain('inbox-requester-state');
    }
  });
  it('an active (or unreported) requester still reads "You can decide"', () => {
    expect(text(html(<YourRole a={row()} />))).toMatch(/You can decide/);
    expect(text(html(<YourRole a={row({ requesterState: 'active' })} />))).toMatch(/You can decide/);
  });
  it('the four-eyes decision dialog, the payouts panel and the games cards all gate Approve on it', () => {
    expect(read('components/admin-a/four-eyes.tsx')).toMatch(/requesterBlocksApproval\(a\.requesterState\)/);
    expect(read('components/admin/affiliates/payouts-page.tsx')).toMatch(/requesterBlocksApproval\(p\.requesterState\)/);
    expect(read('components/admin/games/status-page.tsx')).toMatch(/requesterBlocksApproval\(request\.requesterState\)/);
    expect(read('components/admin/games/config-page.tsx')).toMatch(/requesterBlocksApproval\(request\.requesterState\)/);
  });
});
