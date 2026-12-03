/**
 * fx20 — wave-4 fix round (public web): one test for every defect that was fixed, each of which fails on the code as it was
 * at HEAD 9a4979d (see the report: the red state of the important ones was proven by putting the old code back for a run).
 * Finding ids refer to docs/reports-p1-interfaces-verify-all.json.
 */
import fs from 'node:fs';
import path from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEMO_GAMES } from '@gp/shared/demo';

import { Countdown } from '@/components/domain/countdown';
import { GameTile } from '@/components/domain/game-tile';
import { crashResultClass, ResultCard } from '@/components/games/crash/crash-stage';
import { moveRefusalCopy } from '@/components/games/kit/move-refusal';
import { NO_LIVE, playableSlugs, tileFacts } from '@/components/games/kit/tile-facts';
import { FairnessSection, drawProviderLabel } from '@/components/home/fairness';
import { FaqSection } from '@/components/home/faq';
import { categoryCounts, GamesSection } from '@/components/home/games';
import { HeroSection } from '@/components/home/hero';
import { HomeViewProvider, type HomeView } from '@/components/home/home-context';
import { NetworksSection, SecuritySection } from '@/components/home/info-sections';
import { BANNER_COPY } from '@/components/legal/cookie-consent';
import { legalDoc } from '@/components/legal/legal-docs';
import { STORAGE_INVENTORY, isDocumented, storageOf } from '@/components/legal/storage-inventory';
import { GUEST_HEADING_ROUTES, GuestPageHeading, guestHeadingFor } from '@/components/shell/guest-heading';
import { buttonVariants, iconButtonVariants } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApiRequestError } from '@/lib/api/client';
import { classifyGameError } from '@/lib/api/games';
import type { CrashMyBet } from '@/lib/api/orbit-rush';
import { DEVICE_STORAGE_KEYS, PLAYER_STORAGE, PLAYER_STORAGE_OWNER_KEY } from '@/lib/auth/player-storage';
import { FLAT_EDGE_LABEL, RANGE_EDGE_LABELS, publishedEdgeLabel } from '@/lib/data/edge-labels';
import { mockPoolSnapshot } from '@/lib/data/mock-home';
import { prefetchHome } from '@/lib/data/queries';
import { DEFAULT_SCENARIO, type HomeScenario } from '@/lib/data/types';
import nextConfig, { SECURITY_HEADERS } from '../next.config';

