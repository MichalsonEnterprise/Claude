/**
 * Close-out pass 4 (web): P4-R38b per-player browser storage is cleared on sign-out / account switch, P4-OVF the
 * threshold marker label never leaves its bar, P4-Q15b the lobby's gambling CTAs are neutral until the account status is
 * known, P4-COPY-a restricted-page copy only says what is true for the account's flags, P4-E2E the e2e round helper's
 * database guard. Each test failed on the code before its fix.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { copyFor } from '@/components/auth/restricted';
import type { RestrictedVariant } from '@/components/auth/restricted-variants';
import { regulatoryCopy, type RegulatoryKind } from '@/components/compliance/regulatory-copy';
import { homeGamingState } from '@/components/home/home-context';
import { MemberEntryCta } from '@/components/home/member-cta';
import { markerLabelPlacement } from '@/components/home/pool-live';
import type { AccountStatus } from '@/lib/api/auth';
import {
  DEVICE_STORAGE_KEYS,
  PLAYER_STORAGE,
  PLAYER_STORAGE_OWNER_KEY,
  claimPlayerStorage,
  clearPlayerStorage,
  identityChange,
  isPlayerStorageKey,
  type PlayerStores,
} from '@/lib/auth/player-storage';

import { assertDemoDatabase } from '../e2e/helpers/db-guard';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

/** In-memory Web Storage (enough of the interface for the registry). */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  [name: string]: unknown;
}
const stores = (): { s: PlayerStores; session: MemoryStorage; local: MemoryStorage } => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  return { s: { session, local }, session, local };
};

// ── P4-R38b ──────────────────────────────────────────────────────────────────────────────────────

