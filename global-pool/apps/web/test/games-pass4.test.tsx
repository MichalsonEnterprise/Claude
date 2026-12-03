/**
 * Games close-out pass 4 (key "games"):
 *  P4-Q28      auto-play reports a roll only when its result is on screen (reveal gate)
 *  P4-G01      Double Side shows legacy DEMO history rows (no params, dice-shaped outcome) without crashing and without
 *              inventing a side
 *  P4-G04      a break / self-exclusion of unknown kind never reads "Permanently"; open-hand refusals and the /games region
 *              banner use the shared regulatory components
 *  P4-COPY-b   the "blocked" / loss-limit copy only claims what is true about withdrawals (matrix)
 * DEMO credits only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const media = vi.hoisted(() => ({ wide: true }));
vi.mock('@/lib/hooks/use-media-query', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMediaQuery: () => media.wide,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/games',
  useSearchParams: () => new URLSearchParams(),
}));

import { RecentFlips } from '@/components/games/coinflip/coinflip-game';
import {
  LEGACY_FLIP_NOTE,
  engineFlip,
  landedOfFlips,
  type CoinflipBet,
} from '@/components/games/coinflip/coinflip-math';
import { Verifier } from '@/components/games/coinflip/fairness';
import { FlipDetail, MyFlipsPage, detailText } from '@/components/games/coinflip/my-flips';
import {
  GameNotice,
  accountBlockKind,
  accountWithdrawalsPaused,
  blockedNoticeCopy,
  createRevealGate,
  exclusionKindUnknown,
  lossLimitBarCopy,
  lossLimitFunds,
} from '@/components/games/kit';
import { GamesLobby } from '@/components/games/lobby/games-lobby';
import { periodFrom } from '@/components/games/coinflip/coinflip-math';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AccountStatus } from '@/lib/api/auth';
import { gameKeys, type BetVerification } from '@/lib/api/games';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

const GUEST: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};
const MEMBER: AuthContextValue = {
  ...GUEST,
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
};

function render(
  node: React.ReactNode,
  auth: AuthContextValue = MEMBER,
  seed?: (qc: QueryClient) => void,
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

// ── P4-Q28 ───────────────────────────────────────────────────────────────────────────────────

describe('P4-Q28 · reveal gate (auto-play waits for the result to land)', () => {
  it('no reveal in progress → resolved at once (reduced motion, nothing in flight)', async () => {
    const g = createRevealGate();
    expect(g.revealing()).toBe(false);
    await expect(g.whenRevealed()).resolves.toBeUndefined();
  });
  it('a reveal in progress holds every waiter until end()', async () => {
    const g = createRevealGate();
    g.begin();
    expect(g.revealing()).toBe(true);
    const order: string[] = [];
    const a = g.whenRevealed().then(() => order.push('a'));
    const b = g.whenRevealed().then(() => order.push('b'));
    await Promise.resolve();
    expect(order).toEqual([]); // the marker has not landed: nothing is reported
    order.push('landed');
    g.end();
    await Promise.all([a, b]);
    expect(order).toEqual(['landed', 'a', 'b']);
    expect(g.revealing()).toBe(false);
  });
  it('end() is idempotent and a later reveal is gated again', async () => {
    const g = createRevealGate();
    g.end();
    g.begin();
    let released = false;
    const w = g.whenRevealed().then(() => (released = true));
    await Promise.resolve();
    expect(released).toBe(false);
    g.end();
    g.end();
    await w;
    expect(released).toBe(true);
  });
});

// ── P4-COPY-b ────────────────────────────────────────────────────────────────────────────────

const CLAIM = /withdrawals (are|aren’t) (not )?affected|withdrawals stay available|and withdrawals/i;

describe('P4-COPY-b · the blocked notice only claims what is true', () => {
  const matrix: [string, 'suspended' | 'gaming_blocked' | null, boolean, RegExp, RegExp | null][] = [
    // kind, withdrawalsPaused, must contain, must NOT match
    ['gaming block, withdrawals open', 'gaming_blocked', false, /Your balance, history and withdrawals are not affected by this pause/, null],
    ['gaming block + withdrawals frozen', 'gaming_blocked', true, /Withdrawals are on hold as well/, /not affected|aren’t affected/],
    ['suspended, withdrawals open', 'suspended', false, /while your account is suspended/, CLAIM],
    ['suspended + withdrawals frozen', 'suspended', true, /Withdrawals are on hold as well/, /not affected|aren’t affected/],
    ['reason unknown', null, false, /restricted or under review/, CLAIM],
    ['reason unknown + withdrawals frozen', null, true, /Withdrawals are on hold as well/, /not affected|aren’t affected/],
  ];
  it.each(matrix)('%s', (_name, kind, paused, must, mustNot) => {
    const copy = blockedNoticeCopy(kind, paused);
    expect(copy.title).toBe('Games are paused on your account');
    expect(copy.body).toMatch(must);
    if (mustNot) expect(copy.body).not.toMatch(mustNot);
    // DEMO credits are a separate play balance: said whenever the notice does not promise the wallet is untouched
    if (paused || kind !== 'gaming_blocked') expect(copy.body).toMatch(/DEMO game credits are separate from your wallet balance/);
    // the rendered card carries exactly that copy
    const html = render(<GameNotice kind="blocked" gameName="Pool Dice" blockedKind={kind} withdrawalsPaused={paused} />);
    expect(html).toContain(copy.body);
    expect(html).toContain('See why');
  });
  it('the card never claims anything about withdrawals when the gate does not say (props are optional — absent is "unknown")', () => {
    const html = render(<GameNotice kind="blocked" gameName="Pool Dice" />);
    expect(html).toContain('restricted or under review');
    expect(html).not.toMatch(/withdrawals are not affected/i);
  });
  it('loss limit: never "withdrawals aren’t affected" next to a withdrawals hold (card and session bar)', () => {
    expect(lossLimitFunds(false)).toBe('Your balance and withdrawals aren’t affected.');
    expect(lossLimitFunds(true)).toBe('Your balance isn’t affected by this limit.');
    expect(lossLimitBarCopy(false)).toBe('New bets are paused. Your history and withdrawals stay available.');
    expect(lossLimitBarCopy(true)).toBe('New bets are paused. Your history stays available.');
    // account-status loaded and no hold: the only state that may say withdrawals are fine (an absent prop is NOT that)
    const free = render(<GameNotice kind="loss_limit" gameName="Pool Dice" lossLimit={null} withdrawals="clear" />);
    expect(free).toContain('Your balance and withdrawals aren’t affected.');
    const held = render(<GameNotice kind="loss_limit" gameName="Pool Dice" lossLimit={null} withdrawalsPaused />);
    expect(held).not.toMatch(/withdrawals aren’t affected/);
    expect(held).toContain('Your balance isn’t affected by this limit.');
  });
  it('the gate derives the reason and the hold from account-status', () => {
    const base = {
      gate: 'under_review',
      onboarded: true,
      status: 'active',
      restrictions: [],
      paused: { gaming: false, deposits: false, withdrawals: false },
      selfExclusion: { active: false, startsAt: null, endsAt: null },
      region: { current: null, declared: null, permitted: true },
      isDemo: true,
    } as unknown as AccountStatus;
    const r = (type: AccountStatus['restrictions'][number]['type']) => ({ type, since: 'x', reference: 'r' });
    expect(accountBlockKind(base)).toBeNull();
    expect(accountBlockKind({ ...base, restrictions: [r('gaming_blocked')] })).toBe('gaming_blocked');
    expect(accountBlockKind({ ...base, restrictions: [r('account_suspended')] })).toBe('suspended');
    expect(accountBlockKind({ ...base, gate: 'suspended' })).toBe('suspended');
    // a review hold that does not touch gaming never blocks DEMO play (P3-Q18)
    expect(accountBlockKind({ ...base, restrictions: [r('withdrawals_frozen')] })).toBeNull();
    expect(accountWithdrawalsPaused(base)).toBe(false);
    expect(accountWithdrawalsPaused({ ...base, restrictions: [r('withdrawals_frozen')] })).toBe(true);
    expect(accountWithdrawalsPaused({ ...base, paused: { gaming: false, deposits: false, withdrawals: true } })).toBe(true);
    expect(accountWithdrawalsPaused(undefined)).toBe(false);
  });
  it('the ERR-05 cards drop the withdraw promise while a hold applies', () => {
    const until = '2026-12-05T10:00:00.000Z';
    const open = render(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt={until} withdrawals="clear" />,
    );
    expect(open).toContain('Withdraw your balance');
    const held = render(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt={until} withdrawalsPaused />,
    );
    expect(held).toContain('data-regulatory-state="cooling_off"');
    expect(held).not.toContain('Withdraw your balance');
    expect(held).toContain('Contact support');
  });
});

// ── P4-G04 ───────────────────────────────────────────────────────────────────────────────────

describe('P4-G04 · a break or self-exclusion of unknown kind is never "Permanently"', () => {
  it('exclusionKindUnknown: both unknown only', () => {
    expect(exclusionKindUnknown(null, null)).toBe(true);
    expect(exclusionKindUnknown(undefined, undefined)).toBe(true);
    expect(exclusionKindUnknown('cooling_off', null)).toBe(false);
    expect(exclusionKindUnknown('self_exclusion', null)).toBe(false); // permanent: kind known, no end date
    expect(exclusionKindUnknown(null, '2026-12-05T10:00:00.000Z')).toBe(false);
  });
  it('unknown kind + no end date → the neutral "Play is paused on your account" card (no duration invented)', () => {
    const html = render(<GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind={null} exclusionEndsAt={null} onRetry={() => undefined} />);
    expect(html).toContain('data-regulatory-state="paused_unknown"');
    expect(html).toContain('Play is paused on your account');
    expect(html).not.toMatch(/Permanently|self-excluded|on a break|until \d/i);
    expect(html).toContain('Check again');
    expect(html).toContain('Open your wallet');
    expect(html).not.toMatch(/\bVPN\b|proxy/i);
  });
  it('a known kind keeps the shared ERR-05 copy', () => {
    const brk = render(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt="2026-12-05T10:00:00.000Z" withdrawals="clear" />,
    );
    expect(brk).toContain('data-regulatory-state="cooling_off"');
    expect(brk).not.toContain('Permanently');
    const permanent = render(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="self_exclusion" exclusionEndsAt={null} withdrawals="clear" />,
    );
    expect(permanent).toContain('data-regulatory-state="self_excluded"');
    expect(permanent).toContain('Permanently');
  });
  it('the /games region banner is the shared RegulatoryNotice (withdraw first, restricted countries, no VPN hint)', () => {
    media.wide = true;
    const html = render(<GamesLobby previewRestricted />, GUEST);
    expect(html).toContain('GLOBAL POOL isn’t available in your region');
    expect(html).toContain('United States');
    expect(html).not.toContain('Games aren’t available in your region');
    expect(html.indexOf('Log in to withdraw')).toBeGreaterThan(-1);
    expect(html).toContain('Restricted countries');
    expect(html).not.toMatch(/use a VPN to|try a VPN|change your location/i);
  });
});

// ── P4-G01 ───────────────────────────────────────────────────────────────────────────────────

const REAL_SEED = 'a'.repeat(64);
/** A flip in the published engine shape. */
const REAL_FLIP = {
  id: '11111111-1111-4111-8111-111111111111',
  ref: 'CF-31',
  game: { slug: 'double-side', name: 'Double Side' },
  status: 'settled',
  stake: '2.50',
  payout: '0.00',
  net: '-2.50',
  multiplier: '0.0000',
  win: false,
  fee: '0.00',
  params: { pick: 'heads' },
  outcome: { pick: 'heads', side: 'tails', u32: 3_000_000_000, win: false },
  fairness: { seedPairId: 'p1', serverSeedHash: REAL_SEED, clientSeed: 'c1', nonce: 4, revealed: true },
  rulesVersion: 'double-side/1',
  currency: 'DEMO',
  createdAt: '2026-11-28T10:00:00.000Z',
  settledAt: '2026-11-28T10:00:00.000Z',
  isDemo: true,
} as unknown as CoinflipBet;
/** What seed-history-demo wrote before the engine: no params, a dice-shaped outcome (nova.k CF-21 … CF-26). */
const LEGACY_FLIP = {
  ...REAL_FLIP,
  id: '22222222-2222-4222-8222-222222222222',
  ref: 'CF-26',
  multiplier: null,
  params: null,
  outcome: { roll: '23.13', target: '49.00', condition: 'over', won: false, multiplier: '1.96' },
  fairness: { seedPairId: 'p2', serverSeedHash: REAL_SEED, clientSeed: 'demo-history-v1-2-nova', nonce: 1, revealed: true },
  rulesVersion: null,
} as unknown as CoinflipBet;