const WEB = path.resolve(import.meta.dirname, '..');
const SRC = path.join(WEB, 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => path.relative(SRC, p).split(path.sep).join('/');
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

async function renderHome(node: ReactElement, overrides: Partial<HomeView> = {}, scenario: HomeScenario = DEFAULT_SCENARIO) {
  const qc = new QueryClient();
  await prefetchHome(qc, scenario);
  const snapshot = mockPoolSnapshot(scenario);
  const view: HomeView = {
    viewer: 'guest',
    restricted: false,
    countryName: 'Portugal',
    scenario,
    snapshot,
    demoNow: undefined,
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

// ── web#0 / web#1 / web#5: the home Security section claims only what exists ─────────────────────────────────────────
describe('web#0 web#1 web#5 — home Security section', () => {
  const html = renderToStaticMarkup(<SecuritySection />);
  const text = plain(html);

  it('says the contracts are unaudited and testnet-only, with no invented version numbers', () => {
    expect(text).toContain('Unaudited contracts — testnet only');
    expect(text).toContain('No audit yet');
    expect(text).not.toMatch(/\bAudited contracts/i);
    expect(text).not.toMatch(/v1\.3\.0|v1\.1\.2|v1\.0\.4|VRFConsumer|Treasury v/);
    expect(text).not.toMatch(/DEMO placeholder/i);
  });

  it('does not claim segregated wallets or an hourly reconciliation (neither exists)', () => {
    expect(text).not.toMatch(/segregated/i);
    expect(text).not.toMatch(/every hour|hourly/i);
    expect(text).toContain('append-only double-entry ledger');
    expect(text).toContain('never the authority for on-chain balances');
  });

  it('"View contracts" points at an anchor that exists (/security#contract)', () => {
    expect(html).toContain('href="/security#contract"');
    expect(html).not.toContain('/security#contracts');
  });

  it('keeps the sign-in provider honest: authenticator codes protect withdrawals, not sign-in; the anti-phishing email is future tense', () => {
    expect(text).not.toContain('2FA on sign-in');
    expect(text).toContain('anti-phishing code now for the emails we will send');
  });

  it('no file in the web app (design-system specimens are fx21\'s) carries the invented versions or "Audited contracts"', () => {
    const offenders: string[] = [];
    for (const f of walk(SRC)) {
      const r = rel(f);
      if (r.includes('design-system')) continue;
      const s = fs.readFileSync(f, 'utf8');
      if (/\bAudited contracts|GlobalPool v\d|VRFConsumer v\d|Treasury v\d|segregated wallets|reconciled against the ledger every hour/i.test(s)) offenders.push(r);
    }
    expect(offenders).toEqual([]);
  });

  it('every /security#<anchor> link in the app has a section with that id', () => {
    const security = fs.readFileSync(path.join(SRC, 'components/info/security-center.tsx'), 'utf8');
    const ids = new Set([...security.matchAll(/\bid="([a-z-]+)"/g)].map((m) => m[1]));
    const missing: string[] = [];
    for (const f of walk(SRC)) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\/security#([a-z-]+)/g)) {
        if (!ids.has(m[1])) missing.push(`${rel(f)} → #${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

// ── web#3: planned networks state no fees; the draw card says what it is ─────────────────────────────────────────────
describe('web#3 — networks and the draw card', () => {
  it('only the enabled chain shows confirmations / fee / minimum rows; planned chains say so', async () => {
    const out = await renderHome(<NetworksSection />);
    expect(out.match(/Withdrawal network fee/g)?.length).toBe(1);
    expect(out.match(/Planned\. Not available — no fees or times are stated\./g)?.length).toBe(4);
    for (const fee of ['0.12 USDT', '0.02 USDT', '2.40 USDT', '0.01 USDT']) expect(out).not.toContain(fee);
  });

  it('the typed draw is labelled as an example, names no chain and never says "verified on-chain"', async () => {
    const out = await renderHome(<FairnessSection />);
    const t = plain(out);
    expect(t).toContain('Example of how a draw looks (DEMO)');
    expect(t).not.toContain('Arbitrum One');
    expect(t).not.toMatch(/verified on-chain/i);
    expect(t).toContain('DEV mock provider');
  });

  it('a mock-provider draw is never called Chainlink or on-chain', () => {
    expect(drawProviderLabel('mock')).toContain('not Chainlink');
    expect(drawProviderLabel('chainlink')).toBe('Chainlink VRF');
    expect(drawProviderLabel('example')).toContain('Example');
  });
});

describe('web#3 — the draw card is built from the real round when the API serves it', () => {
  it('maps GET /pool/rounds/:n/verify: provider, request id, times — and says "mock" for a mock provider', async () => {
    const { drawFromVerification } = await import('@/lib/data/queries');
    const view = drawFromVerification(
      {
        round: { id: 'r', number: 1247, status: 'settled', totalEntries: 10, pool: '100.00' },
        algorithm: { name: 'A', domain: '0x', description: '', roundIdUsed: '1247', prizeSplitBps: [], entryOrder: '' },
        randomness: {
          provider: 'mock',
          requestId: 'mock-demo-snapshot-1247',
          randomWord: '0xcd90953e37d408a0c1b1962a3c70784a244d765ea6905c8bd848ead379d9d372',
          requestedAt: '2026-12-01T20:00:04.000Z',
          fulfilledAt: '2026-12-01T20:00:41.000Z',
          fulfillTxHash: null,
        },
        winners: [],
        recomputed: { matchesStoredWinners: true },
      },
      true,
    );
    expect(view).toMatchObject({
      roundNumber: 1247,
      provider: 'mock',
      network: null,
      requestIdDisplay: 'mock-demo-snapshot-1247',
      status: 'settled',
      recomputedMatches: true,
      isDemo: true,
    });
    expect(view!.steps.map((s) => s.meta)).toEqual(['20:00:04 UTC', '37 s', '20:00:41 UTC', 'recomputed — matches']);
    const all = view!.steps.map((s) => `${s.title} ${s.description}`).join(' ');
    expect(all).toContain('DEV mock provider');
    expect(all).not.toMatch(/Chainlink oracle|verified on-chain/);
  });

  it('a round without a randomness record is "not drawn yet" (null), never a fabricated card', async () => {
    const { drawFromVerification } = await import('@/lib/data/queries');
    expect(
      drawFromVerification(
        {
          round: { id: 'r', number: 5, status: 'open', totalEntries: 0, pool: '0.00' },
          algorithm: { name: 'A', domain: '', description: '', roundIdUsed: '5', prizeSplitBps: [], entryOrder: '' },
          randomness: null,
          winners: [],
          recomputed: null,
        },
        false,
      ),
    ).toBeNull();
  });
});

// ── web#2 / games#6: home tiles use the lobby's play-state logic ─────────────────────────────────────────────────────
describe('web#2 games#6 — tiles never claim what no live feed backs', () => {
  const NON_PLAYABLE = ['live-pool-roulette', 'mega-ring-show', 'baccarat-lounge', 'speed-twenty-one', 'sic-bo-triad', 'dragon-and-phoenix'];

  it('tileFacts: a title with no play screen is "Coming soon" with no count and no tag, whatever the feeds say', () => {
    const live = { orbitRushBets: 9, orbitRushLive: true, poolOpen: true, poolParticipants: 500 };
    for (const slug of NON_PLAYABLE) {
      const f = tileFacts(slug, live);
      expect(f, slug).toEqual({ comingSoon: true, players: null, tag: undefined, href: `/games/${slug}/details` });
    }
  });

  it('tileFacts: a count / LIVE tag only where a live feed backs it', () => {
    expect(tileFacts('vault-sweeper')).toMatchObject({ comingSoon: false, players: null, tag: undefined, href: '/games/vault-sweeper' });
    expect(tileFacts('skyline', { ...NO_LIVE, orbitRushBets: 5, orbitRushLive: true }).tag).toBeUndefined();
    expect(tileFacts('orbit-rush')).toMatchObject({ players: null, tag: undefined });
    expect(tileFacts('orbit-rush', { ...NO_LIVE, orbitRushBets: 0, orbitRushLive: true })).toMatchObject({ players: 0, tag: 'live' });
    expect(tileFacts('global-pool', { ...NO_LIVE, poolOpen: true, poolParticipants: 3166 })).toMatchObject({ players: 3166, tag: 'live', href: '/pool' });
    expect(tileFacts('global-pool')).toMatchObject({ players: null, tag: undefined });
  });

  it('GameTile never prints a count on a coming-soon tile, even when a caller passes one', () => {
    const out = renderToStaticMarkup(
      <GameTile game="baccarat-lounge" name="Baccarat Lounge" href="/x" edgeLabel="x" players={96} demo comingSoon />,
    );
    expect(out).not.toContain('96');
    expect(out).toContain('Coming soon');
  });

  it('the home lobby: non-playable titles are "Soon" tiles — no counts, no LIVE / HOT / NEW tags', async () => {
    const out = await renderHome(<GamesSection />);
    for (const n of ['412', '512', '1,062', '175', '41']) expect(out, `count ${n}`).not.toContain(`>${n}<`);
    expect(out).not.toMatch(/>\s*(hot|new)\s*</i);
    expect(out).not.toContain('LIVE · ILLUSTRATED');
    // the six non-playable tiles of the two rails are "Soon"
    expect(out.match(/>Soon</g)?.length).toBeGreaterThanOrEqual(NON_PLAYABLE.length);
    expect(out.match(/aria-label="[^"]*Coming soon"/g)?.length).toBeGreaterThanOrEqual(NON_PLAYABLE.length);
  });

  it('category chips count playable titles only', async () => {
    const c = categoryCounts(DEMO_GAMES);
    expect(c.total).toBe(33);
    expect(c).toMatchObject({ originals: 9, table: 2, instant: 7 });
    expect(c.playable).toBe(11);
    expect(c.playable).toBe(playableSlugs(DEMO_GAMES.map((g) => g.slug)).filter((s) => s !== 'global-pool').length);
    const out = await renderHome(<GamesSection />);
    expect(plain(out)).toContain('9 playable');
    expect(plain(out)).toContain('2 playable');
    expect(plain(out)).not.toMatch(/\b(11|9|8) games\b/);
  });

  it('the SEO paragraph no longer says you can play GP Studios slots', async () => {
    const out = await renderHome(<FaqSection />);
    const t = plain(out);
    expect(t).not.toMatch(/you can play[^.]*GP Studios slots/);
    expect(t).not.toContain('GP Studios slots and illustrated');
    expect(t).toContain('slots and live tables, are coming soon');
  });

  it('the catalogue figure is a sample: `players` is never set, `playersSample` keeps it for the "Popular" sort', async () => {
    const { gamesApi } = await import('@/lib/api/games');
    const cat = await gamesApi.catalogue();
    expect(cat.length).toBe(33);
    expect(cat.every((g) => g.players === null)).toBe(true);
    expect(cat.find((g) => g.slug === 'orbit-rush')?.playersSample).toBe(1062);
  });
});

// ── games#0 (web half): a refused move is not "already over" ────────────────────────────────────────────────────────
describe('games#0 — ACTION_NOT_ALLOWED is its own error kind with honest copy', () => {
  const err = (code: string, reason?: string, message = 'Card limit reached — skipping is closed, make a call or cash out') =>
    new ApiRequestError(409, '/games/high-card/rounds/x/action', message, code, 'req-1', undefined, reason ? { reason } : undefined);

  it('classifies CONFLICT + ACTION_NOT_ALLOWED apart from a closed round', () => {
    expect(classifyGameError(err('CONFLICT', 'ACTION_NOT_ALLOWED')).kind).toBe('action_not_allowed');
    expect(classifyGameError(err('CONFLICT', 'ROUND_OVER')).kind).toBe('conflict');
    expect(classifyGameError(err('CONFLICT', 'ROUND_IN_PROGRESS')).kind).toBe('round_in_progress');
    expect(classifyGameError(err('CONFLICT', 'REALITY_CHECK_DUE')).kind).toBe('reality_check');
  });

  it('a refused move says "not allowed right now" — never "already over" / "nothing was charged"', () => {
    const e = classifyGameError(err('CONFLICT', 'ACTION_NOT_ALLOWED'));
    const copy = moveRefusalCopy(e, 'run')!;
    expect(copy.title).toBe('That move is not allowed right now');
    expect(copy.body).toContain('Card limit reached');
    expect(copy.body).toContain('your stake is still held');
    expect(`${copy.title} ${copy.body}`).not.toMatch(/already over|nothing was charged/i);
  });

  it('"already over" is said only when the server says the round is over (ROUND_OVER)', () => {
    const over = moveRefusalCopy(classifyGameError(err('CONFLICT', 'ROUND_OVER', 'This round is already settled')), 'round')!;
    expect(over.title).toBe('That round is already over');
    expect(over.body).toContain('nothing more was charged');
    // any other conflict falls through to the server's own message
    expect(moveRefusalCopy(classifyGameError(err('CONFLICT', undefined, 'Concurrent request with the same idempotency key')), 'run')).toBeNull();
    expect(moveRefusalCopy(classifyGameError(err('CONFLICT', 'ALREADY_BET', 'You already have a bet in this round')), 'run')).toBeNull();
  });

  it('both stateful pages route the refusal through moveRefusalCopy (no stray "already over" literal)', () => {
    for (const f of ['components/games/high-card/hilo-game.tsx', 'components/games/vault-sweeper/sweeper-game.tsx']) {
      const s = fs.readFileSync(path.join(SRC, f), 'utf8');
      expect(s, f).toContain('moveRefusalCopy');
      expect(s, f).not.toMatch(/is already over|nothing was charged\. The table/);
    }
  });

  it('the Skips tile says "Closed · card limit" once the run view says skipAllowed: false', async () => {
    const { statTiles } = await import('@/components/games/high-card/hilo-math');
    const round = { status: 'active', start: '4S', current: '4S', steps: [], multiplier: '1.00', rightCalls: 0, offer: null, cashOutValue: null, maxPayout: '100000.00' } as never;
    expect(statTiles({ round, bet: null, settled: false }).find((t) => t.id === 'skips')?.value).toBe('Free · no payout change');
    expect(statTiles({ round: { ...(round as object), skipAllowed: false } as never, bet: null, settled: false }).find((t) => t.id === 'skips')?.value).toBe('Closed · card limit');
  });

  it('High Card shows the "closed at the card limit" state: skipping closes, calls and cash-out stay', () => {
    const s = fs.readFileSync(path.join(SRC, 'components/games/high-card/hilo-game.tsx'), 'utf8');
    expect(s).toContain('skipAllowed === false');
    expect(s).toContain('Card limit reached — skipping is closed');
    expect(s).toContain('Skipping closed — card limit');
  });
});

// ── games#1 (web half): Orbit Rush results are classified by NET ────────────────────────────────────────────────────
describe('games#1 — Orbit Rush "You won" only for a profit', () => {
  const bet = (over: Partial<CrashMyBet>): CrashMyBet =>
    ({
      id: 'b',
      ref: 'CB-1',
      round: { number: 55102 },
      stake: '10.00',
      autoCashOut: null,
      status: 'cashed_out',
      cashOutMultiplier: '1.00',
      payout: '10.00',
      net: '0.00',
      cashOutKind: 'manual',
      currency: 'DEMO',
      ...over,
    }) as unknown as CrashMyBet;
  const card = (b: CrashMyBet) => renderToStaticMarkup(<ResultCard bet={b} crashPoint="2.31" at={null} />);

  it('a first-frame cash-out (1.00×, net 0.00) is "Bet back", not a win', () => {
    expect(crashResultClass({ net: '0.00' })).toBe('even');
    const out = card(bet({}));
    expect(out).toContain('data-result="even"');
    expect(plain(out)).toContain('Bet back — no profit');
    expect(plain(out)).not.toContain('You won');
    expect(out).not.toContain('border-border-brand');
  });

  it('a profit is "You won", a crash is "No win this round"', () => {
    expect(card(bet({ net: '5.00', payout: '15.00', cashOutMultiplier: '1.50' }))).toContain('data-result="win"');
    expect(plain(card(bet({ net: '5.00', payout: '15.00', cashOutMultiplier: '1.50' })))).toContain('You won');
    const lost = card(bet({ status: 'lost', net: '-10.00', payout: '0.00', cashOutMultiplier: null }));
    expect(lost).toContain('data-result="lose"');
    expect(plain(lost)).toContain('No win this round');
  });
});

// ── web#6: page titles never carry the brand suffix the root template adds ──────────────────────────────────────────
describe('web#6 — no doubled "GLOBAL POOL" in page titles', () => {
  it('no page / layout title (outside the design system) ends with "· GLOBAL POOL" / "— GLOBAL POOL"', () => {
    const offenders: string[] = [];
    let seen = 0;
    for (const f of walk(path.join(SRC, 'app'))) {
      const r = rel(f);
      if (r.includes('design-system') || !/\/(page|layout)\.tsx$/.test(r)) continue;
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\btitle\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
        seen += 1;
        if (/[·—–|-]\s*GLOBAL POOL\s*$/.test(m[2]!)) offenders.push(`${r}: ${m[2]}`);
      }
    }
    expect(seen).toBeGreaterThan(80);
    expect(offenders).toEqual([]);
  });

  it('the root template adds the brand exactly once', () => {
    const layout = fs.readFileSync(path.join(SRC, 'app/layout.tsx'), 'utf8');
    expect(layout).toContain("template: '%s · GLOBAL POOL'");
    const composed = '%s · GLOBAL POOL'.replace('%s', 'Responsible gaming');
    expect(composed.match(/GLOBAL POOL/g)?.length).toBe(1);
  });
});

// ── web#7: promo tiles reserve the art column ───────────────────────────────────────────────────────────────────────
describe('web#7 — promo tiles: the art never sits on the copy, the DEMO badge or the "Terms apply" link', () => {
  it('structure: copy column stops short of the art column, the art stops above the link row, the link row is above the art', async () => {
    const out = await renderHome(<HeroSection />);
    const cards = out.split('data-testid="promo-card"').slice(1);
    expect(cards.length).toBe(3);
    for (const c of cards) {
      expect(c).toContain('data-testid="promo-copy"');
      expect(c).toContain('pr-[calc(var(--promo-art)+8px)]'); // every line of copy stops short of the art column
      expect(c).toContain('bottom-[56px]'); // the art column ends above the 56 px link row
      expect(c).toContain('relative z-10'); // the link row (Terms apply) is above the art in z-order
    }
    expect(out).toContain('[--promo-art:88px]');
    expect(out).toContain('@min-[300px]/promo:[--promo-art:120px]');
  });
});

// ── web#8: 44 px hit areas below 1024 ───────────────────────────────────────────────────────────────────────────────
describe('web#8 — touch targets', () => {
  it('Button s and m, and IconButton s and m, get a 44 px minimum below 1024 (desktop density untouched)', () => {
    for (const size of ['s', 'm'] as const) {
      const b = buttonVariants({ size });
      expect(b, `button ${size}`).toContain('max-lg:min-h-11');
      const i = iconButtonVariants({ size });
      expect(i, `icon ${size}`).toContain('max-lg:min-h-11');
      expect(i, `icon ${size}`).toContain('max-lg:min-w-11');
    }
    expect(buttonVariants({ size: 's' })).toContain('h-8');
    expect(buttonVariants({ size: 'm' })).toContain('h-10');
    expect(buttonVariants({ size: 'l' })).not.toContain('max-lg:min-h-11');
  });

  it('inline text links (variant "link") are not stretched', () => {
    expect(buttonVariants({ variant: 'link', size: 's' })).toContain('max-lg:min-h-0');
  });
});

// ── runner#1 + ds#7: the cookie banner is compact and reserves its space ───────────────────────────────────────────
describe('runner#1 ds#7 — cookie banner', () => {
  const src = fs.readFileSync(path.join(SRC, 'components/legal/cookie-consent.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');

  it('has a one-line compact copy and keeps the full, unchanged body for wider screens', () => {
    expect(BANNER_COPY.short.length).toBeLessThan(BANNER_COPY.body.length / 2);
    expect(BANNER_COPY.body).toMatch(/off until you switch them on/);
  });

  it('keeps three equal buttons (same variant and size, nothing pre-set) in one row below 1024 px (fx25 web#8: was ≤ 640 px)', () => {
    expect(src).toContain("variant=\"secondary\"");
    expect(src).toContain('flex shrink-0 flex-row');
    expect(src).toContain('max-lg:flex-1');
    expect(src.match(/<Button variant="secondary" size="l" className=\{CHOICE_COMPACT\}/g)).toHaveLength(3);
    for (const label of ['Accept all', 'Reject non-essential', 'Preferences']) expect(src).toContain(label);
    expect(src).not.toMatch(/defaultChecked|checked=\{true\}|useState\(true\)/);
  });

  it('is a landmark rendered first in <body> (focus order starts inside it)', () => {
    expect(src).toContain('aria-label="Cookie consent"');
    expect(src).toContain('document.body.prepend');
  });

  it('publishes its height and raises --gp-tabbar-h by it; the banner itself sits on the base var (no feedback loop)', () => {
    expect(src).toContain("'--gp-cookie-h'");
    expect(src).toContain('new ResizeObserver(set)');
    expect(src).toContain('bottom-[calc(var(--gp-tabbar-base)+12px)]');
    expect(src).not.toMatch(/bottom-\[calc\(var\(--gp-tabbar-h\)/);
    expect(css).toMatch(/html\[data-gp-cookie='open'\]\s*\{\s*--gp-tabbar-h: calc\(var\(--gp-tabbar-base\) \+ var\(--gp-cookie-h\)\);/);
    const shell = fs.readFileSync(path.join(SRC, 'components/shell/app-shell.tsx'), 'utf8');
    expect(shell).toContain('tablet:pb-[calc(var(--gp-cookie-h,0px)+32px)]');
  });
});

// ── web#4: the server clock, not the visitor's ──────────────────────────────────────────────────────────────────────
describe('web#4 — countdowns run on the server clock', () => {
  const T = Date.parse('2026-12-02T12:00:00Z'); // server "now"
  const CLOSE = '2026-12-02T20:00:00Z'; // 8 h later

  it('Countdown with a server-aligned reading ignores the device clock', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T + 10 * 60_000 }); // the visitor's clock is 10 minutes fast
    try {
      const aligned = plain(renderToStaticMarkup(<Countdown closesAt={CLOSE} nowMs={T} />));
      expect(aligned).toMatch(/08\s*h\s*:\s*00\s*m\s*:\s*00\s*s/);
      // the device clock alone (the old behaviour) shows 10 minutes too little
      const device = plain(renderToStaticMarkup(<Countdown closesAt={CLOSE} />));
      expect(device).toMatch(/07\s*h\s*:\s*50\s*m/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a device clock 8 hours fast does not end the round early', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T + 8 * 3_600_000 + 60_000 });
    try {
      const html = renderToStaticMarkup(<Countdown closesAt={CLOSE} nowMs={T} doneLabel="Round open — refresh to enter" />);
      expect(plain(html)).not.toContain('Round open — refresh to enter');
      expect(plain(html)).toMatch(/08\s*h/);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('api data source', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'api');
      vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.useRealTimers();
      vi.resetModules();
    });

    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const stubApi = (serverNow: number) => {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => {
          calls.push(url);
          if (url.endsWith('/health')) return Promise.resolve(json({ status: 'ok', time: new Date(serverNow).toISOString() }));
          if (url.endsWith('/pool/rounds/current'))
            return Promise.resolve(
              json({
                id: 'r1',
                number: 1248,
                status: 'open',
                opensAt: new Date(serverNow - 4 * 3_600_000).toISOString(),
                openedAt: new Date(serverNow - 4 * 3_600_000).toISOString(),
                closesAt: CLOSE,
              }),
            );
          return Promise.resolve(json({ items: [] }));
        }),
      );
      return calls;
    };

    it('offsetFromProbe: half the round trip is assumed each way', async () => {
      const { offsetFromProbe } = await import('@/lib/data/server-clock');
      expect(offsetFromProbe('2026-12-02T12:00:00.000Z', T + 600_000 - 100, T + 600_000 + 100)).toBe(-600_000);
      expect(offsetFromProbe('not a date', 0, 0)).toBeNull();
    });

    it('syncServerClock measures the offset of a skewed device and serverNowMs() corrects by it', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: T + 10 * 60_000 });
      stubApi(T);
      const clock = await import('@/lib/data/server-clock');
      expect(await clock.syncServerClock({ force: true })).toBe(-600_000);
      expect(clock.serverNowMs()).toBe(T);
    });

    it('a failed probe never throws and never moves the clock', async () => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('network down'))));
      const clock = await import('@/lib/data/server-clock');
      clock.resetServerClock();
      await expect(clock.syncServerClock({ force: true })).resolves.toBe(0);
    });

    it('the pool snapshot is stamped with the SERVER time, not the visitor\'s new Date()', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: T + 10 * 60_000 }); // device +10 min
      const calls = stubApi(T);
      const { poolSnapshotQuery } = await import('@/lib/data/queries');
      const snap = await new QueryClient().fetchQuery(poolSnapshotQuery(DEFAULT_SCENARIO));
      expect(calls.some((c) => c.endsWith('/health'))).toBe(true);
      expect(Date.parse(snap.serverNow)).toBe(T);
      // "Closes in" = closesAt − serverNow = exactly 8 h, whatever the device clock says
      expect(Date.parse(snap.current!.closesAt) - Date.parse(snap.serverNow)).toBe(8 * 3_600_000);
    });
  });
});

// ── web#10 / web#13: copy and structure ────────────────────────────────────────────────────────────────────────────
describe('web#10 — /status and the anti-phishing email wording', () => {
  it('/status hides the global DEMO bar (every row there is measured) through the shell override', () => {
    const page = fs.readFileSync(path.join(SRC, 'app/(app)/status/page.tsx'), 'utf8');
    expect(page).toContain('<ShellOverride hideDemoBar />');
    const shell = fs.readFileSync(path.join(SRC, 'components/shell/app-shell.tsx'), 'utf8');
    expect(shell).toContain('demoBar={publicEnv.demoMode && !overrides.hideDemoBar}');
  });

  it('no public info page says real emails "always"/"do" show the code as a present fact (no email is sent in this build)', () => {
    const offenders: string[] = [];
    for (const f of walk(path.join(SRC, 'components/info')).concat(walk(path.join(SRC, 'components/home')))) {
      const s = fs.readFileSync(f, 'utf8');
      if (/Real emails (from us )?(always )?show (your|the) anti-phishing code|appears in every email we send|every email from us shows/i.test(s)) offenders.push(rel(f));
    }
    expect(offenders).toEqual([]);
  });
});

// ── web#11: the cookie policy lists every key the code writes ──────────────────────────────────────────────────────
describe('web#11 — cookie policy completeness', () => {
  it('every gp.* / gp_* storage key literal in src/ is documented in the storage inventory', () => {
    const undocumented = new Set<string>();
    let seen = 0;
    for (const f of walk(SRC)) {
      const r = rel(f);
      if (r.includes('design-system') || r === 'components/legal/storage-inventory.ts') continue;
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/['"`](gp[._][A-Za-z0-9._]*)['"`]/g)) {
        seen += 1;
        if (!isDocumented(m[1]!)) undocumented.add(`${r}: ${m[1]}`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect([...undocumented]).toEqual([]);
  });

  it('every key the sign-out registry knows (player-scoped, device-level, owner) is documented too', () => {
    const keys = [
      ...PLAYER_STORAGE.map((e) => e.key ?? e.prefix!),
      ...DEVICE_STORAGE_KEYS,
      PLAYER_STORAGE_OWNER_KEY,
    ];
    expect(keys.filter((k) => !isDocumented(k))).toEqual([]);
  });

  it('the rendered policy names each key, and the sidebar is a Preference while the session keys are Essential', () => {
    const doc = legalDoc('cookies');
    const html = renderToStaticMarkup(
      <>
        {doc.sections.map((s) => (
          <section key={s.id}>{s.body}</section>
        ))}
      </>,
    );
    for (const i of STORAGE_INVENTORY) expect(html, i.key).toContain(i.key);
    const essential = storageOf('essential').map((i) => i.key);
    const prefs = storageOf('preferences').map((i) => i.key);
    expect(prefs).toEqual(['gp.sidebar']);
    for (const k of ['gp.roulette.lastBets', 'gp.stepUp.', 'gp.newDeviceDismissed', 'gp.playerStorageOwner', 'gp.devCountry']) expect(essential).toContain(k);
    // the old, wrong sentence is gone
    expect(plain(html)).not.toContain('nothing in this build uses it yet');
  });

  it('the sidebar preference is written only with the Preferences category switched on', () => {
    const shell = fs.readFileSync(path.join(SRC, 'components/shell/app-shell.tsx'), 'utf8');
    expect(shell).toContain("isAllowed(readConsent(), 'functional')) window.localStorage.setItem(SIDEBAR_PREF_KEY");
  });
});

// ── security#10: headers ───────────────────────────────────────────────────────────────────────────────────────────
describe('security#10 — web security headers', () => {
  const byKey = (k: string) => SECURITY_HEADERS.find((h) => h.key === k)?.value;

  it('sends Permissions-Policy with geolocation, microphone and payment off, and camera / clipboard-write for this origin only', () => {
    const pp = byKey('Permissions-Policy')!;
    expect(pp).toContain('geolocation=()');
    expect(pp).toContain('microphone=()');
    expect(pp).toContain('payment=()');
    expect(pp).toContain('clipboard-write=(self)');
    expect(pp).toContain('camera=(self)'); // the KYC selfie step uses getUserMedia
    expect(pp).not.toContain('camera=*');
  });

  it('sends HSTS with max-age only (no includeSubDomains, no preload)', () => {
    expect(byKey('Strict-Transport-Security')).toMatch(/^max-age=\d{7,}$/);
  });

  it('keeps the three existing headers and the config serves the whole list on every route', async () => {
    expect(byKey('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(byKey('X-Frame-Options')).toBe('SAMEORIGIN');
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([{ source: '/:path*', headers: [...SECURITY_HEADERS] }]);
  });
});

// ── web#13: a heading for a guest on a member-only route ───────────────────────────────────────────────────────────
describe('web#13 — signed-out visitors get a page heading', () => {
  it('guestHeadingFor names the page: "Sign in to view …"', () => {
    expect(guestHeadingFor('/account/referrals')).toBe('Sign in to view your referrals');
    expect(guestHeadingFor('/wallet/withdraw')).toBe('Sign in to view withdrawals');
    expect(guestHeadingFor('/dashboard/')).toBe('Sign in to view your dashboard');
  });

  it('covers exactly the member-only routes that render no heading for a guest — never a route with its own <h1>', () => {
    expect(GUEST_HEADING_ROUTES).toHaveLength(24); // fx25: + /account/kyc/verify
    for (const own of ['/account/vip', '/account/vip/rewards', '/', '/games', '/history', '/wallet/deposit/x', null, undefined]) {
      expect(guestHeadingFor(own), String(own)).toBeNull();
    }
    for (const r of GUEST_HEADING_ROUTES) expect(guestHeadingFor(r), r).toMatch(/^Sign in to view /);
  });

  it('renders one visually hidden <h1>', () => {
    const out = renderToStaticMarkup(<GuestPageHeading pathname="/notifications" />);
    expect(out).toContain('<h1 class="sr-only"');
    expect(plain(out).trim()).toBe('Sign in to view your notifications');
    expect(renderToStaticMarkup(<GuestPageHeading pathname="/pool" />)).toBe('');
  });

  it('the shell renders it only while the visitor is a guest', () => {
    const shell = fs.readFileSync(path.join(SRC, 'components/shell/app-shell.tsx'), 'utf8');
    expect(shell).toContain("{auth === 'guest' && <GuestPageHeading pathname={pathname} />}");
  });
});

// ── games#3: published edge wording ────────────────────────────────────────────────────────────────────────────────
describe('games#3 — the edge is an upper bound / range where truncation or the table decides it', () => {
  it('Vault Sweeper: up to 1.72%, RTP 98.28–99.00% — no flat 1.00% / 99.00%', async () => {
    const { SWEEPER_CONTENT } = await import('@/components/games/vault-sweeper/sweeper-content');
    const text = JSON.stringify([SWEEPER_CONTENT.heroFacts, SWEEPER_CONTENT.facts, SWEEPER_CONTENT.payouts?.foot]);
    expect(text).toContain('up to 1.72%');
    expect(text).toContain('98.28–99.00%');
    expect(text).not.toMatch(/"House edge","1\.00%"|"Return to player","99\.00%"/);
  });

  it('High Card: a run of k calls returns AT MOST 0.99ᵏ; one call 1.00–1.54%', async () => {
    const { HILO_CONTENT } = await import('@/components/games/high-card/hilo-content');
    const text = JSON.stringify([HILO_CONTENT.heroFacts, HILO_CONTENT.facts, HILO_CONTENT.payouts?.foot]);
    expect(text).toContain('a run of k calls returns at most 0.99ᵏ of the stake');
    expect(text).toContain('1.00–1.54%');
    expect(text).not.toContain('a run of k calls returns 0.99ᵏ');
    expect(text).not.toContain('"on every call"');
  });

  it('Pinfall no longer contradicts itself (16-row Medium 99.016% sits inside the stated range)', async () => {
    const { PINFALL_CONTENT } = await import('@/components/games/pinfall/pinfall-content');
    const rules = PINFALL_CONTENT.rules.join(' ');
    expect(rules).toContain('every board: 98.98–99.02%');
    expect(rules).not.toContain('98.98–99.00%');
  });

  it('the tile label follows the page: a flat label is replaced by the range, a corrected one is left alone', () => {
    for (const slug of Object.keys(RANGE_EDGE_LABELS)) expect(publishedEdgeLabel(slug, FLAT_EDGE_LABEL)).toBe(RANGE_EDGE_LABELS[slug]);
    expect(publishedEdgeLabel('vault-sweeper', 'up to 1.72% house edge (API)')).toBe('up to 1.72% house edge (API)');
    expect(publishedEdgeLabel('pool-dice', FLAT_EDGE_LABEL)).toBe(FLAT_EDGE_LABEL);
  });
});

// ── details pages of catalogue-only titles ─────────────────────────────────────────────────────────────────────────
describe('catalogue-only titles load their details page even when GET /games/:slug fails', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'api');
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads baccarat-lounge / global-pool from GET /games (the single-game route answers 500 at HEAD)', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        calls.push(url);
        if (url.endsWith('/games/baccarat-lounge') || url.endsWith('/games/global-pool'))
          return Promise.resolve(new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'x', statusCode: 500 } }), { status: 500 }));
        if (url.endsWith('/games'))
          return Promise.resolve(
            new Response(
              JSON.stringify([
                { id: '1', slug: 'baccarat-lounge', name: 'Baccarat Lounge', category: 'table', mechanic: 'x', houseEdgePercent: '1.06', edgeLabel: '1.06% house edge (banker)', icon: 'x', players: 96, details: [], mode: 'simulation', realMoney: false, isDemo: true, play: { playable: false } },
                { id: '2', slug: 'global-pool', name: 'Global Pool', category: 'jackpot', mechanic: 'x', houseEdgePercent: null, edgeLabel: '0.05 USDT fee', icon: 'x', players: 3412, details: [], mode: 'simulation', realMoney: false, isDemo: true, play: { playable: false } },
              ]),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );
    const { gamesApi } = await import('@/lib/api/games');
    const baccarat = await gamesApi.game('baccarat-lounge');
    expect(baccarat).toMatchObject({ slug: 'baccarat-lounge', players: null, playersSample: 96, play: { playable: false } });
    expect(await gamesApi.game('global-pool')).toMatchObject({ slug: 'global-pool', players: null });
    expect(await gamesApi.game('no-such-game')).toBeNull();
    // the failing single-game route is never called for a title without engine rules
    expect(calls.some((c) => /\/games\/(baccarat-lounge|global-pool)$/.test(c))).toBe(false);
  });
});
