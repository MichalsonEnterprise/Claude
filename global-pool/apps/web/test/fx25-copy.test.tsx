/**
 * fx25 (wave-4 re-verification, web truthfulness and copy) — behaviour of what fx25 added. The SOURCE scans live in
 * `fx25-copy-scan.test.ts` (no imports of new code, so that file also runs against an older tree); this one pins the shared
 * constants and renders the components.
 *
 *  - runner#0 / web#17: the home pool chart says "Example data" unless it is given `live`;
 *  - web#1 / web#0 / runner#1, web#5, web#6: the shared sentences (cancelled round, e-mail hedge, licence);
 *  - web#15: the share labels of one donut add up to exactly 100;
 *  - web#7: Privy's keys are in the storage inventory and on the cookie policy page;
 *  - runner#7: a gate that IS the whole page renders exactly one h1 (and the guest heading table covers the two missed routes).
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { sharePercents, sharePercent } from '@/components/design-system/charts/chart-data';
import { DonutChart } from '@/components/design-system/charts/ring-charts';
import { axisLabelStep, PoolBalanceChart } from '@/components/home/pool-chart';
import { legalDoc } from '@/components/legal/legal-docs';
import { STORAGE_INVENTORY, isDocumented, storageOf } from '@/components/legal/storage-inventory';
import { GUEST_HEADING_ROUTES, GuestPageHeading, guestHeadingFor } from '@/components/shell/guest-heading';
import { NO_LIVE, tileFacts } from '@/components/games/kit/tile-facts';
import { presenceOf } from '@/components/games/lobby/game-details';
import { EmptyState } from '@/components/ui/empty-state';
import { ANTI_PHISHING_EMAIL_NOTE, EMAIL_DEMO_NOTE } from '@/lib/copy/email';
import { LICENCE_DEMO_PARTICIPATE, LICENCE_DEMO_SHORT } from '@/lib/copy/licence';
import {
  CANCELLED_AT_CLOSE,
  CANCELLED_NO_COMMISSION,
  CANCELLED_ROUND_LABEL,
  CANCELLED_ROUND_LABEL_CAP,
} from '@/lib/copy/rounds';
import type { PoolHistoryPoint } from '@/lib/data/types';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const plain = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

// ── the shared sentences ───────────────────────────────────────────────────────────────────────────────────────────────

describe('web#1 web#0 runner#1 — ONE wording for what a cancelled round does to the money', () => {
  it('the constants say: stakes refunded, the fee kept, no commission', () => {
    expect(CANCELLED_ROUND_LABEL).toBe('cancelled · stakes refunded, fee kept');
    expect(CANCELLED_ROUND_LABEL_CAP).toBe('Cancelled · stakes refunded, fee kept');
    expect(CANCELLED_NO_COMMISSION).toBe('Cancelled rounds earn no commission: stakes are refunded and the platform fee is kept.');
    expect(CANCELLED_AT_CLOSE).toContain('every stake is refunded to Owed; the platform fee is kept');
  });

  it('no constant says the fee is refunded', () => {
    for (const s of [CANCELLED_ROUND_LABEL, CANCELLED_ROUND_LABEL_CAP, CANCELLED_NO_COMMISSION, CANCELLED_AT_CLOSE]) {
      expect(s).toMatch(/\bkept\b/);
      expect(s).not.toMatch(/fees? (is |are )?refunded/i);
    }
  });
});

describe('web#5 — the e-mail hedge', () => {
  it('says production will e-mail and the DEMO build sends none', () => {
    expect(EMAIL_DEMO_NOTE).toBe('In production we e-mail you; this DEMO build sends none yet.');
    expect(ANTI_PHISHING_EMAIL_NOTE).toBe(
      'In production every e-mail from us will show your anti-phishing code; this DEMO build sends none yet.',
    );
    for (const s of [EMAIL_DEMO_NOTE, ANTI_PHISHING_EMAIL_NOTE]) expect(s).toContain('this DEMO build sends none yet.');
  });
});

describe('web#6 — the licence sentences', () => {
  it('say no licence is held', () => {
    expect(LICENCE_DEMO_SHORT).toBe('DEMO build: no licence held');
    expect(LICENCE_DEMO_PARTICIPATE).toContain('no licence held');
    expect(LICENCE_DEMO_PARTICIPATE).toContain('where an applicable licence permits it');
  });
});

// ── runner#0 / web#17: the pool chart ──────────────────────────────────────────────────────────────────────────────────

const POINTS: PoolHistoryPoint[] = [
  { roundNumber: 101, closesAt: '2026-05-01T20:00:00Z', pool: '120000.00', status: 'settled' },
  { roundNumber: 102, closesAt: '2026-05-02T20:00:00Z', pool: '90000.00', status: 'cancelled' },
  { roundNumber: 103, closesAt: '2026-05-03T20:00:00Z', pool: '150000.00', status: 'open' },
] as unknown as PoolHistoryPoint[];

describe('runner#0 web#17 — the pool chart is "Example data" unless it is live', () => {
  it('default (no live prop): the accessible title says Example data, and nothing says Live', () => {
    const t = plain(html(<PoolBalanceChart points={POINTS} minPool="1000" />));
    expect(t).toContain('Example data.');
    expect(t).not.toMatch(/Live ·/);
    expect(t).not.toMatch(/live pool/i);
  });

  it('live={false} is the same as the default', () => {
    const t = plain(html(<PoolBalanceChart points={POINTS} minPool="1000" live={false} />));
    expect(t).toContain('Example data.');
    expect(t).not.toMatch(/Live ·/);
  });

  it('live={true}: no "Example data" prefix (the endpoint of an open round may say Live)', () => {
    const t = plain(html(<PoolBalanceChart points={POINTS} minPool="1000" live />));
    expect(t).not.toContain('Example data.');
    expect(t).toContain('Closing pool per daily round');
  });

  it('the cancelled round is labelled with the shared constant (fee kept), live or not', () => {
    for (const live of [false, true]) {
      const t = plain(html(<PoolBalanceChart points={POINTS} minPool="1000" live={live} />));
      expect(t).toContain(CANCELLED_ROUND_LABEL);
      expect(t).not.toMatch(/fees? (is |are )?refunded/i);
    }
  });
});

// ── web#15: the donut's shares add up to 100 ───────────────────────────────────────────────────────────────────────────

const total = (labels: string[]) => labels.reduce((s, l) => s + Number(l.replace('%', '')), 0);

describe('web#15 — the share labels of one chart add up to exactly 100', () => {
  it('0.10 : 0.70 (the report case) is 13% + 87%, not 13% + 88% = 101%', () => {
    expect(sharePercents(['0.10', '0.70'])).toEqual(['13%', '87%']);
  });

  it('three equal parts: 34 + 33 + 33 (a tie goes to the earlier part)', () => {
    expect(sharePercents(['1', '1', '1'])).toEqual(['34%', '33%', '33%']);
  });

  it('a part under 10% gives every label one decimal (so the labels still add up)', () => {
    const out = sharePercents(['4.6', '45.4', '50']);
    expect(out).toEqual(['4.6%', '45.4%', '50.0%']);
    expect(total(out)).toBeCloseTo(100, 10);
  });

  it('an empty / zero chart is "—" for every part, never NaN', () => {
    expect(sharePercents(['0', '0'])).toEqual(['—', '—']);
    expect(sharePercents([])).toEqual([]);
  });

  it('a zero part among others is 0% and the rest still add up', () => {
    const out = sharePercents(['0', '3', '1']);
    expect(out[0]).toMatch(/^0(\.0)?%$/);
    expect(total(out)).toBeCloseTo(100, 10);
  });

  it('property: for 400 pseudo-random charts of 1-4 parts the labels add up to 100 (integers, or one decimal when a part is under 10%)', () => {
    let seed = 20260515;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let n = 0; n < 400; n++) {
      const parts = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => (rnd() * (rnd() < 0.3 ? 5 : 900)).toFixed(2));
      if (parts.every((p) => Number(p) === 0)) continue;
      const out = sharePercents(parts);
      expect(out, parts.join(',')).toHaveLength(parts.length);
      expect(total(out), `${parts.join(',')} → ${out.join(' ')}`).toBeCloseTo(100, 8);
      for (const l of out) expect(l).toMatch(/^\d{1,3}(\.\d)?%$/);
    }
  });

  it('a single label on its own (no siblings) keeps the old behaviour', () => {
    expect(sharePercent('0.10', '0.80')).toBe('13%'); // 12.5 → 13, half up
    expect(sharePercent('5', '100')).toBe('5.0%');
  });

  it('DonutChart prints the legend labels from sharePercents (13% + 87%) and no 88%', () => {
    const out = plain(
      html(
        <DonutChart
          parts={[
            { key: 'a', label: 'Jackpot', value: '0.10', token: 'chart-prize-1' },
            { key: 'b', label: 'Runner-up', value: '0.70', token: 'chart-prize-2' },
          ]}
          totalLabel="Total"
          centreCaption="of the pool"
          ariaLabel="Prize split"
        />,
      ),
    );
    expect(out).toContain('13%');
    expect(out).toContain('87%');
    expect(out).not.toContain('88%');
  });
});

// ── web#7: Privy in the storage inventory and on the cookie page ───────────────────────────────────────────────────────

const PRIVY_COOKIES = ['privy-token', 'privy-refresh-token', 'privy-id-token', 'privy-session'];
const PRIVY_LOCAL = [
  'privy:token',
  'privy:refresh_token',
  'privy:id_token',
  'privy:pat',
  'privy:active-user',
  'privy:saved-users',
  'privy:caid',
  'privy:state_code',
  'privy:code_verifier',
  'privy:headless_oauth',
  'privy:oauth_disable_signup',
  'privy:connections',
];
const PRIVY_PREFIXES = ['privy:guest:', 'privy:wallet:', 'privy:cross-app:'];

describe('web#7 — Privy’s own storage is in the inventory and on the cookie policy page', () => {
  const privy = STORAGE_INVENTORY.filter((i) => i.scope === 'privy-only');

  it('every Privy cookie / localStorage key / prefix is listed as essential, scope privy-only', () => {
    for (const k of PRIVY_COOKIES) {
      const it = privy.find((i) => i.key === k);
      expect(it, k).toBeDefined();
      expect(it!.kind).toBe('cookie');
      expect(it!.cls).toBe('essential');
    }
    for (const k of PRIVY_LOCAL) {
      const it = privy.find((i) => i.key === k);
      expect(it, k).toBeDefined();
      expect(it!.kind).toBe('localStorage');
      expect(it!.cls).toBe('essential');
    }
    for (const k of PRIVY_PREFIXES) {
      const it = privy.find((i) => i.key === k);
      expect(it, k).toBeDefined();
      expect(it!.prefix, k).toBe(true);
    }
    expect(privy).toHaveLength(PRIVY_COOKIES.length + PRIVY_LOCAL.length + PRIVY_PREFIXES.length);
  });

  it('isDocumented() accepts the keys and prefixed keys (so the "no undocumented key" scans stay green if Privy is ever referenced)', () => {
    for (const k of [...PRIVY_COOKIES, ...PRIVY_LOCAL]) expect(isDocumented(k), k).toBe(true);
    expect(isDocumented('privy:wallet:0xabc')).toBe(true);
    expect(isDocumented('privy:guest:anything')).toBe(true);
    expect(isDocumented('privy:cross-app:x')).toBe(true);
    expect(isDocumented('privy:not-a-key')).toBe(false);
  });

  it('every entry says its lifetime is Privy’s, not ours, and has a purpose', () => {
    for (const i of privy) {
      expect(i.lifetime, i.key).toMatch(/Privy/);
      expect(i.purpose.length, i.key).toBeGreaterThan(20);
    }
  });

  it('the analytics id is described as Privy’s own analytics id (not strictly necessary), not as essential to sign-in', () => {
    const caid = privy.find((i) => i.key === 'privy:caid')!;
    expect(caid.purpose).toMatch(/analytics/i);
  });

  it('the rendered cookie policy lists every Privy key and says it is only when Privy sign-in is enabled (not the DEMO build)', () => {
    const doc = legalDoc('cookies');
    const t = plain(html(<div>{doc.sections.map((s) => <div key={s.id}>{s.body}</div>)}</div>));
    for (const k of [...PRIVY_COOKIES, ...PRIVY_LOCAL, ...PRIVY_PREFIXES]) expect(t, k).toContain(k);
    expect(t).toContain('Only when Privy sign-in is enabled (not in the DEMO build');
  });

  it('the dev / staff list does not swallow the Privy entries, and the plain list stays free of both', () => {
    const plainKeys = storageOf('essential')
      .filter((i) => !i.scope)
      .map((i) => i.key);
    for (const k of [...PRIVY_COOKIES, ...PRIVY_LOCAL]) expect(plainKeys).not.toContain(k);
    expect(plainKeys.some((k) => k.startsWith('gp.admin'))).toBe(false);
  });
});

// ── runner#7: exactly one h1 ───────────────────────────────────────────────────────────────────────────────────────────

const h1s = (h: string) => (h.match(/<h1[\s>]/g) ?? []).length;

describe('runner#7 — a gate that IS the whole page renders exactly one h1', () => {
  it('EmptyState: default title is a paragraph (no heading); titleAs="h1" is the one page heading, marked for the sole-heading check', () => {
    const def = html(<EmptyState title="Nothing here" />);
    expect(h1s(def)).toBe(0);
    expect(def).not.toContain('data-gp-page-heading');
    const one = html(<EmptyState title="You need access" titleAs="h1" />);
    expect(h1s(one)).toBe(1);
    expect(one).toContain('data-gp-page-heading');
    expect(one).toContain('You need access');
    const two = html(<EmptyState title="Sub" titleAs="h2" />);
    expect(h1s(two)).toBe(0);
    expect(two).toContain('<h2');
  });

  it('guest heading: the two member-only routes the verification found without a heading now have one', () => {
    expect(guestHeadingFor('/account/kyc/verify')).toBe('Sign in to view your identity verification');
    expect(guestHeadingFor('/wallet/withdraw/WD-1')).toBe('Sign in to view your withdrawal');
    expect(guestHeadingFor('/wallet/withdraw/WD-1/')).toBe('Sign in to view your withdrawal');
    // anchored: one segment only, and the table's own rows are unchanged
    expect(guestHeadingFor('/wallet/withdraw')).toBe('Sign in to view withdrawals');
    expect(guestHeadingFor('/wallet/withdraw/WD-1/extra')).toBeNull();
    expect(guestHeadingFor('/wallet/deposit/x')).toBeNull();
    expect(guestHeadingFor('/account/vip')).toBeNull();
  });

  it('GuestPageHeading renders one sr-only h1 on those routes and nothing on a route that has its own', () => {
    expect(h1s(html(<GuestPageHeading pathname="/account/kyc/verify" />))).toBe(1);
    expect(h1s(html(<GuestPageHeading pathname="/wallet/withdraw/WD-9" />))).toBe(1);
    expect(h1s(html(<GuestPageHeading pathname="/account/vip" />))).toBe(0);
    expect(GUEST_HEADING_ROUTES).toContain('/account/kyc/verify');
  });
});

describe('web#17 — the Global Pool tile is never tagged LIVE on the mock data source', () => {
  const open = { ...NO_LIVE, poolOpen: true, poolParticipants: 3166 };

  it('tileFacts: a real feed still tags LIVE; the mock fixtures (exampleData) keep the DEMO count and drop the tag', () => {
    expect(tileFacts('global-pool', open)).toMatchObject({ players: 3166, tag: 'live' });
    expect(tileFacts('global-pool', { ...open, exampleData: true })).toMatchObject({ players: 3166, tag: undefined });
    expect(tileFacts('orbit-rush', { ...NO_LIVE, orbitRushBets: 2, orbitRushLive: true, exampleData: true }).tag).toBeUndefined();
    expect(tileFacts('orbit-rush', { ...NO_LIVE, orbitRushBets: 2, orbitRushLive: true }).tag).toBe('live');
  });

  it('the details-page pill has no green live dot for a DEMO round and is labelled as a sample', () => {
    expect(presenceOf('global-pool', false, null, open)).toMatchObject({ live: true, sample: false });
    expect(presenceOf('global-pool', false, null, { ...open, exampleData: true })).toMatchObject({ live: false, sample: true });
  });
});

describe('web#13 - the chart x-axis dates fit a narrow chart', () => {
  it('uses fewer dates the narrower the chart is, and never fewer than the step that fits ~40 px dates in a 14-point series', () => {
    const widths = [200, 245, 299, 300, 310, 439, 440, 559, 560, 900, 1200];
    const steps = widths.map(axisLabelStep);
    // monotone: a wider chart never shows fewer dates
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeLessThanOrEqual(steps[i - 1]!);
    // a 320 px phone gives the chart ~245 px (plot ~190 px for 13 gaps): 4 points apart put the dates 6 px into each other
    expect(axisLabelStep(245)).toBeGreaterThanOrEqual(6);
    expect(axisLabelStep(310)).toBe(4);
    expect(axisLabelStep(1200)).toBe(2);
  });
});
