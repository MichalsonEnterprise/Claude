/**
 * fx11 (wave-3 admin verification fixes, copy): the admin console says what the code does — nothing more.
 *
 *   runner#3   /admin/approvals: expiry text per module (4 h / 24 h) and every wave-3 request type in the examples
 *   runner#14  the admin sign-in card lists everything that really needs a second admin
 *   truth#8    the permission matrix explains where three flags are not the whole truth (policyNote)
 *   truth#16   no "withdrawals: always available" in the admin console (an AML hold / freeze / limits can still hold one)
 *   truth#13   nothing in the admin console is called "certified" (no external certificate is on record)
 *
 * Static-markup / pure-function tests (the web unit environment has no DOM). The pages that need the whole API are covered
 * by the module suites (admin-games / admin-chain / admin-compliance) and by the Playwright specs.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  permissions: ['system.read', 'admins.manage', 'approvals.read'] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/approvals',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  useAdminSession: () => ({
    status: 'signed_in',
    admin: { id: 'a1', name: 'S. Iyer', roles: ['super_admin'], permissions: session.permissions },
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
  }),
}));

import { ApprovalsPage } from '@/components/admin-a/approvals';
import {
  APPROVAL_EXPIRY_NOTE,
  MODULE_REQUEST_EXPIRY_HOURS,
  expiredAfter,
} from '@/components/admin-a/four-eyes';
import { PermissionsMatrixPage } from '@/components/admin-a/roles';
import type { ApprovalsInbox, PermissionView, RolesResponse } from '@/lib/api/admin-a';

const NOW = '2026-12-03T10:00:00.000Z';
const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
const render = (ui: React.ReactElement, data: [readonly unknown[], unknown][] = []) => {
  const qc = client();
  for (const [k, v] of data) qc.setQueryData(k, v);
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const emptyInbox = (view: ApprovalsInbox['view']): ApprovalsInbox => ({
  view,
  items: [],
  counts: { open: 0, waiting_for_me: 0, decided_today: 0, expired: 0 } as ApprovalsInbox['counts'],
  generatedAt: NOW,
});

describe('runner#3 — the approvals inbox words expiry per module', () => {
  it('the policy line names both lifetimes (4 h for the console flows, 24 h for the module flows)', () => {
    expect(MODULE_REQUEST_EXPIRY_HOURS).toBe(24);
    expect(APPROVAL_EXPIRY_NOTE).toMatch(/4 h \(withdrawals, holds, suspensions, role changes\)/);
    expect(APPROVAL_EXPIRY_NOTE).toMatch(
      /24 h \(game, blockchain, compliance, system and affiliate requests\)/,
    );
    expect(APPROVAL_EXPIRY_NOTE).toMatch(/then nothing changes/);
  });
  it('the page prints it, and no longer claims one 4 h lifetime for every request', () => {
    const t = text(
      render(<ApprovalsPage />, [
        [['admin', 'approvals', 'inbox', 'open'], emptyInbox('open')],
        [['admin', 'approvals', 'inbox', 'decided_today'], emptyInbox('decided_today')],
      ]),
    );
    expect(t).toContain(
      'requests expire after 4 h (withdrawals, holds, suspensions, role changes) or 24 h',
    );
    expect(t).not.toMatch(/requests expire after 4 h and then nothing changes/);
  });
  it('the empty state lists every request type of the console, wave 3 included', () => {
    const t = text(
      render(<ApprovalsPage />, [
        [['admin', 'approvals', 'inbox', 'open'], emptyInbox('open')],
        [['admin', 'approvals', 'inbox', 'decided_today'], emptyInbox('decided_today')],
      ]),
    );
    for (const example of [
      'withdrawal releases',
      'withdrawal holds',
      'account suspensions',
      'role changes',
      'game configuration and status',
      'chain address changes and broadcast retries',
      'restricted countries',
      'sanctions confirmations',
      'maintenance and operational switches',
      'API settings',
      'affiliate payouts',
    ])
      expect(t, example).toContain(example);
  });
  it('an expired request says how long it was open, from its own timestamps', () => {
    expect(
      expiredAfter({
        createdAt: '2026-12-01T08:00:00.000Z',
        expiresAt: '2026-12-02T08:00:00.000Z',
      }),
    ).toBe('after 24 h');
    expect(
      expiredAfter({
        createdAt: '2026-12-01T08:00:00.000Z',
        expiresAt: '2026-12-01T12:00:00.000Z',
      }),
    ).toBe('after 4 h');
    expect(expiredAfter({ createdAt: '2026-12-01T08:00:00.000Z', expiresAt: null })).toBeNull();
    // the dialog sentence is built from it — never a fixed "4 hours" for a 24 h request
    const src = readFileSync(
      join(import.meta.dirname, '../src/components/admin-a/four-eyes.tsx'),
      'utf8',
    );
    expect(src).toContain('Nobody decided before it expired');
    expect(src).not.toContain('Nobody decided within 4 hours');
  });
});

describe('runner#14 — the sign-in card lists what really needs a second admin', () => {
  const login = readFileSync(
    join(import.meta.dirname, '../src/components/admin-a/login.tsx'),
    'utf8',
  );
  it('names the wave-3 flows, not only the four of wave 1', () => {
    for (const w of [
      'game configuration and status',
      'blockchain changes',
      'restricted countries',
      'sanctions confirmation',
      'maintenance',
      'API settings',
      'affiliate payouts',
      'marketing review',
    ])
      expect(login, w).toContain(w);
    expect(login).not.toMatch(
      /'Withdrawal releases, withdrawal holds, suspensions and role changes need a second admin\.'/,
    );
  });
  it('does not say every sensitive action asks for a fresh code (exports ask for a reason only)', () => {
    expect(login).toContain(
      'Approvals, restrictions and configuration changes ask for a fresh 2FA code.',
    );
    expect(login).not.toContain('Sensitive actions ask for a fresh 2FA code.');
    // the step-2 note said "exports ask for a fresh code" — they ask for a written reason (reports.export is reason-only)
    expect(login).not.toMatch(/and exports ask for a fresh code/);
    expect(login).toContain('exports ask for a written reason');
  });
});

describe('truth#8 — the permission matrix does not claim more (or less) than the routes enforce', () => {
  const role = (key: string, permissions: string[]) => ({
    key,
    name: key,
    label: key,
    description: null,
    fixed: false,
    permissions,
    members: [],
  });
  const roles = {
    roles: [
      role('super_admin', ['system.config.manage', 'system.read']),
      role('support', ['system.read']),
    ],
    pendingChanges: [],
  } as unknown as RolesResponse;
  const perms: PermissionView[] = [
    {
      key: 'system.config.manage',
      label: 'Change system configuration',
      group: 'system',
      policy: { requiresReason: true, requiresMfa: true, fourEyes: 'flagged' },
      policyNote:
        'Reason + fresh code for every use. A second admin is needed for maintenance mode, operational feature flags and API-setting proposals. Banner messages, the web-component state and incidents are applied by one admin (reason + fresh code).',
    },
    {
      key: 'system.read',
      label: 'View system settings',
      group: 'system',
      policy: { requiresReason: false, requiresMfa: false, fourEyes: 'never' },
    },
  ];
  const page = () =>
    render(<PermissionsMatrixPage />, [
      [['admin', 'roles'], roles],
      [['admin', 'permissions'], perms],
    ]);
  it('shows the policy note under the permission it belongs to', () => {
    const t = text(page());
    expect(t).toContain(
      'A second admin is needed for maintenance mode, operational feature flags and API-setting proposals',
    );
    expect(t).toContain(
      'Banner messages, the web-component state and incidents are applied by one admin',
    );
  });
  it('a "flagged" four-eyes policy is worded as "in some cases", not as a vague flag', () => {
    const t = text(page());
    expect(t).toContain('4-eyes (in some cases)');
    expect(t).not.toContain('(flagged)');
  });
  it('a permission without a note shows none', () => {
    const t = text(page());
    expect(t.match(/Reason \+ fresh code for every use/g)?.length).toBe(1);
  });
});

describe('truth#13 / truth#16 — no unbacked assurance in the admin console copy', () => {
  const dirs = [
    'admin-a',
    'admin-b',
    'admin/games',
    'admin/blockchain',
    'admin/compliance',
    'admin/system',
  ].map((d) => join(import.meta.dirname, '../src/components', d));
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(tsx?|ts)$/.test(f) ? [p] : [];
    });
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  it('nothing is called "certified" and no screen says withdrawals are "always available"', () => {
    for (const dir of dirs)
      for (const f of files(dir)) {
        const code = strip(readFileSync(f, 'utf8')).replace(
          /\b(?:certifiedEdge|certifiedApprox)\b|\.certified\b/g,
          '',
        );
        expect(code, f).not.toMatch(/certified|re-certification/i);
        expect(code, f).not.toMatch(/Withdrawals while excluded"\s+value="Always available"/);
        expect(code, f).not.toMatch(/Sign-in and withdrawals: always available/);
      }
  });
});