describe('P4-R38b player-scoped browser storage', () => {
  const seedPlayerState = (session: MemoryStorage) => {
    session.setItem('gp.withdrawDraft', '{"address":"0x2222222222222222222222222222222222222222"}');
    session.setItem('gp.roulette.lastBets', '[{"type":"red","amount":"1.00"}]');
    session.setItem('gp.stepUp.withdrawal', '{"stepUpToken":"t"}');
    session.setItem('gp.stepUp.security_settings', '{"stepUpToken":"t2"}');
    session.setItem('gp.newDeviceDismissed', '["s1"]');
  };

  it('classifies the registry: draft, roulette bets, step-up tokens and dismissed alerts are player state', () => {
    for (const key of [
      'gp.withdrawDraft',
      'gp.roulette.lastBets',
      'gp.stepUp.withdrawal',
      'gp.stepUp.whitelist_change',
      'gp.newDeviceDismissed',
    ])
      expect(isPlayerStorageKey('session', key), key).toBe(true);
    // The 18+ confirmation, location override, sidebar preference, DEV MOCK session and admin session are not.
    for (const key of DEVICE_STORAGE_KEYS) {
      expect(isPlayerStorageKey('session', key), key).toBe(false);
      expect(isPlayerStorageKey('local', key), key).toBe(false);
    }
    // area matters: a localStorage key of the same name is not in the registry
    expect(isPlayerStorageKey('local', 'gp.withdrawDraft')).toBe(false);
  });

  it('clearPlayerStorage removes every player-scoped key and keeps the device state', () => {
    const { s, session, local } = stores();
    seedPlayerState(session);
    session.setItem(PLAYER_STORAGE_OWNER_KEY, 'did:privy:a');
    session.setItem('gp.ageGate.under18', '1');
    session.setItem('gp.admin.session', '{"refreshToken":"x"}');
    local.setItem('gp.sidebar', 'collapsed');
    local.setItem('gp.devMockSession', '{"did":"did:privy:a"}');
    local.setItem('gp.ageGate', '{"confirmedAt":"2026-11-30T00:00:00Z"}');

    const removed = clearPlayerStorage(s);

    expect(removed.sort()).toEqual(
      [
        'session:gp.newDeviceDismissed',
        `session:${PLAYER_STORAGE_OWNER_KEY}`,
        'session:gp.roulette.lastBets',
        'session:gp.stepUp.security_settings',
        'session:gp.stepUp.withdrawal',
        'session:gp.withdrawDraft',
      ].sort(),
    );
    expect(session.getItem('gp.withdrawDraft')).toBeNull();
    expect(session.getItem('gp.stepUp.withdrawal')).toBeNull();
    expect(session.getItem('gp.ageGate.under18')).toBe('1');
    expect(session.getItem('gp.admin.session')).not.toBeNull();
    expect(local.getItem('gp.sidebar')).toBe('collapsed');
    expect(local.getItem('gp.devMockSession')).not.toBeNull();
    expect(local.getItem('gp.ageGate')).not.toBeNull();
  });

  it('never throws on blocked or throwing storage', () => {
    expect(clearPlayerStorage({ session: null, local: null })).toEqual([]);
    expect(claimPlayerStorage('did:privy:a', { session: null, local: null })).toBe('claimed');
    const angry = new Proxy(new MemoryStorage(), {
      get() {
        throw new Error('SecurityError');
      },
    }) as unknown as Storage;
    expect(() => clearPlayerStorage({ session: angry, local: angry })).not.toThrow();
    expect(() => claimPlayerStorage('did:privy:a', { session: angry, local: angry })).not.toThrow();
  });

  it('claimPlayerStorage: a tab owned by another account is emptied for the new one; an unowned tab is only stamped', () => {
    const { s, session } = stores();
    // fresh tab (a guest or a QA seed wrote something): stamped, nothing removed
    session.setItem('gp.roulette.lastBets', '[]');
    expect(claimPlayerStorage('did:privy:a', s)).toBe('claimed');
    expect(session.getItem('gp.roulette.lastBets')).toBe('[]');
    expect(session.getItem(PLAYER_STORAGE_OWNER_KEY)).toBe('did:privy:a');
    // same account again: untouched
    expect(claimPlayerStorage('did:privy:a', s)).toBe('same');
    expect(session.getItem('gp.roulette.lastBets')).toBe('[]');
    // another account (signed in from a second tab, this one reloaded): A's keys are gone before B reads anything
    seedPlayerState(session);
    expect(claimPlayerStorage('did:privy:b', s)).toBe('replaced');
    for (const e of PLAYER_STORAGE)
      if (e.key) expect(session.getItem(e.key), e.key).toBeNull();
    expect(session.getItem('gp.stepUp.withdrawal')).toBeNull();
    expect(session.getItem(PLAYER_STORAGE_OWNER_KEY)).toBe('did:privy:b');
  });

  it('identityChange: sign-out and account switch clear; a guest signing in does not', () => {
    const A = 'did:privy:a';
    const B = 'did:privy:b';
    expect(identityChange({ status: 'member', did: A }, { status: 'guest', did: null })).toBe('signed-out');
    expect(identityChange({ status: 'member', did: A }, { status: 'member', did: B })).toBe('switched');
    expect(identityChange({ status: 'guest', did: null }, { status: 'member', did: B })).toBeNull();
    expect(identityChange({ status: 'loading', did: null }, { status: 'member', did: A })).toBeNull();
    expect(identityChange({ status: 'member', did: A }, { status: 'member', did: A })).toBeNull();
    // the DID is briefly unknown while the status is still loading — not a switch
    expect(identityChange({ status: 'member', did: A }, { status: 'loading', did: null })).toBeNull();
  });

  /** Every `gp.` / `gp_` storage key literal in src/ must be classified (player-scoped or device-level). */
  it('drift check: every storage key used in src/ is in the registry or in the device list — and the registry has no stale entry', () => {
    const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => path.join(SRC, f))
      .filter((f) => !f.endsWith(`${path.sep}lib${path.sep}auth${path.sep}player-storage.ts`));
    const used = new Map<string, string>();
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/['"`](gp[._][A-Za-z0-9._]*)/g)) used.set(m[1]!, path.relative(SRC, file));
    }
    expect(used.size).toBeGreaterThan(8);
    const unclassified = [...used].filter(
      ([key]) =>
        !DEVICE_STORAGE_KEYS.includes(key) &&
        !isPlayerStorageKey('session', key) &&
        !isPlayerStorageKey('local', key) &&
        key !== PLAYER_STORAGE_OWNER_KEY,
    );
    expect(
      unclassified,
      'classify new storage keys in src/lib/auth/player-storage.ts (PLAYER_STORAGE or DEVICE_STORAGE_KEYS)',
    ).toEqual([]);
    for (const e of PLAYER_STORAGE) {
      const needle = e.key ?? e.prefix!;
      expect(
        [...used.keys()].some((k) => k === needle || k.startsWith(needle)),
        `${needle} is not used anywhere in src/ — remove it from PLAYER_STORAGE`,
      ).toBe(true);
    }
  });
});

// ── P4-OVF ───────────────────────────────────────────────────────────────────────────────────────