const page = (items: CoinflipBet[]) => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
  totalPages: 1,
  summary: {
    bets: items.length,
    wagered: '5.00',
    returned: '0.00',
    net: '-5.00',
    wins: 0,
    losses: items.length,
    landed: { heads: 0, tails: 1 },
    outcomes: { win: 0, lose: items.length, push: 0 },
  },
  currency: 'DEMO',
  isDemo: true,
});

describe('P4-G01 · legacy DEMO history rows in Double Side', () => {
  beforeEach(() => {
    media.wide = true;
  });

  it('engineFlip: only a pick + side + u32 outcome is a flip; landedOfFlips never counts the rest', () => {
    expect(engineFlip(REAL_FLIP)?.side).toBe('tails');
    expect(engineFlip(LEGACY_FLIP)).toBeNull();
    expect(engineFlip({ outcome: undefined })).toBeNull();
    expect(engineFlip({ outcome: { side: 'heads', u32: 1 } })).toBeNull(); // no pick
    expect(landedOfFlips([REAL_FLIP, LEGACY_FLIP, LEGACY_FLIP])).toEqual({ heads: 0, tails: 1, legacy: 2 });
    expect(landedOfFlips([])).toEqual({ heads: 0, tails: 0, legacy: 0 });
  });

  it('FlipDetail / detailText: the legacy row says "not replayable" — no crash, no result line from missing fields', () => {
    const html = render(<FlipDetail b={LEGACY_FLIP} />);
    expect(html).toContain(LEGACY_FLIP_NOTE);
    expect(html).not.toContain('Unsupported money input');
    const text = detailText(LEGACY_FLIP);
    expect(text).toContain(LEGACY_FLIP_NOTE);
    expect(text).not.toMatch(/Landed: Tails|Pick: Tails|NaN|undefined/);
    // a real flip still shows its mapping
    expect(render(<FlipDetail b={REAL_FLIP} />)).toMatch(/0\.6984 → at or above 0\.5000 → Tails/);
    expect(detailText(REAL_FLIP)).toContain('Pick: Heads · Landed: Tails');
  });

  const mine = (items: CoinflipBet[]) => (qc: QueryClient) =>
    qc.setQueryData(['games-kit', 'bets', 'double-side', 1, 10, { from: periodFrom('today') }], page(items));

  for (const [label, wide] of [['1440 (table)', true], ['390 (cards)', false]] as const) {
    it(`MyFlipsPage at ${label}: a legacy row renders as a neutral record next to a real flip`, () => {
      media.wide = wide;
      const html = render(<MyFlipsPage />, MEMBER, mine([REAL_FLIP, LEGACY_FLIP]));
      expect(html).toContain('CF-31');
      expect(html).toContain('CF-26');
      // the real flip keeps its sides; the legacy row has none
      if (wide) {
        expect(html).toContain('<td class="px-4"><span class="text-body-s text-text-tertiary">—</span></td>');
      } else {
        expect(html).toContain('Legacy demo record · not replayable');
        expect(html).toContain('Picked Heads · landed Tails');
      }
      // exactly one "landed Tails" — the real one (a legacy row never reads "Tails")
      expect(html.match(/landed Tails/g)?.length ?? 0).toBe(wide ? 0 : 1);
    });
  }

  it('RecentFlips (game page): legacy rows are neutral discs, not "landed Tails", and are left out of the tallies', () => {
    const html = render(<RecentFlips onVerify={() => undefined} />, MEMBER, (qc) =>
      qc.setQueryData(gameKeys.betsPage('double-side', 1, 12), page([LEGACY_FLIP, REAL_FLIP, LEGACY_FLIP])),
    );
    expect(html).toContain('CF-31: landed Tails, lose — verify');
    expect(html).toContain(`CF-26: ${LEGACY_FLIP_NOTE} — verify`);
    expect(html.match(/landed Tails/g)?.length).toBe(1);
    expect(html).toContain('Heads 0 · Tails 1 (2 legacy demo records not counted)');
  });

  it('Verifier: a legacy row with a revealed seed is reported as a failed verification — never as "Tails"', () => {
    const v = {
      bet: LEGACY_FLIP,
      verify: {
        game: 'double-side',
        rulesVersion: 'double-side/1',
        serverSeedHash: REAL_SEED,
        serverSeed: 'b'.repeat(64),
        clientSeed: 'demo-history-v1-2-nova',
        nonce: 1,
        stake: '2.50',
        params: {},
        stream: 'HMAC',
        library: '@gp/shared/fair → verifyBet()',
      },
      revealed: true,
      commitmentValid: false,
      recomputed: null,
      matches: false,
      replayable: false,
      message: 'This bet can’t be re-derived',
      isDemo: true,
    } as unknown as BetVerification;
    for (const wide of [true, false]) {
      media.wide = wide;
      const html = render(<Verifier v={v} onRevealed={() => undefined} />);
      expect(html).toContain('CF-26');
      expect(html).toMatch(/can.t be re-derived/);
      expect(html).not.toContain('Unsupported money input');
    }
  });
});
