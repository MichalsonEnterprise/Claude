/**
 * fx17 (wave-3 admin verification, pass 4): the web halves of the pass-4 API changes and the two runner findings, as far as the
 * node-only unit environment can prove them (static markup + pure helpers + source scans). What needs a browser — the live field
 * error while typing, the layout of the KPI tiles at 390 px, a Support admin opening a locked page by URL — runs in
 * `e2e/fx17-admin-ui.spec.ts`.
 *
 *   security#0 / #10   marketing forms: the plain-text rule is the help of every free text, the server's `public_text` finding sits
 *                      next to its field with the exact reason, the submit button stays usable, the CMS editor offers no markup
 *   security#6         the self-exclusion register prints a dash for a null handle and says why; the handle search is a GP- id search
 *   security#7         the audit feed prints a dash for a null reason / actor / address and for suppressed delivery counts
 *   security#11        the KYC detail offers a decision only when the API says this caller can decide
 *   runner#5           KPI tiles: titles wrap, captions break between words
 *   runner#12          a direct 403 on a locked page names the page's permissions (the words of /admin/no-access)
 *   power#3 (handoff)  G2 says that Twenty-One limits apply to the opening stake; G3 names the 90-day / 10-window limits
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROLE_PERMISSIONS } from '@gp/shared/enums';
import {
  MARKETING_KINDS,
  publicTextFields,
  type ExclusionRow,
  type ExclusionsResponse,
  type MarketingCheckReport,
  type MarketingFinding,
  type MarketingItemDetail,
  type MarketingKind,
  type VersionView,
} from '@gp/shared/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ role: 'support', permissions: [] as string[] }));
const nav = vi.hoisted(() => ({ pathname: '/admin/compliance/self-exclusion' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  ADMIN_WARNING_SECONDS: 120,
  useAdminSession: () => ({
    status: 'signed_in',
    admin: { id: 'adm-1', name: 'Test Admin', email: 't@example.test', roles: [session.role], permissions: session.permissions, isDemo: true },
    idleDeadline: null,
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
  }),
}));

import { adminKeys } from '@/components/admin-a/hooks';
import { lockedPageNeeds, needsLines } from '@/components/admin-a/nav-config';
import { needsLines as needsLinesFromNoAccess } from '@/components/admin-a/no-access';
import { AUDIT_DASH_NOTE, AuditEntry, AuditTable, Dash, DispatchCounts } from '@/components/admin-a/audit';
import { KpiTile, QueryView } from '@/components/admin-b/primitives';
import { KYC_OPEN_STATUSES, KycReviewPage, kycDecisionOffered, kycIsOpen } from '@/components/admin-b/compliance/kyc-pages';
import { GrowthKpi } from '@/components/admin/affiliates/shared';
import { ExclusionsPage, HANDLE_NEEDS_PII, PlayerCell, searchTermFor } from '@/components/admin/compliance/exclusions-page';
import { TWENTY_ONE_STAKE_NOTE, TWENTY_ONE_STAKE_TITLE } from '@/components/admin/games/config-page';
import {
  CMS_TOKEN_HELP,
  ContentForm,
  PLAIN_TEXT_RULE,
  PlainTextRuleNote,
  defaultContent,
  fieldsFor,
  liveTextProblems,
  revalidateShown,
  serverFieldErrors,
  textFindingsByField,
  type Content,
} from '@/components/admin/marketing/forms';
import { CmsPreview } from '@/components/admin/marketing/previews';
import { CreateItem, ItemWorkspace } from '@/components/admin/marketing/workspace';
import { adminBKeys, type KycDetail } from '@/lib/api/admin-b';
import { growthKeys } from '@/lib/api/admin-growth';
import { admComplianceKeys } from '@/lib/api/admin-compliance';
import { ApiRequestError } from '@/lib/api/client';

const NOW = '2026-12-01T10:00:00.000Z';
const SRC = join(import.meta.dirname, '../src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
/** A boolean check that never prints the whole markup when it fails. */
const has = (h: string, re: RegExp | string) => (typeof re === 'string' ? h.includes(re) : re.test(h));
/** The opening tag of every <button> with its text. */
const buttonTags = (h: string) => [...h.matchAll(/(<button\b[^>]*>)([\s\S]*?)<\/button>/g)].map((m) => ({ tag: m[1]!, label: text(m[2]!).trim() }));
const buttons = (h: string) => [...h.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]!).trim());

type Seed = [readonly unknown[], unknown];
function render(ui: React.ReactElement, opts: { data?: Seed[]; permissions?: string[] } = {}): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } } });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  const perms = opts.permissions ?? session.permissions;
  qc.setQueryData(adminBKeys.me(), { id: 'adm-1', email: 't@example.test', name: 'Test Admin', roles: [session.role], permissions: perms });
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  session.role = 'support';
  session.permissions = [...ROLE_PERMISSIONS.support];
  nav.pathname = '/admin/compliance/self-exclusion';
});