describe('P4-OVF markerLabelPlacement', () => {
  it('keeps the label centred on normal markers (visual 1:1)', () => {
    for (const m of [0.2, 0.25, 0.5, 0.75, 0.8]) {
      const p = markerLabelPlacement(m);
      expect(p.align, String(m)).toBe('center');
      expect(p.style).toEqual({ left: `${m * 100}%` });
    }
  });

  it('anchors the label to the marker at either end so it never leaves the bar', () => {
    // pool at / below the minimum ⇒ marker = 1.0: end-aligned, flush with the bar's right edge
    expect(markerLabelPlacement(1)).toEqual({ align: 'end', style: { right: '0%' } });
    expect(markerLabelPlacement(0.9).align).toBe('end');
    expect(markerLabelPlacement(0)).toEqual({ align: 'start', style: { left: '0%' } });
    expect(markerLabelPlacement(0.1).align).toBe('start');
  });

  it('clamps out-of-range and non-finite markers', () => {
    expect(markerLabelPlacement(1.4)).toEqual({ align: 'end', style: { right: '0%' } });
    expect(markerLabelPlacement(-3)).toEqual({ align: 'start', style: { left: '0%' } });
    expect(markerLabelPlacement(Number.NaN)).toEqual({ align: 'start', style: { left: '0%' } });
    expect(markerLabelPlacement(Number.POSITIVE_INFINITY).align).toBe('end');
  });

  it('a label box of half the bar width can never leave the bar, whatever the marker', () => {
    // Model: bar 0…W, label width w ≤ 0.3 W. start → [m, m+w]; end → [m−w, m]; center → [m−w/2, m+w/2].
    const W = 1000;
    const w = 300;
    for (let i = 0; i <= 100; i += 1) {
      const m = i / 100;
      const p = markerLabelPlacement(m);
      const x = m * W;
      const [l, r] = p.align === 'start' ? [x, x + w] : p.align === 'end' ? [x - w, x] : [x - w / 2, x + w / 2];
      expect(l, `marker ${m}`).toBeGreaterThanOrEqual(-0.0001);
      expect(r, `marker ${m}`).toBeLessThanOrEqual(W + 0.0001);
    }
  });
});

// ── P4-Q15b ──────────────────────────────────────────────────────────────────────────────────────

describe('P4-Q15b lobby gambling CTAs while the account status is unknown', () => {
  const open = { paused: { gaming: false, deposits: false, withdrawals: false } };
  const paused = { paused: { gaming: true, deposits: true, withdrawals: false } };

  it('homeGamingState: guests unchanged; members neutral until the status answers; a pause is never open', () => {
    const base = { checkAccount: true, failed: false };
    expect(homeGamingState({ ...base, viewer: 'guest', status: undefined })).toBe('open');
    expect(homeGamingState({ ...base, viewer: 'member', status: undefined })).toBe('checking');
    expect(homeGamingState({ ...base, viewer: 'member', status: null })).toBe('checking');
    expect(homeGamingState({ ...base, viewer: 'member', status: paused })).toBe('paused');
    expect(homeGamingState({ ...base, viewer: 'member', status: open })).toBe('open');
    // a failed check keeps the documented behaviour (the page renders, the API refuses) …
    expect(homeGamingState({ ...base, failed: true, viewer: 'member', status: undefined })).toBe('open');
    // … but a known pause (cached status, refetch failed) stays a pause
    expect(homeGamingState({ ...base, failed: true, viewer: 'member', status: paused })).toBe('paused');
    // dev preview / mock data source: there is no API session to ask
    expect(homeGamingState({ checkAccount: false, failed: false, viewer: 'member', status: undefined })).toBe('open');
  });

  it('MemberEntryCta: a link only when open; neutral and disabled while checking; disabled with a note when paused', () => {
    const icon = <span data-icon />;
    const render = (gaming: 'open' | 'checking' | 'paused') =>
      renderToStaticMarkup(<MemberEntryCta gaming={gaming} label="Enter round" icon={icon} block />);

    const ok = render('open');
    expect(ok).toMatch(/<a [^>]*href="\/pool"/);
    expect(ok).toContain('Enter round');

    const checking = render('checking');
    expect(checking).not.toContain('href="/pool"');
    expect(checking).toMatch(/<button[^>]*disabled/);
    expect(checking).toContain('data-gaming="checking"');
    expect(checking).toContain('Checking your account');
    expect(checking).not.toContain('Enter round');

    const stopped = render('paused');
    expect(stopped).not.toContain('href="/pool"');
    expect(stopped).toMatch(/<button[^>]*disabled/);
    expect(stopped).toContain('Enter round');
    expect(stopped).toContain('Entries and games are paused on your account.');
  });
});