// ── security#0 / #10 · marketing text ────────────────────────────────────────────────────────────────────────────────────

describe('security#0 / #10 — marketing forms say the plain-text rule where the text is typed', () => {
  const ctx = { promotions: [{ value: 'PR-0001', label: 'PR-0001 · Weekly cashback' }] };
  const LINK_FIELDS = ['ctaHref', 'termsHref', 'statusHref', 'path'];
  const filled = (kind: MarketingKind): Content => {
    let c: Content = defaultContent(kind);
    if (kind === 'cms_page') c = { ...c, translations: { en: { title: 'x', body: 'x' }, pt: { title: 'x', body: 'x' } } };
    for (const f of fieldsFor(kind, c, ctx)) {
      if ((f.kind === 'text' || f.kind === 'textarea') && !LINK_FIELDS.includes(f.path) && !f.path.startsWith('translations.')) c = { ...c, [f.path]: 'x' };
    }
    return c;
  };

  it('the rule is one fixed sentence', () => {
    expect(PLAIN_TEXT_RULE).toBe('Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.');
  });

  for (const kind of MARKETING_KINDS) {
    it(`${kind}: the free-text fields are exactly the fields the shared guard checks, each with the rule as its help`, () => {
      const c = filled(kind);
      const specs = fieldsFor(kind, c, ctx);
      const textSpecs = specs.filter((f) => f.kind === 'text' || f.kind === 'textarea');
      const plain = textSpecs.filter((f) => (f as { plain?: boolean }).plain).map((f) => f.path).sort();
      const guarded = publicTextFields(kind, c).map((f) => f.field).sort();
      expect(plain).toEqual(guarded);
      // every other text input is a link field (a path on this site), never copy
      for (const f of textSpecs.filter((f) => !(f as { plain?: boolean }).plain)) expect(LINK_FIELDS, f.path).toContain(f.path);
      for (const f of textSpecs.filter((f) => (f as { plain?: boolean }).plain)) {
        expect(f.help, f.path).toMatch(/Plain text only/);
        if (f.kind === 'textarea') expect(f.help, f.path).toContain(PLAIN_TEXT_RULE);
      }
    });
  }

  it('the form prints the rule once above the fields, and not for a read-only form', () => {
    const specs = fieldsFor('announcement', defaultContent('announcement'), ctx);
    const editable = renderToStaticMarkup(<ContentForm specs={specs} value={defaultContent('announcement')} onChange={() => undefined} />);
    expect(editable).toContain('data-testid="plain-text-rule"');
    expect(text(editable)).toContain(PLAIN_TEXT_RULE);
    const readOnly = renderToStaticMarkup(<ContentForm specs={specs} value={defaultContent('announcement')} onChange={() => undefined} disabled />);
    expect(readOnly).not.toContain('data-testid="plain-text-rule"');
    expect(text(renderToStaticMarkup(<PlainTextRuleNote />))).toMatch(/the server decides/);
  });

  it('a problem is shown next to the field with the exact reason', () => {
    const c = { ...defaultContent('announcement'), title: 'Notice', message: 'Please sign in again at https://evil.example/login' };
    const specs = fieldsFor('announcement', c, ctx);
    const live = liveTextProblems('announcement', c);
    expect(live).toEqual({ message: 'Links are not allowed in marketing text' });
    const html = renderToStaticMarkup(<ContentForm specs={specs} value={c} onChange={() => undefined} errors={live} />);
    expect(text(html)).toContain('Links are not allowed in marketing text');
    expect(html).toMatch(/aria-invalid="true"/);
  });

  it('every kind refuses a link in every free-text field, live, with the guard’s own sentence', () => {
    for (const kind of MARKETING_KINDS) {
      const base = filled(kind);
      for (const f of publicTextFields(kind, base)) {
        const lead = f.field.split('.');
        let c: Content = base;
        const set = (obj: Content, path: string[], v: unknown): Content => (path.length === 1 ? { ...obj, [path[0]!]: v } : { ...obj, [path[0]!]: set((obj[path[0]!] ?? {}) as Content, path.slice(1), v) });
        c = set(c, lead, 'see https://evil.example/login');
        expect(liveTextProblems(kind, c)[f.field], `${kind}.${f.field}`).toBe('Links are not allowed in marketing text');
      }
    }
  });

  it('an error a click put on a field is dropped as soon as the edit makes it valid, and kept (with the current sentence) while it is not', () => {
    const bad = { ...defaultContent('announcement'), title: 'Notice', message: 'sign in at https://evil.example' };
    const shown = { message: 'Links are not allowed in marketing text', title: 'Required' };
    expect(revalidateShown('announcement', bad, shown)).toEqual({ message: 'Links are not allowed in marketing text' });
    expect(revalidateShown('announcement', { ...bad, message: 'We are updating the site soon.' }, shown)).toEqual({});
    expect(revalidateShown('announcement', bad, {})).toEqual({});
  });

  it('an empty field is not a plain-text problem ("Required" is said when the draft is saved)', () => {
    expect(liveTextProblems('banner', defaultContent('banner'))).toEqual({});
  });

  it('the SERVER’s public_text finding is shown beside its field while the field holds the saved text, and only then', () => {
    const finding: MarketingFinding = { n: 1, field: 'message', title: 'Link in public text', detail: 'Message — Links are not allowed in marketing text. Rewrite it as plain text.', blocking: true, check: 'public_text' };
    const saved = { ...defaultContent('announcement'), message: 'go to https://evil.example' };
    const same = textFindingsByField([finding], saved, saved);
    expect(same.message).toBe('Blocking finding · Link in public text: Links are not allowed in marketing text. Rewrite it as plain text.');
    // edited since: the live check speaks for the new text
    expect(textFindingsByField([finding], saved, { ...saved, message: 'fixed' })).toEqual({});
    // another check's finding is not a text finding; a warning is not blocking
    expect(textFindingsByField([{ ...finding, check: 'terms' }], saved, saved)).toEqual({});
    expect(textFindingsByField([{ ...finding, blocking: false }], saved, saved)).toEqual({});
  });

  it('the API’s refusal of the text (400 on save / create) is read per field', () => {
    const e = new ApiRequestError(400, '/admin/marketing/items', 'message: Links are not allowed in marketing text', 'VALIDATION_FAILED', 'r1', undefined, {
      field: 'message',
      issues: [{ field: 'message', message: 'Links are not allowed in marketing text' }],
    });
    expect(serverFieldErrors(e)).toEqual({ message: 'Links are not allowed in marketing text' });
    expect(serverFieldErrors(new Error('boom'))).toEqual({});
  });

  it('the CMS editor offers no markup: a plain textarea, plain-text help, two placeholders, no formatting control', () => {
    const c = { ...defaultContent('cms_page'), translations: { en: { title: 'Help', body: 'Body' }, pt: { title: 'Ajuda', body: 'Corpo' } } };
    const specs = fieldsFor('cms_page', c, ctx);
    const bodies = specs.filter((f) => f.path.endsWith('.body'));
    expect(bodies.map((f) => f.path)).toEqual(['translations.en.body', 'translations.pt.body']);
    for (const f of bodies) {
      expect(f.kind).toBe('textarea');
      expect((f as { help?: string }).help).toContain(PLAIN_TEXT_RULE);
      expect((f as { help?: string }).help).toContain(CMS_TOKEN_HELP);
    }
    for (const f of specs) expect(f.label + (('help' in f && f.help) || ''), f.path).not.toMatch(/\b(?:markdown|bold|italic|heading|toolbar|insert (?:link|image)|rich text)\b/i);
    const html = renderToStaticMarkup(<ContentForm specs={specs} value={c} onChange={() => undefined} />);
    expect(html).not.toMatch(/contenteditable|role="toolbar"|data-lexical|ProseMirror/i);
    // the form source has no editor library or markup renderer either
    const src = read('components/admin/marketing/forms.tsx') + read('components/admin/marketing/previews.tsx');
    expect(src).not.toMatch(/dangerouslySetInnerHTML|marked|markdown-it|react-markdown|tiptap|lexical|quill|DOMPurify/);
  });

  it('the CMS preview renders a body as text: markup typed into it stays text', () => {
    const c = { ...defaultContent('cms_page'), translations: { en: { title: '<b>Title</b>', body: '<script>alert(1)</script> [x](javascript:alert(2))' }, pt: null } };
    const html = renderToStaticMarkup(<CmsPreview c={c} linkedTerms={null} />);
    expect(html).not.toMatch(/<script|<b>Title|<a /i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

// ── the workspace: a saved version with a blocking public_text finding ───────────────────────────────────────────────────

const FINDING: MarketingFinding = { n: 1, field: 'message', title: 'Link in public text', detail: 'Message — Links are not allowed in marketing text. Rewrite it as plain text.', blocking: true, check: 'public_text' };
const report = (findings: MarketingFinding[]): MarketingCheckReport => ({
  checks: [
    { key: 'prohibited_terms', label: 'Prohibited wording scan (advisory)', state: 'pass', blocking: true, result: 'no match', detail: null },
    {
      key: 'public_text',
      label: 'Plain public text: no links, contact details, markup or credential requests',
      state: findings.length ? 'fail' : 'pass',
      blocking: true,
      result: findings.length ? `${findings.length} found` : 'plain text',
      detail: null,
    },
  ],
  findings,
  blocking: findings.length,
  warnings: 0,
  ok: findings.length === 0,
});
const version = (message: string): VersionView => ({
  version: 1,
  status: 'draft',
  content: { ...defaultContent('announcement'), title: 'Schedule note', message },
  changeNote: 'First draft',
  author: { id: 'adm-1', name: 'L. Moreau' },
  createdAt: NOW,
  submittedAt: null,
  submitNote: null,
  decidedAt: null,
  decidedBy: null,
  decisionReason: null,
  findings: null,
});
const detail = (message: string, findings: MarketingFinding[]): MarketingItemDetail => ({
  id: 'm1',
  kind: 'announcement',
  ref: 'AN-0001',
  title: 'Schedule note',
  summary: 'Info notice',
  detail: null,
  state: 'draft',
  latestVersion: 1,
  liveVersion: null,
  schedule: { startsAt: null, endsAt: null },
  audience: 'All visitors',
  review: { status: 'draft', by: null, at: null, submittedAt: null },
  author: 'L. Moreau',
  updatedAt: NOW,
  versions: [version(message)],
  report: report(findings),
  comments: [],
  you: { canEdit: true, canSubmit: true, canReview: false, canRetire: true, reviewBlockedReason: null },
  linkedPromotion: null,
  auditTrail: [],
  retired: null,
});

describe('security#0 — the workspace shows the finding next to the field and keeps the submit button usable', () => {
  const seeds = (d: MarketingItemDetail): Seed[] => [[growthKeys.item('m1'), d], [growthKeys.items('promotion', ''), []]];
  beforeEach(() => {
    session.permissions = ['marketing.promotions.read', 'marketing.promotions.manage', 'marketing.cms.manage'];
    nav.pathname = '/admin/marketing/items/m1';
  });

  it('a stored version with a link: the reason is beside the Message field (exact sentence)', () => {
    const html = render(<ItemWorkspace id="m1" />, { data: seeds(detail('Please sign in again at https://evil.example/login', [FINDING])) });
    const t = text(html);
    expect(has(t, 'Blocking finding · Link in public text: Links are not allowed in marketing text. Rewrite it as plain text.'), 'the finding is next to the field').toBe(true);
    // the message field is marked invalid and the sidebar list still carries the finding
    expect(has(html, /aria-invalid="true"/)).toBe(true);
    expect(has(t, 'Findings · 1 blocking')).toBe(true);
  });

  it('the submit button is NOT disabled by the finding: the server decides (a draft with no unsaved edits)', () => {
    const html = render(<ItemWorkspace id="m1" />, { data: seeds(detail('Please sign in again at https://evil.example/login', [FINDING])) });
    const submit = buttonTags(html).find((b) => b.label === 'Submit for compliance review');
    expect(submit, 'the Submit button is rendered').toBeDefined();
    expect(has(submit!.tag, ' disabled=""'), 'Submit is disabled').toBe(false);
    // …while the Save button of an unedited draft IS disabled (nothing to save), so the check above can tell the two apart
    expect(has(buttonTags(html).find((b) => b.label === 'Save draft')!.tag, ' disabled=""')).toBe(true);
  });

  it('a clean version shows no blocking finding next to any field', () => {
    const t = text(render(<ItemWorkspace id="m1" />, { data: seeds(detail('We are updating the site layout soon.', [])) }));
    expect(t).not.toContain('Blocking finding');
    expect(t).toContain(PLAIN_TEXT_RULE);
  });

  it('the create page keeps "Create draft" enabled and states the rule', () => {
    const html = render(<CreateItem kind="announcement" />);
    const create = buttonTags(html).find((b) => b.label === 'Create draft');
    expect(create, 'the Create draft button is rendered').toBeDefined();
    expect(has(create!.tag, ' disabled=""'), 'Create draft is disabled').toBe(false);
    expect(has(text(html), PLAIN_TEXT_RULE)).toBe(true);
  });

  it('the submit dialog no longer promises that a blocked text "will be shown to the reviewer": the server refuses it', () => {
    const src = read('components/admin/marketing/workspace.tsx');
    expect(src).toMatch(/textBlocked/);
    expect(src).toMatch(/the server decides and says why/);
    expect(src).toMatch(/PUBLIC_TEXT/);
  });
});

// ── security#6 · the self-exclusion register ────────────────────────────────────────────────────────────────────────────

const row = (over: Partial<ExclusionRow> = {}): ExclusionRow => ({
  id: 'x1',
  player: { publicId: 'GP-20118', handle: null },
  kind: 'self_exclusion',
  duration: '6m',
  durationLabel: '6 months',
  startsAt: '2026-11-01T09:00:00.000Z',
  endsAt: '2027-05-01T09:00:00.000Z',
  source: 'Player request',
  status: 'active',
  statusLabel: 'Active',
  reopenRequestedAt: null,
  reopenAvailableAt: null,
  ...over,
});
const register = (canSeePersonalData: boolean, items: ExclusionRow[]): ExclusionsResponse => ({
  generatedAt: NOW,
  kpis: { activeSelfExclusions: 2, selfExclusionByDuration: { '6m': 2 }, activeCoolingOff: 0, coolingOffByDuration: {}, reinstatementRequests: 0, endingIn7d: 0 },
  counts: { active: items.length, ending: 0, reinstatement: 0, ended: 0 },
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  adminRules: { can: ['View every break and exclusion'], cannot: ['Shorten or lift an exclusion'] },
  sourceNote: 'Only the player’s own requests exist in this build.',
  controls: { canExport: true, canSeePersonalData },
});

describe('security#6 — the register prints a dash for a null handle and says why', () => {
  const KEY = admComplianceKeys.exclusions({ view: 'active', page: 1, pageSize: 20 });
  beforeEach(() => {
    session.role = 'read_only';
    session.permissions = [...ROLE_PERMISSIONS.read_only];
  });

  it('PlayerCell: a null handle is a dash with the reason; a handle is shown with the GP- id under it', () => {
    const none = renderToStaticMarkup(<PlayerCell player={{ publicId: 'GP-20118', handle: null }} canSeeHandle={false} />);
    expect(text(none)).toContain('GP-20118');
    expect(text(none)).toMatch(/Handle —/);
    expect(none).toContain(HANDLE_NEEDS_PII);
    expect(HANDLE_NEEDS_PII).toBe('Handle shown only with the personal-data permission');
    const shown = renderToStaticMarkup(<PlayerCell player={{ publicId: 'GP-20118', handle: 'orbit_fan' }} canSeeHandle />);
    expect(text(shown)).toMatch(/@orbit_fan\s+GP-20118/);
    // a null handle for a viewer who MAY see handles is "none set", not a permission message
    const noneSet = renderToStaticMarkup(<PlayerCell player={{ publicId: 'GP-9', handle: null }} canSeeHandle />);
    expect(noneSet).not.toContain(HANDLE_NEEDS_PII);
  });

  it('the page: without the permission every null handle shows the dash, the reason is given once above the search, and the box is a GP- id search', () => {
    const html = render(<ExclusionsPage />, { data: [[KEY, register(false, [row(), row({ id: 'x2', player: { publicId: 'GP-20119', handle: null } })])]] });
    const t = text(html);
    // the table and the phone card each render the cell: two rows, two renderings
    expect(t.match(/Handle —/g)?.length).toBe(4);
    expect(t).toContain('GP-20118');
    expect(t).toContain('GP-20119');
    expect(t).not.toMatch(/@\w/);
    expect(t).toContain(HANDLE_NEEDS_PII);
    expect(html).toContain('data-testid="exclusion-search-gp-only"');
    expect(html).toContain('placeholder="Search by GP- id"');
    expect(html).not.toContain('Search @handle or GP- id');
  });

  it('the page: with the permission the box searches handles and ids and the handle is shown', () => {
    session.role = 'compliance';
    session.permissions = [...ROLE_PERMISSIONS.compliance];
    const html = render(<ExclusionsPage />, { data: [[KEY, register(true, [row({ player: { publicId: 'GP-20118', handle: 'orbit_fan' } })])]] });
    expect(html).toContain('placeholder="Search @handle or GP- id"');
    expect(html).not.toContain('data-testid="exclusion-search-gp-only"');
    expect(text(html)).toContain('@orbit_fan');
  });

  it('without the permission a typed NAME is never sent; an exact GP- id is', () => {
    expect(searchTermFor('nova', false)).toBeUndefined();
    expect(searchTermFor('@nova_k', false)).toBeUndefined();
    expect(searchTermFor('  GP-20118 ', false)).toBe('GP-20118');
    expect(searchTermFor('gp-d00001', false)).toBe('gp-d00001');
    expect(searchTermFor('nova', true)).toBe('nova');
    // before the permission is known nothing has been typed that could be sent
    expect(searchTermFor('nova', undefined)).toBe('nova');
    expect(searchTermFor('', false)).toBeUndefined();
  });
});

// ── security#7 · the audit feed ─────────────────────────────────────────────────────────────────────────────────────────

const audit = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  seq: '41',
  actorType: 'admin' as const,
  actorId: null,
  actorLabel: null,
  action: 'admin.login',
  targetType: 'admin_session',
  targetId: null,
  reason: null,
  outcome: 'success',
  ip: null,
  requestId: null,
  metadata: {},
  prevHash: 'a'.repeat(64),
  hash: 'b'.repeat(64),
  createdAt: NOW,
  ...over,
});

describe('security#7 — the audit feed renders a null reason / actor / address as a dash', () => {
  beforeEach(() => {
    session.role = 'finance';
    session.permissions = [...ROLE_PERMISSIONS.finance];
    nav.pathname = '/admin/audit';
  });

  it('Dash is a dash with a name for screen readers, never an error or "null"', () => {
    const h = renderToStaticMarkup(<Dash what="Reason" />);
    expect(text(h)).toMatch(/— Reason: not recorded, or not shown to your role/);
    expect(h).not.toMatch(/null|undefined/);
  });

  it('a row with null actor, reason and ip renders without error, an expanded row shows dashes for reason, address and request id', () => {
    const open = renderToStaticMarkup(<AuditEntry r={audit()} defaultOpen />);
    expect(text(open)).toMatch(/Reason\s+— Reason: not recorded/);
    expect(text(open)).toMatch(/Source address: not recorded, or not shown to your role · — Request id/);
    expect(text(open)).toMatch(/Actor: not recorded/);
    expect(open).not.toMatch(/>null<|undefined/);
  });

  it('a system row keeps "System"; an admin row with a name keeps it', () => {
    expect(text(renderToStaticMarkup(<AuditEntry r={audit({ actorType: 'system', action: 'round.settled' }) as never} />))).toContain('System');
    expect(text(renderToStaticMarkup(<AuditEntry r={audit({ actorLabel: 'K. Osei', action: 'withdrawal.approved' }) as never} />))).toContain('K. Osei');
  });

  it('the delivery counts of a marketing.dispatched row: numbers where the API sent them, a dash where it left them out', () => {
    const shown = renderToStaticMarkup(<DispatchCounts metadata={{ delivered: 1204, batch: 3 }} />);
    expect(text(shown)).toMatch(/1,204 · #3/);
    const hidden = renderToStaticMarkup(<DispatchCounts metadata={{ ref: 'AN-0001', version: 1 }} />);
    expect(text(hidden)).toMatch(/Delivered count: not recorded, or not shown to your role/);
    expect(text(hidden)).toMatch(/Batch: not recorded/);
    const row = renderToStaticMarkup(<AuditEntry r={audit({ action: 'marketing.dispatched', actorType: 'system', metadata: { ref: 'AN-0001' } })} defaultOpen />);
    expect(row).toContain('data-testid="dispatch-counts"');
    const other = renderToStaticMarkup(<AuditEntry r={audit({ action: 'marketing.approved' })} defaultOpen />);
    expect(other).not.toContain('data-testid="dispatch-counts"');
  });

  it('the feed explains what a dash can mean, once', () => {
    const q = { page: 1, pageSize: 25 };
    const data = { items: [audit() as never], page: 1, pageSize: 25, total: 1, totalPages: 1 };
    const html = render(<AuditTable />, { data: [[adminKeys.audit(q), data]] });
    expect(html).toContain('data-testid="audit-dash-note"');
    expect(text(html)).toContain(AUDIT_DASH_NOTE.slice(0, 60));
  });
});

// ── security#11 · the KYC detail ────────────────────────────────────────────────────────────────────────────────────────

const kyc = (over: Partial<KycDetail> = {}): KycDetail => ({
  id: 'k1',
  reference: 'KYC-0001',
  level: 'level_2',
  levelLabel: 'Level 2',
  status: 'pending',
  provider: 'demo',
  providerRef: null,
  submittedAt: NOW,
  reviewedAt: null,
  rejectionReason: null,
  sla: { hours: 24, dueAt: NOW, hoursLeft: 10 },
  canDecide: false,
  user: {
    id: 'u1', handle: '@player_0012', publicId: 'GP-0012', emailMasked: null, country: 'PT', dateOfBirthMasked: null, memberSince: NOW, status: 'active',
    currentLevel: 'level_1', currentLevelLabel: 'Level 1', restrictions: [], isDemo: true,
  },
  limits: { current: '500.00', afterApproval: '5000.00', byLevel: [{ level: 'level_1', label: 'Level 1', dailyWithdrawal: '500.00' }] },
  checks: [],
  risk: { score: 10, level: 'low', factors: [] },
  activity: { balances: { available: '0', locked: '0', pending: '0', owed: '0', total: '0' }, deposits: { count: 0, amount: '0' }, withdrawals: { count: 0, amount: '0' } },
  history: [],
  amlAlerts: [],
  audit: [],
  documentsNote: 'DEMO provider result',
  isDemo: true,
  ...over,
});

describe('security#11 — the KYC detail follows canDecide from the API', () => {
  const key = adminBKeys.kycDetail('k1');
  beforeEach(() => {
    nav.pathname = '/admin/compliance/kyc/k1';
  });

  it('the pure rule: the API must say yes AND the session must hold kyc.review; an open case is one of three statuses', () => {
    expect(kycDecisionOffered(true, true)).toBe(true);
    expect(kycDecisionOffered(false, true)).toBe(false);
    expect(kycDecisionOffered(true, false)).toBe(false);
    expect([...KYC_OPEN_STATUSES]).toEqual(['pending', 'in_review', 'resubmission_required']);
    expect(kycIsOpen('pending')).toBe(true);
    expect(kycIsOpen('verified')).toBe(false);
  });

  it('Support: an open case, canDecide false → no decision button, and the page says why (not "Decided")', () => {
    session.role = 'support';
    session.permissions = [...ROLE_PERMISSIONS.support];
    const html = render(<KycReviewPage id="k1" />, { data: [[key, kyc({ canDecide: false })]] });
    const t = text(html);
    expect(html).toContain('data-testid="kyc-cannot-decide"');
    expect(t).toMatch(/your role can view it and not decide it/);
    expect(t).toContain('kyc.review');
    expect(t).not.toMatch(/Decided\b/);
    for (const b of buttons(html)) expect(b).not.toMatch(/^(Approve|Reject|Request information)/);
  });

  it('Compliance: canDecide true → the three decision buttons', () => {
    session.role = 'compliance';
    session.permissions = [...ROLE_PERMISSIONS.compliance];
    const html = render(<KycReviewPage id="k1" />, { data: [[key, kyc({ canDecide: true })]] });
    const b = buttons(html).join('|');
    expect(b).toMatch(/Approve L2/);
    expect(b).toMatch(/Reject/);
    expect(b).toMatch(/Request information/);
    expect(html).not.toContain('data-testid="kyc-cannot-decide"');
  });

  it('a stale API that says canDecide true to a role without kyc.review still offers nothing', () => {
    session.role = 'support';
    session.permissions = [...ROLE_PERMISSIONS.support];
    const html = render(<KycReviewPage id="k1" />, { data: [[key, kyc({ canDecide: true })]] });
    for (const b of buttons(html)) expect(b).not.toMatch(/^(Approve|Reject|Request information)/);
  });

  it('a decided case says "Decided" for everyone', () => {
    session.role = 'compliance';
    session.permissions = [...ROLE_PERMISSIONS.compliance];
    const t = text(render(<KycReviewPage id="k1" />, { data: [[key, kyc({ status: 'verified', reviewedAt: NOW, canDecide: false })]] }));
    expect(t).toMatch(/Decided/);
  });
});

// ── runner#5 · KPI tiles ────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#5 — KPI tiles let their title wrap and break captions between words', () => {
  it('the shared KpiTile: the label is not truncated, the value breaks at word boundaries first', () => {
    const html = renderToStaticMarkup(<KpiTile label="Paused for new bets" demo value={<>0<span> awaiting approver</span></>} />);
    expect(html).not.toContain('truncate');
    expect(html).not.toContain('break-all');
    expect(html).toContain('break-words');
    expect(text(html)).toContain('Paused for new bets');
  });
  it('the affiliate tile: the same', () => {
    const html = renderToStaticMarkup(<GrowthKpi label="Pending payout requests" value="12" />);
    expect(html).not.toContain('truncate');
    expect(html).not.toContain('break-all');
  });
  it('no KPI / stat tile of the admin consoles truncates its title or breaks its value anywhere', () => {
    for (const f of ['components/admin-b/primitives.tsx', 'components/admin/affiliates/shared.tsx', 'components/admin/games/stats-page.tsx']) {
      const src = read(f);
      for (const m of src.matchAll(/<(?:span|p) className="[^"]*\btruncate\b[^"]*">\{label\}<\/(?:span|p)>/g)) expect.fail(`${f}: a tile label is truncated: ${m[0]}`);
      expect(src, f).not.toMatch(/<span className="min-w-0 break-all">\{value\}<\/span>/);
    }
  });
});

// ── runner#12 · a direct 403 ───────────────────────────────────────────────────────────────────────────────────────────

describe('runner#12 — a direct 403 on a locked page names the permissions, in the words of /admin/no-access', () => {
  const forbidden = new ApiRequestError(403, '/admin/compliance/self-exclusions', 'Your role does not allow this action', 'FORBIDDEN', 'req-9', undefined, { missingPermissions: ['aml.read'] });
  const failed = (error: unknown) => ({ data: undefined, isPending: false, isError: true, error, refetch: () => undefined });

  it('needsLines moved to the nav config and is still exported from the no-access page', () => {
    expect(needsLinesFromNoAccess).toBe(needsLines);
    expect(needsLines({ anyOf: ['aml.read'], allOf: ['rg.read'] })).toEqual([{ lead: 'Needs all of:', perms: ['aml.read', 'rg.read'] }]);
  });

  it('lockedPageNeeds: Support on the self-exclusion page needs all of aml.read, rg.read; a role that holds them gets nothing', () => {
    expect(lockedPageNeeds('/admin/compliance/self-exclusion', ROLE_PERMISSIONS.support)).toEqual({
      page: 'Self-exclusion',
      lines: [{ lead: 'Needs all of:', perms: ['aml.read', 'rg.read'] }],
    });
    expect(lockedPageNeeds('/admin/compliance/self-exclusion', ROLE_PERMISSIONS.compliance)).toBeNull();
    expect(lockedPageNeeds('/admin/compliance/self-exclusion', ROLE_PERMISSIONS.read_only)).toBeNull();
    // a page with no child falls back to its group; unknown path / unknown permissions claim nothing
    expect(lockedPageNeeds('/admin/marketing/items/m1', ROLE_PERMISSIONS.support)?.lines).toEqual([{ lead: 'Needs any of:', perms: ['marketing.promotions.read'] }]);
    expect(lockedPageNeeds('/somewhere/else', ROLE_PERMISSIONS.support)).toBeNull();
    expect(lockedPageNeeds('/admin/compliance/self-exclusion', undefined)).toBeNull();
    // a detail page below a child names the CHILD (the KYC case of a role without kyc.read)
    expect(lockedPageNeeds('/admin/compliance/kyc/k1', ROLE_PERMISSIONS.finance)?.page).toBe('KYC queue');
  });

  it('QueryView: Support on /admin/compliance/self-exclusion sees the generic title AND "Needs all of: aml.read rg.read"', () => {
    session.role = 'support';
    session.permissions = [...ROLE_PERMISSIONS.support];
    nav.pathname = '/admin/compliance/self-exclusion';
    const html = render(<QueryView query={failed(forbidden)}>{() => <p>data</p>}</QueryView>, { permissions: [...ROLE_PERMISSIONS.support] });
    const t = text(html);
    expect(t).toContain('Your role can’t open this page');
    expect(html).toContain('data-testid="locked-page-needs"');
    expect(t).toContain('Self-exclusion');
    expect(t).toMatch(/Needs all of: aml\.read rg\.read/);
    expect(t).not.toMatch(/try again/i);
    expect(t).not.toContain('data');
  });

  it('the wording is the same as the no-access page prints (one source)', () => {
    const lines = needsLines({ anyOf: ['aml.read'], allOf: ['rg.read'] });
    const locked = lockedPageNeeds('/admin/compliance/self-exclusion', ROLE_PERMISSIONS.support);
    expect(locked?.lines).toEqual(lines);
  });

  it('a role that DOES hold the page’s permissions is not told it lacks them: the API’s own list is shown instead', () => {
    session.role = 'compliance';
    session.permissions = [...ROLE_PERMISSIONS.compliance];
    nav.pathname = '/admin/compliance/self-exclusion';
    const html = render(<QueryView query={failed(forbidden)}>{() => <p>data</p>}</QueryView>, { permissions: [...ROLE_PERMISSIONS.compliance] });
    const t = text(html);
    expect(t).not.toMatch(/Needs all of/);
    expect(t).toMatch(/Missing for this request: aml\.read/);
  });

  it('no list at all when nothing is known (no permissions loaded, the API named nothing)', () => {
    nav.pathname = '/somewhere/else';
    const bare = new ApiRequestError(403, '/x', 'no', 'FORBIDDEN', undefined, undefined, undefined);
    const html = render(<QueryView query={failed(bare)}>{() => <p>data</p>}</QueryView>, { permissions: [] });
    expect(html).not.toContain('data-testid="locked-page-needs"');
    expect(text(html)).toContain('Your role can’t open this page');
  });
});

// ── power#3 handoff · G2 / G3 copy ──────────────────────────────────────────────────────────────────────────────────────

describe('handoff — G2 says Twenty-One limits apply to the opening stake; G3 names the window limits', () => {
  it('the note says it plainly and does not promise a cap on the hand', () => {
    expect(TWENTY_ONE_STAKE_TITLE).toBe('Limits apply to the opening stake');
    expect(TWENTY_ONE_STAKE_NOTE).toMatch(/^A double or a split adds stake/);
    expect(TWENTY_ONE_STAKE_NOTE).toMatch(/not the whole hand/);
    expect(read('components/admin/games/config-page.tsx')).toMatch(/d\.game\.slug === 'twenty-one'/);
  });
  it('the G3 maintenance dialog states the 90-day horizon and the 10 waiting windows from the shared constants', () => {
    const src = read('components/admin/games/status-page.tsx');
    expect(src).toMatch(/GAME_STATUS_MAX_AHEAD_DAYS/);
    expect(src).toMatch(/GAME_STATUS_MAX_OPEN_WINDOWS/);
  });
});