// ── P4-COPY-a ────────────────────────────────────────────────────────────────────────────────────

describe('P4-COPY-a restricted-page copy is composed from the account flags', () => {
  const GATE: Record<RestrictedVariant, AccountStatus['gate']> = {
    suspended: 'suspended',
    'under-review': 'under_review',
    'self-excluded': 'self_excluded',
    region: 'region',
  };
  const status = (
    variant: RestrictedVariant,
    flags: { held: boolean; depositsBlocked: boolean; gaming: boolean; coolingOff?: boolean },
  ): AccountStatus => {
    const since = '2026-11-28T06:10:00Z';
    const restrictions: AccountStatus['restrictions'] = [
      ...(variant === 'suspended'
        ? [{ type: 'account_suspended' as const, since, reference: 'SUS-1' }]
        : []),
      ...(flags.held ? [{ type: 'withdrawals_frozen' as const, since, reference: 'FRZ-1' }] : []),
      ...(flags.depositsBlocked
        ? [{ type: 'deposits_blocked' as const, since, reference: 'DEP-1' }]
        : []),
    ];
    return {
      gate: GATE[variant],
      onboarded: true,
      status: variant === 'suspended' ? 'suspended' : 'active',
      restrictions,
      paused: {
        gaming: flags.gaming,
        deposits: flags.depositsBlocked || variant === 'suspended',
        withdrawals: flags.held,
      },
      selfExclusion:
        variant === 'self-excluded'
          ? {
              active: true,
              startsAt: since,
              endsAt: flags.coolingOff ? '2026-12-05T16:45:00Z' : '2027-11-27T16:45:00Z',
              kind: flags.coolingOff ? 'cooling_off' : 'self_exclusion',
            }
          : { active: false, startsAt: null, endsAt: null, kind: null },
      region: {
        current: { code: variant === 'region' ? 'US' : 'PT', name: variant === 'region' ? 'United States' : 'Portugal', permitted: variant !== 'region' },
        declared: { code: 'PT', name: 'Portugal', permitted: true },
        permitted: variant !== 'region',
      },
      isDemo: true,
    };
  };

  /** Everything the page says about the account, as plain text. */
  const everything = (variant: RestrictedVariant, st: AccountStatus) => {
    const c = copyFor(variant, st);
    const body = renderToStaticMarkup(<>{c.body}</>).replace(/<[^>]+>/g, ' ');
    return {
      c,
      text: [
        c.title,
        body,
        ...c.can.flatMap((i) => [i.title, i.body]),
        ...c.paused.flatMap((i) => [i.title, i.body]),
        c.balNote,
        ...c.steps.flatMap((i) => [i.title, i.body]),
      ]
        .join(' | ')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/\s+/g, ' '),
    };
  };

  const VARIANTS: RestrictedVariant[] = ['suspended', 'under-review', 'self-excluded', 'region'];
  const CLAIMS_WITHDRAWAL_WORKS = [
    /you can still take it out/i,
    /withdrawals stay open/i,
    /withdraw your (available )?balance( at any time)?/i,
    /and can be withdrawn/i,
    /withdraw (first|everything first)/i,
    /whitelisted address/i,
  ];

  for (const variant of VARIANTS)
    for (const held of [false, true])
      for (const depositsBlocked of [false, true])
        it(`${variant} · withdrawals ${held ? 'frozen' : 'open'} · deposits ${depositsBlocked ? 'blocked' : 'open'}`, () => {
          const st = status(variant, { held, depositsBlocked, gaming: true });
          const { c, text } = everything(variant, st);
          const canTitles = c.can.map((i) => i.title.toLowerCase());
          const pausedTitles = c.paused.map((i) => i.title);
          if (held) {
            // no sentence promises withdrawing; the hold is listed under what is paused
            for (const re of CLAIMS_WITHDRAWAL_WORKS) expect(text, String(re)).not.toMatch(re);
            expect(canTitles.filter((t) => t.startsWith('withdraw'))).toEqual([]);
            expect(pausedTitles).toContain('Withdrawals');
          } else {
            // without a hold, withdrawing is among what still works and nothing says it is paused
            expect(canTitles.some((t) => t.startsWith('withdraw')) || variant === 'under-review').toBe(true);
            expect(pausedTitles).not.toContain('Withdrawals');
            expect(text).not.toMatch(/Withdrawals are on hold/i);
          }
          if (variant === 'under-review') {
            // deposits: "credited when confirmed" only while nothing blocks deposits
            if (depositsBlocked) expect(c.balNote).not.toMatch(/credited when confirmed/i);
            else expect(c.balNote).toMatch(/credited when confirmed/i);
          }
        });

  it('a break (cooling-off) uses the ERR-05 copy and gets the same treatment', () => {
    for (const held of [false, true]) {
      const { text, c } = everything(
        'self-excluded',
        status('self-excluded', { held, depositsBlocked: false, gaming: true, coolingOff: true }),
      );
      expect(c.badge.label).toBe('On a break');
      if (held) for (const re of CLAIMS_WITHDRAWAL_WORKS) expect(text, String(re)).not.toMatch(re);
    }
  });

  it('the suspension body names the hold instead of "you can still take it out"', () => {
    const open = everything('suspended', status('suspended', { held: false, depositsBlocked: false, gaming: true }));
    expect(open.text).toMatch(/you can still take it out/i);
    const frozen = everything('suspended', status('suspended', { held: true, depositsBlocked: false, gaming: true }));
    expect(frozen.text).toMatch(/withdrawals are on hold too/i);
  });

  describe('ERR-05 regulatoryCopy with withdrawalsPaused', () => {
    const KINDS: RegulatoryKind[] = ['region', 'self_excluded', 'cooling_off'];
    for (const kind of KINDS) {
      it(`${kind}: the withdraw entry and action give way to the hold`, () => {
        const free = regulatoryCopy(kind, { signedIn: true, endsAt: null, countryName: 'Italy' });
        expect(free.stillWorks.some((i) => /^withdraw/i.test(i.title))).toBe(true);
        expect(free.actions[0]!.role).toBe('withdraw');
        expect(free.paused.map((i) => i.title)).not.toContain('Withdrawals');

        const held = regulatoryCopy(kind, {
          signedIn: true,
          endsAt: null,
          countryName: 'Italy',
          withdrawalsPaused: true,
        });
        expect(held.stillWorks.some((i) => /withdraw/i.test(i.title))).toBe(false);
        expect(held.paused.map((i) => i.title)).toContain('Withdrawals');
        expect(held.actions.some((a) => a.role === 'withdraw' || a.role === 'sign_in')).toBe(false);
        expect(held.actions[0]!.role).toBe('support');
        expect(`${held.title} ${held.body}`).not.toMatch(/withdraw/i);
      });
    }
  });
});

// ── P4-E2E ───────────────────────────────────────────────────────────────────────────────────────

describe('P4-E2E assertDemoDatabase (the e2e round helper writes only to local DEMO / test databases)', () => {
  const ok = (url: string, env: Record<string, string | undefined> = {}) =>
    assertDemoDatabase(url, env).database;

  it('accepts the dev, test and per-agent scratch databases on this machine', () => {
    expect(ok('postgresql://postgres@127.0.0.1:5432/globalpool')).toBe('globalpool');
    expect(ok('postgresql://postgres@localhost:5432/globalpool_test?schema=public')).toBe('globalpool_test');
    expect(ok('postgres://postgres@127.0.0.1/globalpool_web')).toBe('globalpool_web');
    expect(ok('postgresql://postgres@[::1]:5432/globalpool_pool')).toBe('globalpool_pool');
  });

  it('refuses everything else', () => {
    for (const url of [
      'postgresql://postgres@127.0.0.1:5432/postgres',
      'postgresql://postgres@127.0.0.1:5432/globalpool_production',
      'postgresql://postgres@127.0.0.1:5432/globalpool_prod',
      'postgresql://postgres@127.0.0.1:5432/globalpool_live_backup',
      'postgresql://postgres@127.0.0.1:5432/mainnet',
      'postgresql://postgres@db.example.com:5432/globalpool',
      'postgresql://postgres@10.0.0.5:5432/globalpool_test',
      'mysql://root@127.0.0.1:3306/globalpool',
      'not a url',
      '',
    ])
      expect(() => ok(url), url).toThrow(/refused/);
  });

  it('refuses while REAL_MONEY_ENABLED is true', () => {
    const url = 'postgresql://postgres@127.0.0.1:5432/globalpool';
    expect(() => ok(url, { REAL_MONEY_ENABLED: 'true' })).toThrow(/REAL_MONEY_ENABLED/);
    expect(() => ok(url, { REAL_MONEY_ENABLED: ' TRUE ' })).toThrow(/REAL_MONEY_ENABLED/);
    expect(ok(url, { REAL_MONEY_ENABLED: 'false' })).toBe('globalpool');
  });
});
