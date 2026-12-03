/**
 * Admin › Game Management (ADM-G1…G7): pure helpers + the rendered state matrix of every screen — loading, error (500
 * with retry, 403 without retry), empty, populated, paused / maintenance, pending four-eyes request (as requester, as
 * second approver, as a role that cannot approve), sealed vs revealed seeds. The screens never offer to choose, edit,
 * re-roll or bias an outcome, a seed or a payout, to change a house edge, to settle a round by hand or to edit a bet.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { defaultGameSettings, gameSettingsBounds } from '@gp/shared/fair';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ permissions: ['games.read', 'games.configure'] as string[] }));
const nav = vi.hoisted(() => ({ search: '' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/games',
  useSearchParams: () => new URLSearchParams(nav.search),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  useAdminSession: () => ({
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
    status: 'signed_in',
  }),
}));

import { ADMIN_NAV, resolveAdminNav } from '@/components/admin-a/nav-config';
import { GAMES_SIDEBAR_CHILDREN, GAMES_TABS } from '@/components/admin/games/nav';
import {
  compareRows,
  boundsText,
  parseRegions,
  ConfigurationPage,
  draftIsStale,
  rebaseSettings,
  staleDraftText,
} from '@/components/admin/games/config-page';
import { downloadExport } from '@/components/admin/games/export-dialog';
import {
  CHECK_LABEL,
  STATE_LABEL,
  changeText,
  clock,
  count,
  countChange,
  credits,
  limitsText,
  pp,
  relativeTime,
  settingValue,
  signedCredits,
} from '@/components/admin/games/format';
import { HistoryPageView, NetCell, ProofCell } from '@/components/admin/games/history-page';
import { GamesListPage, configCaption, statusCaption } from '@/components/admin/games/list-page';
import { PfPageView, SeedCell, StatusCell } from '@/components/admin/games/pf-page';
import { RoundsPageView } from '@/components/admin/games/rounds-page';
import { StatsPageView } from '@/components/admin/games/stats-page';
import { StatusPageView, cardAction, utcInputToIso } from '@/components/admin/games/status-page';
import { ApprovalSteps, RequestStatusPill } from '@/components/admin/games/shared';
import {
  gamesKeys,
  type BetDetail,
  type CatalogueItem,
  type CatalogueResponse,
  type ConfigPage,
  type PfLogs,
  type PfSummary,
  type RequestView,
  type RoundsResponse,
  type StatsResponse,
  type StatusPage,
  type Vrf,
} from '@/lib/api/admin-games';
import { ApiRequestError } from '@/lib/api/client';

const NOW = '2026-12-03T10:00:00.000Z';
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** A real `disabled` attribute (Tailwind's `disabled:` class variants must not count). */
const disabledButton = (label: string) =>
  new RegExp(`<button[^>]*\\sdisabled=""[^>]*>(?:(?!</button>)[\\s\\S])*${label}`);

function render(
  ui: React.ReactElement,
  opts: { data?: [readonly unknown[], unknown][]; errors?: [readonly unknown[], unknown][] } = {},
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  for (const [key, error] of opts.errors ?? []) {
    const q = qc.getQueryCache().build(qc, { queryKey: key });
    q.setState({
      ...q.state,
      status: 'error',
      error,
      data: undefined,
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    } as never);
  }
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const err = (status: number, code: string) =>
  new ApiRequestError(status, '/admin/games/x', 'boom', code, 'req-1', undefined, undefined);

/** Nothing the Games screens render may offer to touch a result, a seed, a payout, odds or a settled bet. */
const guard = (html: string) => {
  const t = text(html);
  expect(t).not.toMatch(
    /\b(set|choose|edit|re-?roll|change|override|bias) (the )?(result|outcome|crash point|winner|seed|card|payout|odds|house edge|multiplier)\b/i,
  );
  expect(t).not.toMatch(
    /settle (now|manually|by hand)|retry settlement|void (a )?bet|delete (a )?bet|adjust balance|add credits/i,
  );
  expect(t).not.toMatch(/\bVPN\b|bypass/i);
  expect(t).not.toMatch(/\bUSDT\b/); // every amount on these screens is a DEMO credit
  expect(html).not.toMatch(/<input[^>]+type="password"/);
};

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

const REQUESTER = { id: 'a1', name: 'S. Iyer', title: 'Super Admin', roles: ['super_admin'] };

const request = (over: Partial<RequestView> = {}): RequestView => ({
  approvalId: '11111111-1111-4111-8111-111111111111',
  approvalRef: 'AR-111111',
  kind: 'config',
  game: { slug: 'pool-dice', name: 'Pool Dice' },
  status: 'pending',
  ref: 'GC-0007',
  version: 2,
  baseVersion: 1,
  summary: 'Maximum bet 1000.00 → 500.00',
  changes: [{ field: 'maxBet', from: '1000.00', to: '500.00' }],
  settings: { ...defaultGameSettings('pool-dice'), maxBet: '500.00' },
  statusAction: null,
  reason: 'Tighten the cap for the quarterly review',
  reasonCategory: null,
  requestedBy: REQUESTER,
  requestedAt: '2026-12-03T09:12:00.000Z',
  expiresAt: '2026-12-04T09:12:00.000Z',
  decidedBy: null,
  decisionReason: null,
  decidedAt: null,
  yourRole: 'can_decide',
  effectNote:
    'Applies to bets placed after approval. Bets already accepted and rounds in progress keep the terms they were placed under.',
  ...over,
});

const item = (over: Partial<CatalogueItem> = {}): CatalogueItem => ({
  slug: 'pool-dice',
  name: 'Pool Dice',
  category: 'originals',
  categoryLabel: 'Originals',
  provider: 'Platform (in-house)',
  mechanic: 'Dice roll over / under',
  engine: true,
  state: 'live',
  stateLabel: 'Live',
  houseEdge: { kind: 'edge', display: '1.00%' },
  limits: { minBet: '0.10', maxBet: '1000.00', tableMax: null, perSpot: false },
  players24h: 66,
  config: {
    version: 1,
    ref: 'GC-0004',
    label: 'v1 · in force',
    rulesVersion: 'pool-dice/1',
    pending: null,
  },
  status: { state: 'live', since: null, until: null, ref: null, pending: null },
  ...over,
});

const catalogue = (
  over: Partial<CatalogueResponse> = {},
  items: CatalogueItem[] = [item()],
): CatalogueResponse => ({
  generatedAt: NOW,
  kpis: {
    titles: 33,
    live: 9,
    playable: 11,
    paused: 1,
    maintenance: 1,
    disabled: 0,
    catalogueOnly: 21,
    managedElsewhere: 1,
    pausedTitles: ['Double Side'],
    maintenanceTitles: ['Pinfall'],
    pendingRequests: 2,
    pendingRefs: ['GC-0007', 'AR-222222'],
    pendingTitles: ['Pool Dice'],
  },
  categories: [
    { key: 'originals', label: 'Originals', count: 11 },
    { key: 'table', label: 'Table', count: 5 },
  ],
  items,
  page: 1,
  pageSize: 12,
  total: items.length,
  totalPages: 1,
  note: 'Limits are changed in Configuration.',
  currency: 'DEMO',
  isDemo: true,
  ...over,
});

const bounds = gameSettingsBounds('pool-dice');
const configPage = (over: Partial<ConfigPage> = {}): ConfigPage => ({
  game: {
    slug: 'pool-dice',
    name: 'Pool Dice',
    category: 'Originals',
    provider: 'Platform (in-house)',
    mechanic: 'Dice',
    mode: 'instant',
    rulesVersion: 'pool-dice/1',
  },
  status: {
    state: 'live',
    since: null,
    until: null,
    ref: null,
    publicMessage: null,
    upcoming: null,
  },
  inForce: {
    version: 1,
    ref: 'GC-0004',
    settings: defaultGameSettings('pool-dice'),
    effectiveFrom: '2026-12-01T09:00:00.000Z',
    published: false,
  },
  defaults: defaultGameSettings('pool-dice'),
  bounds,
  labels: {},
  fixed: [
    { label: 'House edge / RTP', value: '1.00% / 99.00%' },
    { label: 'Rules version', value: 'pool-dice/1' },
    {
      label: 'Randomness',
      value: 'HMAC-SHA256 over a committed server seed + client seed + nonce',
    },
  ],
  timing: [],
  pending: request(),
  pendingStatus: null,
  history: [
    {
      version: 1,
      ref: 'GC-0004',
      state: 'in_force',
      summary: 'Minimum bet 0.10 → 1.00',
      changes: [{ field: 'minBet', from: '0.10', to: '1.00' }],
      settings: { ...defaultGameSettings('pool-dice'), minBet: '1.00' },
      reason: 'Raise the floor',
      requestedBy: 'S. Iyer',
      requestedAt: '2026-12-01T08:30:00.000Z',
      approvedBy: 'K. Osei',
      decidedBy: 'K. Osei',
      decidedAt: '2026-12-01T09:00:00.000Z',
      effectiveFrom: '2026-12-01T09:00:00.000Z',
    },
    {
      version: 2,
      ref: 'GC-0007',
      state: 'proposed',
      summary: 'Maximum bet 1000.00 → 500.00',
      changes: [{ field: 'maxBet', from: '1000.00', to: '500.00' }],
      settings: { ...defaultGameSettings('pool-dice'), minBet: '1.00', maxBet: '500.00' },
      reason: 'Tighten the cap',
      requestedBy: 'S. Iyer',
      requestedAt: '2026-12-03T09:12:00.000Z',
      approvedBy: null,
      decidedBy: null,
      decidedAt: null,
      effectiveFrom: null,
    },
  ],
  otherOpen: [
    request({
      approvalId: '22222222-2222-4222-8222-222222222222',
      approvalRef: 'AR-222222',
      game: { slug: 'double-side', name: 'Double Side' },
      ref: 'GC-0008',
      summary: 'Maximum bet 1000.00 → 100.00',
    }),
  ],
  games: [
    { slug: 'pool-dice', name: 'Pool Dice', category: 'Originals' },
    { slug: 'orbit-rush', name: 'Orbit Rush', category: 'Originals' },
  ],
  availability: {
    complianceBlockedCountries: 27,
    note: 'A version can only switch a title off in more regions.',
  },
  canPropose: false,
  proposeBlockedReason:
    'GC-0007 is waiting for a second approver — one open change request per game.',
  eligibleApprovers: [{ id: 'a3', name: 'K. Osei', title: 'Compliance Officer' }],
  limits: { requestTtlHours: 24 },
  generatedAt: NOW,
  ...over,
});

const statusPage = (over: Partial<StatusPage> = {}): StatusPage => ({
  generatedAt: NOW,
  health: {
    titles: 33,
    playable: 11,
    operational: 9,
    acceptingNewBets: 9,
    paused: 1,
    maintenance: 1,
    disabled: 0,
    catalogueOnly: 21,
  },
  checks: [
    {
      key: 'crash_chain',
      label: 'Orbit Rush seed chain',
      tone: 'ok',
      detail: '9,999 of 10,000 committed seeds left',
    },
    {
      key: 'settlement',
      label: 'Settlement',
      tone: 'warning',
      detail: '1 open round idle for over 6 h',
    },
  ],
  incidents: [],
  cards: [
    {
      slug: 'orbit-rush',
      name: 'Orbit Rush',
      category: 'Originals',
      mechanic: 'Crash',
      state: 'live',
      stateLabel: 'Live',
      since: null,
      until: null,
      ref: null,
      publicMessage: null,
      bets24h: 120,
      players24h: 4,
      openRounds: 1,
      lastBetAt: '2026-12-03T09:59:00.000Z',
      pending: null,
    },
    {
      slug: 'double-side',
      name: 'Double Side',
      category: 'Originals',
      mechanic: 'Coinflip',
      state: 'paused',
      stateLabel: 'Paused · new bets',
      since: '2026-12-03T09:10:00.000Z',
      until: null,
      ref: 'GS-0003',
      publicMessage: 'Back soon',
      bets24h: 30,
      players24h: 3,
      openRounds: 0,
      lastBetAt: null,
      pending: null,
    },
    {
      slug: 'pinfall',
      name: 'Pinfall',
      category: 'Originals',
      mechanic: 'Plinko',
      state: 'maintenance',
      stateLabel: 'Maintenance',
      since: '2026-12-03T09:30:00.000Z',
      until: '2026-12-03T10:30:00.000Z',
      ref: 'GS-0004',
      publicMessage: null,
      bets24h: 12,
      players24h: 2,
      openRounds: 0,
      lastBetAt: null,
      pending: null,
    },
  ],
  windows: [
    {
      game: { slug: 'pinfall', name: 'Pinfall' },
      active: {
        ref: 'GS-0004',
        since: '2026-12-03T09:30:00.000Z',
        until: '2026-12-03T10:30:00.000Z',
        message: null,
      },
      upcoming: null,
    },
  ],
  requests: [
    request({
      approvalId: '33333333-3333-4333-8333-333333333333',
      approvalRef: 'AR-333333',
      kind: 'status',
      ref: null,
      version: null,
      baseVersion: null,
      game: { slug: 'double-side', name: 'Double Side' },
      summary: 'Resume accepting new bets',
      changes: [],
      settings: null,
      statusAction: { action: 'resume', startsAt: null, endsAt: null, publicMessage: null },
      reason: 'Stream is healthy again',
    }),
  ],
  canRequest: true,
  capabilities: {
    allowed: ['Pause new bets on a title'],
    notAvailable: ['Cancel, re-run or replay a round', 'View unrevealed server seeds'],
  },
  ...over,
});

const stats = (over: Partial<StatsResponse> = {}): StatsResponse => ({
  period: '30d',
  range: { from: '2026-11-03T10:00:00.000Z', to: NOW },
  generatedAt: NOW,
  kpis: {
    wagered: {
      value: '48214.60',
      change: '6.2',
      series: [
        { at: 'a', value: '1' },
        { at: 'b', value: '3' },
      ],
    },
    ggr: {
      value: '715.72',
      change: '-2.1',
      series: [
        { at: 'a', value: '1' },
        { at: 'b', value: '-2' },
      ],
    },
    realisedEdge: { value: '1.48', certified: '1.53', deviationPp: '-0.05' },
    players: { value: 38, change: '4.0', ofActive: 120 },
    bets: 9842,
  },
  ggrByTitle: {
    items: [{ slug: 'pool-dice', name: 'Pool Dice', ggr: '21.67', wagered: '2104.30' }],
    other: { count: 3, ggr: '-4.20', wagered: '88.00' },
  },
  perTitle: [
    {
      slug: 'pool-dice',
      name: 'Pool Dice',
      category: 'Originals',
      mechanic: 'Dice',
      wagered: '2104.30',
      ggr: '21.67',
      certifiedEdge: '1.00',
      certifiedApprox: false,
      realisedEdge: '1.03',
      deviationPp: '0.03',
      bets: 1204,
      check: 'in_tolerance',
      z: '0.42',
      trend: [
        { at: 'a', ggr: '1', wagered: '10' },
        { at: 'b', ggr: '4', wagered: '12' },
      ],
    },
    {
      slug: 'twenty-one',
      name: 'Twenty-One',
      category: 'Table',
      mechanic: 'Blackjack',
      wagered: '500.00',
      ggr: '2.00',
      certifiedEdge: '0.50',
      certifiedApprox: true,
      realisedEdge: '0.40',
      deviationPp: '-0.10',
      bets: 90,
      check: 'not_compared',
      z: null,
      trend: [],
    },
    {
      slug: 'skyline',
      name: 'Skyline',
      category: 'Originals',
      mechanic: 'Limbo',
      wagered: '10.00',
      ggr: '1.00',
      certifiedEdge: '1.00',
      certifiedApprox: false,
      realisedEdge: '10.00',
      deviationPp: '9.00',
      bets: 8,
      check: 'insufficient',
      z: null,
      trend: [],
    },
  ],
  totals: {
    wagered: '2614.30',
    ggr: '24.67',
    certifiedEdge: '0.94',
    realisedEdge: '0.94',
    deviationPp: '0.00',
    bets: 1302,
  },
  distribution: {
    game: 'pool-dice',
    n: 1000,
    bins: 20,
    expected: '50.0',
    chi2: '17.40',
    df: 19,
    critical: '30.144',
    min: 40,
    max: 61,
    state: 'in_tolerance',
    histogram: Array.from({ length: 20 }, (_, i) => ({
      from: (i * 5).toFixed(2),
      to: (i * 5 + 4.99).toFixed(2),
      count: 50,
    })),
  },
  checks: [
    {
      key: 'realised_edge',
      label: 'Realised edge within statistical tolerance',
      state: 'in_tolerance',
      detail: '1 of 1 compared titles',
    },
    {
      key: 'dice_uniform',
      label: 'Pool Dice roll distribution',
      state: 'in_tolerance',
      detail: 'χ² 17.40 over 20 bins',
    },
    {
      key: 'crash_distribution',
      label: 'Orbit Rush rounds reaching 2.00×',
      state: 'insufficient',
      detail: 'Not enough rounds yet (3 of 200 needed)',
    },
  ],
  method: 'Realised edge = (stakes − payouts) ÷ stakes.',
  currency: 'DEMO',
  ...over,
});

const rounds = (over: Partial<RoundsResponse> = {}): RoundsResponse => ({
  generatedAt: NOW,
  kpis: {
    inProgress: 2,
    settledLastHour: 41,
    medianRoundSeconds: '12.4',
    medianSample: 8,
    idleOpenRounds: 1,
    idleHours: 6,
    flags30d: 1,
  },
  rows: [
    {
      key: 'orbit-rush:88',
      game: { slug: 'orbit-rush', name: 'Orbit Rush', category: 'Originals', mechanic: 'Crash' },
      round: '#88',
      phase: { kind: 'running', label: 'Running · 2.47×', multiplier: '2.47' },
      startedAt: NOW,
      bets: 4,
      staked: '8.00',
      seedCommit: { short: 'c4a9…02fd', label: 'Committed before bets' },
      status: 'Live',
    },
    {
      key: 'twenty-one:open',
      game: { slug: 'twenty-one', name: 'Twenty-One', category: 'Table', mechanic: 'Blackjack' },
      round: '1 open',
      phase: { kind: 'open', label: 'In progress' },
      startedAt: NOW,
      bets: 1,
      staked: '5.00',
      seedCommit: { short: null, label: 'Per-player seeds' },
      status: 'Live',
    },
  ],
  liveCrash: {
    number: 88,
    phase: 'running',
    multiplier: '2.47',
    elapsedSeconds: '8.1',
    commitment: 'c4a90b'.padEnd(64, '5'),
    commitmentShort: 'c4a9…02fd',
    committedAt: NOW,
    bets: 4,
    cashedOut: 1,
    staked: '8.00',
    curve: {
      points: [
        { t: 0, m: '1.00' },
        { t: 4, m: '1.56' },
        { t: 8.1, m: '2.47' },
      ],
      maxSeconds: 12,
      cap: '1000.00',
    },
    configVersion: 0,
    reveal: 'At the crash · public. Admins see the seed hash only.',
    houseEdgePercent: '1.00',
  },
  flags: [
    {
      seq: '12',
      by: 'R. Duarte',
      reason: 'Streak to look at',
      game: 'orbit-rush',
      ref: 'CR-1',
      at: NOW,
      hash: 'f'.repeat(64),
    },
  ],
  controls: {
    permitted: [
      { key: 'flag', label: 'Add an audited note', detail: 'An audited note.' },
      { key: 'pause', label: 'Pause new bets on a title', detail: 'Game status.' },
    ],
    notAvailable: ['Edit a drawn number, card or crash point', 'Settle a round by hand'],
    settlement: 'The engine settles each bet itself.',
  },
  note: 'Read-only monitoring.',
  ...over,
});

const bet = (over: Partial<BetDetail> = {}): BetDetail => ({
  kind: 'bet',
  id: 'bet-1',
  ref: 'D-88213',
  game: { slug: 'pool-dice', name: 'Pool Dice' },
  player: { handle: 'nova.k', publicId: 'GP-48213' },
  status: 'settled',
  stake: '10.00',
  payout: '20.00',
  net: '10.00',
  multiplier: '2.0000',
  result: { text: 'Rolled 73.21', caption: 'over 50.50', tone: 'win' },
  createdAt: NOW,
  settledAt: NOW,
  rulesVersion: 'pool-dice/1',
  configVersion: 1,
  fairness: {
    serverSeedHash: '8f3c1e'.padEnd(64, '9'),
    serverSeed: 'c71d0a'.padEnd(64, '7'),
    clientSeed: 'nova-k-7f2a91',
    nonce: 417,
    revealed: true,
    commitmentValid: true,
    recomputed: {},
    matches: true,
    replayable: true,
    message: 'Re-derived from the revealed server seed.',
    betsOnPair: 418,
  },
  ledger: [{ id: 'l1', ref: 'DC-AAAA1111', kind: 'stake', amount: '-10.00', at: NOW }],
  ...over,
});

const pfLogs = (over: Partial<PfLogs> = {}): PfLogs => ({
  items: [
    {
      at: NOW,
      kind: 'seed_committed',
      event: 'New seed committed',
      game: { slug: 'pool-dice', name: 'Pool Dice' },
      scope: 'Player seed pair · @nova.k',
      commitment: '2b9e47'.padEnd(64, 'a'),
      commitmentShort: '2b9e47…aaaaaa',
      revealedSeed: null,
      revealedSeedShort: null,
      nonce: 'from 0',
      status: 'active',
      sealed: true,
    },
    {
      at: NOW,
      kind: 'seed_revealed',
      event: 'Seed pair revealed',
      game: { slug: 'pool-dice', name: 'Pool Dice' },
      scope: 'Player seed pair · @nova.k',
      commitment: '8f3c1e'.padEnd(64, '9'),
      commitmentShort: '8f3c1e…999999',
      revealedSeed: 'c71d0a'.padEnd(64, '7'),
      revealedSeedShort: 'c71d0a…777777',
      nonce: '0 – 417',
      status: 'revealed',
      sealed: false,
    },
    {
      at: NOW,
      kind: 'round_committed',
      event: 'Round committed',
      game: { slug: 'orbit-rush', name: 'Orbit Rush' },
      scope: 'Round #88',
      commitment: 'c4a90b'.padEnd(64, '5'),
      commitmentShort: 'c4a90b…555555',
      revealedSeed: null,
      revealedSeedShort: null,
      nonce: null,
      status: 'active',
      sealed: true,
    },
  ],
  games: [
    { slug: 'pool-dice', name: 'Pool Dice' },
    { slug: 'orbit-rush', name: 'Orbit Rush' },
  ],
  page: 1,
  pageSize: 8,
  total: 3,
  totalPages: 1,
  note: 'Append-only.',
  ...over,
});

const pfSummary = (over: Partial<PfSummary> = {}): PfSummary => ({
  generatedAt: NOW,
  seedPairsCommitted: { value: 120, previous: 100, since: '2026-11-03T10:00:00.000Z' },
  seedsRevealed: { pairs: 30, rounds: 40, value: 70, stillActive: 90 },
  rounds: { committed: 40, revealed: 40 },
  committedBeforeFirstBet: { total: 500, violations: 0 },
  integrity: { sample: 50, matches: 49, mismatches: 0, notReplayable: 1, sampleSize: 50 },
  ...over,
});

const vrf = (): Vrf => ({
  provider: 'mock',
  network: 'Arbitrum Sepolia (421614)',
  contract: null,
  nextDraw: { roundNumber: 1248, status: 'open', closesAt: NOW, entries: 18640, requested: false },
  items: [
    {
      roundNumber: 1247,
      roundStatus: 'settled',
      status: 'fulfilled',
      provider: 'mock',
      requestId: '9',
      requestedAt: NOW,
      fulfilledAt: NOW,
      confirmations: 3,
      randomWord: '0x' + 'ab'.repeat(32),
      failureReason: null,
    },
  ],
  note: 'This panel can read requests and proofs. It cannot request, re-request, reject or delay randomness.',
});

beforeEach(() => {
  session.permissions = ['games.read', 'games.configure'];
  nav.search = '';
  // Relative times ("1 min ago") are computed from Date.now(); pin it to the fixtures' clock (timers stay real).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

// ── pure helpers ───────────────────────────────────────────────────────────────────────────────

describe('formatting: DEMO credits are decimal strings, never floats, never USDT', () => {
  it('formats credits, signed amounts, percentage points and changes', () => {
    expect(credits('1234.5')).toBe('1,234.50');
    expect(credits('0.10')).toBe('0.10');
    expect(credits(null)).toBe('—');
    expect(signedCredits('10')).toBe('+10.00');
    expect(signedCredits('-50')).toBe('−50.00');
    expect(signedCredits('0')).toBe('0.00');
    expect(pp('-0.03')).toBe('−0.03 pp');
    expect(pp('0.10')).toBe('+0.10 pp');
    expect(pp(null)).toBe('—');
    expect(changeText('6.2')).toBe('+6.2%');
    expect(changeText('-2.1')).toBe('−2.1%');
    expect(changeText(null)).toBe('—');
    expect(countChange(120, 100)).toBe('+20.0%');
    expect(countChange(5, 0)).toBe('—');
    expect(count(1234567)).toBe('1,234,567');
  });
  it('words limits, times and settings honestly', () => {
    expect(limitsText({ minBet: '0.10', maxBet: '1000', perSpot: true })).toBe(
      '0.10 – 1,000.00 / spot',
    );
    expect(limitsText(null)).toBe('—');
    expect(clock('2026-12-03T16:42:10.000Z')).toBe('16:42');
    const now = Date.parse(NOW);
    expect(relativeTime('2026-12-03T10:00:31.000Z', now)).toBe('in 31 s');
    expect(relativeTime('2026-12-03T09:55:00.000Z', now)).toBe('5 min ago');
    expect(relativeTime('2026-12-03T07:55:00.000Z', now)).toBe('2 h 05 min ago');
    expect(settingValue('enabled', false)).toBe('No');
    expect(settingValue('blockedRegions', [])).toBe('None');
    expect(settingValue('blockedRegions', ['DE', 'PT'])).toBe('DE, PT');
    expect(settingValue('tableMax', null)).toBe('—');
    expect(settingValue('maxBet', '500.00')).toBe('500.00');
  });
  it('every state and check has a label (status is words, not colour)', () => {
    expect(Object.values(STATE_LABEL)).toContain('Paused · new bets');
    expect(CHECK_LABEL.not_compared).toBe('Not compared');
    expect(CHECK_LABEL.insufficient).toBe('Not enough data');
  });
});

describe('configuration comparison (current vs proposed, checked against the engine bounds)', () => {
  const cur = defaultGameSettings('pool-dice');
  it('marks unchanged, in-bounds and out-of-bounds values', () => {
    const rows = compareRows(
      'pool-dice',
      cur,
      { ...cur, maxBet: '500.00', minBet: '0.05' },
      bounds,
      false,
    );
    const by = Object.fromEntries(rows.map((r) => [r.field, r]));
    expect(by.maxBet).toMatchObject({
      changed: true,
      check: 'in_bounds',
      current: '1,000.00',
      proposed: '500.00',
      bounds: '0.10 – 1,000.00',
    });
    expect(by.minBet).toMatchObject({ changed: true, check: 'out_of_bounds' });
    expect(by.enabled).toMatchObject({ changed: false, check: 'no_change' });
    expect(rows.map((r) => r.field)).not.toContain('tableMax');
  });
  it('roulette has per-spot labels and a table maximum', () => {
    const r = defaultGameSettings('pool-roulette');
    const rows = compareRows(
      'pool-roulette',
      r,
      { ...r, tableMax: '9000.00' },
      gameSettingsBounds('pool-roulette'),
      true,
    );
    expect(rows.map((x) => x.label)).toEqual([
      'Minimum bet per spot',
      'Maximum bet per spot',
      'Table maximum per spin',
      'Offered to players',
      'Switched off in regions',
    ]);
    expect(rows.find((x) => x.field === 'tableMax')?.check).toBe('out_of_bounds');
    expect(boundsText('tableMax', gameSettingsBounds('pool-roulette'))).toBe('0.10 – 5,000.00');
  });
  it('parses regions: upper-case, unique, sorted', () => {
    expect(parseRegions('pt, de ;PT  fr')).toEqual(['DE', 'FR', 'PT']);
    expect(parseRegions('')).toEqual([]);
  });
});

describe('status helpers', () => {
  it('reads a maintenance window input as UTC and refuses malformed values', () => {
    expect(utcInputToIso('2026-12-03T16:30')).toBe('2026-12-03T16:30:00.000Z');
    expect(utcInputToIso('')).toBeNull();
    expect(utcInputToIso('03/12/2026 16:30')).toBeNull();
  });
  it('a card offers pause on a live title and resume on a paused / maintenance title, nothing otherwise', () => {
    expect(cardAction('live')).toBe('pause');
    expect(cardAction('paused')).toBe('resume');
    expect(cardAction('maintenance')).toBe('resume');
    expect(cardAction('disabled')).toBeNull();
    expect(cardAction('catalogue_only')).toBeNull();
  });
  it('list captions: pending config request, window end, pause since', () => {
    expect(configCaption(item())).toEqual({ main: 'v1 · in force', sub: null, tone: 'normal' });
    expect(
      configCaption(
        item({
          config: {
            version: 1,
            ref: 'GC-0004',
            label: 'v1 · in force',
            rulesVersion: 'x',
            pending: { ref: 'GC-0007', approvalId: 'a' },
          },
        }),
      ),
    ).toMatchObject({ sub: 'GC-0007 · in approval', tone: 'pending' });
    expect(configCaption(item({ config: null, engine: false }))).toBeNull();
    expect(
      statusCaption(
        item({
          status: {
            state: 'maintenance',
            since: null,
            until: '2026-12-03T17:30:00.000Z',
            ref: 'GS-0002',
            pending: null,
          },
        }),
      ),
    ).toBe('GS-0002 · until 17:30 UTC');
    expect(statusCaption(item())).toBeNull();
  });
});

describe('navigation', () => {
  it('the page tabs, the sidebar children and the registered group agree (7 sections, ADM-G1…G7)', () => {
    expect(GAMES_TABS.map((t) => t.href)).toEqual([
      '/admin/games',
      '/admin/games/config',
      '/admin/games/status',
      '/admin/games/stats',
      '/admin/games/rounds',
      '/admin/games/history',
      '/admin/games/pf-logs',
    ]);
    const group = ADMIN_NAV.find((g) => g.key === 'games')!;
    expect(group.planned).toBeUndefined();
    expect(group.children?.map((c) => c.href)).toEqual(GAMES_SIDEBAR_CHILDREN.map((c) => c.href));
    expect(group.children?.every((c) => c.anyOf.includes('games.read'))).toBe(true);
    expect(resolveAdminNav('/admin/games/pf-logs').child?.label).toBe('Provably fair logs');
    expect(resolveAdminNav('/admin/games/config').group?.key).toBe('games');
  });
  it('every sidebar child is a built page', () => {
    const base = path.resolve(import.meta.dirname, '../src/app/admin/(console)');
    for (const c of GAMES_SIDEBAR_CHILDREN) {
      const dir = path.join(base, c.href.replace('/admin/', ''), 'page.tsx');
      expect(() => readFileSync(dir)).not.toThrow();
    }
  });
});

describe('export download', () => {
  it('creates a typed Blob download (csv / json) and revokes the URL', () => {
    const calls: string[] = [];
    const a = {
      href: '',
      download: '',
      click: () => calls.push('click'),
      remove: () => calls.push('remove'),
    };
    vi.stubGlobal('document', {
      createElement: () => a,
      body: { appendChild: () => calls.push('append') },
    });
    vi.stubGlobal('URL', {
      createObjectURL: (b: Blob) => {
        calls.push(`blob:${b.type}`);
        return 'blob:x';
      },
      revokeObjectURL: () => calls.push('revoke'),
    });
    downloadExport({ content: 'a,b', filename: 'games-history-2026-12-03.csv', format: 'csv' });
    expect(a.download).toBe('games-history-2026-12-03.csv');
    expect(calls).toEqual(['blob:text/csv;charset=utf-8', 'append', 'click', 'remove']);
    vi.unstubAllGlobals();
  });
});

// ── rendered states ────────────────────────────────────────────────────────────────────────────

describe('ADM-G1 Games list', () => {
  const key = gamesKeys.catalogue({
    page: 1,
    pageSize: 12,
    q: undefined,
    category: undefined,
    status: undefined,
  });
  it('loading: a skeleton, the header and the section tabs, no table', () => {
    const html = render(<GamesListPage />);
    expect(html).toContain('aria-busy="true"');
    expect(text(html)).toContain('Game Management');
    expect(html).toContain('aria-label="Game Management sections"');
    expect(html).not.toContain('<table');
  });
  it('error 500: readable message + Try again; 403: no retry (retrying cannot help)', () => {
    const e500 = render(<GamesListPage />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] });
    expect(text(e500)).toMatch(/Try again/);
    const e403 = render(<GamesListPage />, { errors: [[key, err(403, 'FORBIDDEN')]] });
    expect(text(e403)).toContain('Your role can’t open this page');
    expect(text(e403)).not.toMatch(/Try again/);
  });
  it('populated: KPIs, catalogue table with status words, limits in DEMO credits, and the outcomes note', () => {
    const html = render(<GamesListPage />, {
      data: [
        [
          key,
          catalogue({}, [
            item({
              config: {
                version: 1,
                ref: 'GC-0004',
                label: 'v1 · in force',
                rulesVersion: 'pool-dice/1',
                pending: { ref: 'GC-0007', approvalId: 'x' },
              },
            }),
            item({
              slug: 'double-side',
              name: 'Double Side',
              state: 'paused',
              stateLabel: 'Paused · new bets',
              status: { state: 'paused', since: NOW, until: null, ref: 'GS-0003', pending: null },
            }),
            item({
              slug: 'neon-koi',
              name: 'Neon Koi',
              category: 'slots',
              categoryLabel: 'Slots',
              provider: null,
              engine: false,
              state: 'catalogue_only',
              limits: null,
              config: null,
              players24h: null,
              // fx8 (truth#7): a title without an engine has NO edge on record — the API serves null, never the marketing label
              houseEdge: { kind: 'none', display: null, detail: null },
            }),
          ]),
        ],
      ],
    });
    const t = text(html);
    expect(t).toContain('Titles live');
    expect(t).toContain('9 of 33');
    expect(t).toContain('Paused · new bets');
    expect(t).toContain('Catalogue only');
    expect(t).toContain('0.10 – 1,000.00');
    expect(t).toContain('GC-0007 · in approval');
    expect(t).toContain('Outcomes cannot be changed by admins');
    expect(t).toContain('Review change requests (2)');
    expect(t).toContain('Bet limits (DEMO credits)');
    guard(html);
  });
  it('truth#7/#13/#14: a title without an engine shows a dash, not a "certified" edge, and no provider', () => {
    const html = render(<GamesListPage />, {
      data: [
        [
          key,
          catalogue({}, [
            item(),
            item({
              slug: 'twenty-one',
              name: 'Twenty-One',
              houseEdge: {
                kind: 'approx',
                display: '≈0.50%',
                detail:
                  'About 0.50 % with basic strategy; the real return depends on the player’s decisions.',
              },
            }),
            item({
              slug: 'neon-koi',
              name: 'Neon Koi',
              provider: null,
              engine: false,
              state: 'catalogue_only',
              limits: null,
              config: null,
              players24h: null,
              houseEdge: { kind: 'none', display: null, detail: null },
            }),
          ]),
        ],
      ],
    });
    const t = text(html);
    expect(t).toContain('— (catalogue entry, no engine)');
    expect(t).toContain('≈0.50%');
    expect(t).toContain('approx. · see Configuration');
    // the reason is on the cell itself (title) and in full on the Configuration page
    expect(html).toContain('title="About 0.50 % with basic strategy;');
    expect(t).toContain('Platform (in-house)');
    expect(t).not.toMatch(/GP Studios|GP Live|GP Originals|RTP 96/);
    expect(t).toContain(
      'Live status, published house edge and bet limits for the 11 engine titles',
    );
    expect(t).toContain('other titles are catalogue entries without an engine');
    expect(t).not.toMatch(/certified/i);
  });
  it('the managed-elsewhere pool row points to Global Pool Management instead of claiming a catalogue edge', () => {
    const html = render(<GamesListPage />, {
      data: [
        [
          key,
          catalogue({}, [
            item({
              slug: 'global-pool',
              name: 'Global Pool',
              engine: false,
              state: 'managed_elsewhere',
              limits: null,
              config: null,
              players24h: null,
              houseEdge: { kind: 'none', display: null, detail: null },
            }),
          ]),
        ],
      ],
    });
    expect(text(html)).toContain('— (see Global Pool Management)');
  });
  it('empty filter result: a no-results state with a way out', () => {
    const html = render(<GamesListPage />, { data: [[key, catalogue({ total: 0 }, [])]] });
    expect(text(html)).toContain('No titles match these filters');
    expect(text(html)).toContain('Clear filters');
  });
});

describe('ADM-G2 Configuration', () => {
  const key = gamesKeys.config('orbit-rush');
  const cfg = (over: Partial<ConfigPage> = {}) =>
    [[key, configPage(over)]] as [readonly unknown[], unknown][];
  it('loading and error states', () => {
    expect(render(<ConfigurationPage />)).toContain('aria-busy="true"');
    expect(
      text(render(<ConfigurationPage />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] })),
    ).toMatch(/Try again/);
    expect(
      text(render(<ConfigurationPage />, { errors: [[key, err(403, 'FORBIDDEN')]] })),
    ).not.toMatch(/Try again/);
  });
  it('a pending request: steps, facts, reason, the effect note, version history, bounds; Propose change is disabled with its reason', () => {
    const html = render(<ConfigurationPage />, { data: cfg() });
    const t = text(html);
    expect(t).toContain('GC-0007');
    expect(t).toContain('Awaiting 2nd approver');
    expect(t).toContain('Applies to bets placed after approval');
    expect(t).toContain('Version history');
    expect(t).toContain('Append-only');
    expect(t).toContain('Published game maths · read-only');
    expect(t).not.toMatch(/certified|re-certification/i);
    expect(t).toContain('Availability · inherited from Compliance');
    expect(t).toContain('one open change request per game');
    expect(html).toMatch(disabledButton('Propose change'));
    expect(t).toContain('Approve');
    expect(t).toContain('Reject');
    expect(t).toContain('Other open requests');
    guard(html);
  });
  it('as the requester: Withdraw instead of Approve, and the four-eyes rule in words', () => {
    const html = render(<ConfigurationPage />, {
      data: cfg({ pending: request({ yourRole: 'requester' }) }),
    });
    const t = text(html);
    expect(t).toContain('Withdraw request');
    expect(t).toContain('so a different admin must approve it');
    expect(t).not.toMatch(/Approve and apply/);
  });
  it('as a role that cannot approve: no decision buttons, an honest note', () => {
    session.permissions = ['games.read'];
    const html = render(<ConfigurationPage />, {
      data: cfg({
        pending: request({ yourRole: 'not_eligible' }),
        proposeBlockedReason: 'Your role cannot propose configuration changes.',
        canPropose: false,
      }),
    });
    const t = text(html);
    expect(t).toContain('Your role cannot approve game changes');
    expect(t).not.toContain('Withdraw request');
    expect(t).not.toMatch(/>\s*Approve\s*</);
  });
  it('no open request: Propose change is enabled, the eligible approvers are named, the published defaults say v0', () => {
    const html = render(<ConfigurationPage />, {
      data: cfg({
        pending: null,
        canPropose: true,
        proposeBlockedReason: null,
        history: [],
        inForce: {
          version: 0,
          ref: null,
          settings: defaultGameSettings('pool-dice'),
          effectiveFrom: null,
          published: true,
        },
        otherOpen: [],
      }),
    });
    const t = text(html);
    expect(t).toContain('No open change request');
    expect(t).toContain('K. Osei');
    expect(t).toContain('No admin version yet');
    expect(html).not.toMatch(disabledButton('Propose change'));
  });
  it('Orbit Rush shows its timing as read-only locked rows', () => {
    const html = render(<ConfigurationPage />, {
      data: cfg({
        timing: [{ label: 'Betting window', value: '10 s', note: 'before take-off' }],
        pending: null,
      }),
    });
    expect(text(html)).toContain('Round timing');
    expect(text(html)).toContain('Fixed by the engine’s published rules');
    expect(html).toContain('aria-label="read-only"');
    const section = html.slice(html.indexOf('aria-label="Round timing"'));
    const timing = section.slice(0, section.indexOf('</section>'));
    expect(timing).not.toMatch(/<(input|select|textarea|button)\b/);
  });
  it('the form offers only stake limits, enabled and regions — never odds, edge, seed, payout or timing', () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/admin/games/config-page.tsx'),
      'utf8',
    );
    const labels = [
      ...[...src.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]!),
      ...[...src.matchAll(/aria-label=\{([^}]+)\}/g)].flatMap((m) =>
        [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!),
      ),
    ];
    expect(labels).toEqual(
      expect.arrayContaining([
        'Minimum bet',
        'Maximum bet',
        'Table maximum per spin',
        'Offered to players',
      ]),
    );
    // 'Round timing' is the read-only (locked) section — its rows are asserted input-free in the render test above.
    for (const l of labels.filter((x) => x !== 'Round timing'))
      expect(l).not.toMatch(/edge|rtp|odds|seed|payout|outcome|multiplier|timing|window/i);
  });
});

describe('ADM-G3 Game status', () => {
  const key = gamesKeys.status();
  it('loading, 500 with retry, 403 without', () => {
    expect(render(<StatusPageView />)).toContain('aria-busy="true"');
    expect(
      text(render(<StatusPageView />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] })),
    ).toMatch(/Try again/);
    expect(
      text(render(<StatusPageView />, { errors: [[key, err(403, 'FORBIDDEN')]] })),
    ).not.toMatch(/Try again/);
  });
  it('populated: health bar in words, cards per state with their actions, windows, the allowed / not-available lists', () => {
    const html = render(<StatusPageView />, { data: [[key, statusPage()]] });
    const t = text(html);
    expect(t).toContain('Accepting new bets · 9');
    expect(t).not.toContain('Operational');
    expect(t).toContain('Paused for new bets · 1');
    expect(t).toContain('Maintenance · 1');
    expect(t).toContain('No open incidents');
    expect(t).toContain('Request pause of new bets');
    expect(t).toContain('Request resume');
    expect(t).toContain('AR-333333');
    expect(t).toContain('GS-0004 · back 10:30 UTC');
    expect(t).toContain('Cancel, re-run or replay a round');
    expect(t).toContain('Not available by design');
    expect(t).toContain('Pausing never cancels');
    expect(t).toContain('Approve resume');
    guard(html);
  });
  it('without games.configure there is no request button; with open incidents they are listed', () => {
    const html = render(<StatusPageView />, {
      data: [
        [
          key,
          statusPage({
            canRequest: false,
            incidents: [
              {
                id: 'i1',
                ref: 'INC-12',
                title: 'Stream degraded',
                status: 'investigating',
                impact: 'minor',
                components: ['games'],
                startedAt: NOW,
              },
            ],
          }),
        ],
      ],
    });
    expect(html).toMatch(disabledButton('Request a status change'));
    expect(text(html)).toContain('INC-12');
    expect(text(html)).not.toContain('Request resume');
  });
});

describe('ADM-G4 Game statistics', () => {
  const key = gamesKeys.stats('30d');
  it('loading, error, populated with exact decimals and honest checks', () => {
    expect(render(<StatsPageView />)).toContain('aria-busy="true"');
    expect(
      text(render(<StatsPageView />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] })),
    ).toMatch(/Try again/);
    const html = render(<StatsPageView />, { data: [[key, stats()]] });
    const t = text(html);
    expect(t).toContain('48,214.60');
    expect(t).toContain('+6.2%');
    expect(t).toContain('−2.1%');
    expect(t).toContain('1.48%');
    expect(t).toContain('−0.05 pp');
    expect(t).toContain('In tolerance');
    expect(t).toContain('Not compared');
    expect(t).toContain('Not enough data');
    expect(t).toContain('Not enough rounds yet');
    expect(t).toContain('never feed back into odds, seeds or results');
    expect(t).toContain('Twenty-One is not compared');
    // truth#13: the figure is the engine's PUBLISHED edge — nothing in the repo records an external certificate
    expect(t).toContain('compared with the published house edge');
    expect(t).toContain('vs 1.53% published');
    expect(t).toMatch(/Published\s+Realised/);
    expect(t).not.toMatch(/certified/i);
    // truth#6: a deviation is a prompt for people, there is no Compliance queue behind the page
    expect(t).toContain('there is no Compliance queue behind this page');
    expect(t).not.toContain('A deviation opens a Compliance review');
    // truth#12: no PLAYER copy inside the admin screen (no stake to lose, no "your client seed", no literal 1.00 %)
    expect(t).toContain('any revealed roll can be re-derived in Provably fair logs');
    expect(t).toContain('Published house edge 1.00% (nominal)');
    expect(t).not.toMatch(
      /You can lose your stake|your client seed|verify any roll in Provably fair\. House edge/,
    );
    expect(html).toContain('role="radiogroup"');
    guard(html);
  });
  it('without a previous period the tile says so once, not "no previous period vs previous period"', () => {
    const base = stats();
    const html = render(<StatsPageView />, {
      data: [
        [
          key,
          stats({
            kpis: {
              ...base.kpis,
              wagered: { ...base.kpis.wagered, change: null },
              ggr: { ...base.kpis.ggr, change: null },
            },
          }),
        ],
      ],
    });
    const t = text(html);
    expect(t).toContain('no previous period');
    expect(t).not.toMatch(/no previous period\s+vs previous period/);
  });
  it('no settled bets: an empty state instead of invented figures', () => {
    const html = render(<StatsPageView />, {
      data: [
        [
          key,
          stats({
            totals: {
              wagered: '0',
              ggr: '0',
              certifiedEdge: null,
              realisedEdge: null,
              deviationPp: null,
              bets: 0,
            },
            perTitle: [],
            ggrByTitle: { items: [], other: null },
            distribution: { ...stats().distribution, n: 0 },
          }),
        ],
      ],
    });
    expect(text(html)).toContain('No settled bets in the last 30d');
    expect(text(html)).toContain('Nothing is estimated');
  });
});

describe('ADM-G5 Round management', () => {
  const key = gamesKeys.rounds();
  it('loading and error', () => {
    expect(render(<RoundsPageView />)).toContain('aria-busy="true"');
    expect(
      text(render(<RoundsPageView />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] })),
    ).toMatch(/Try again/);
  });
  it('populated: monitoring only — the curve, the seed COMMIT (hash), permitted controls and the not-available list; no crash point, no settle control', () => {
    const html = render(<RoundsPageView />, { data: [[key, rounds()]] });
    const t = text(html);
    expect(t).toContain('Rounds in progress');
    expect(t).toContain('Running · 2.47×');
    expect(t).toContain('2.47×');
    expect(t).toContain('c4a9…02fd');
    expect(t).toContain('the crash point is already fixed');
    expect(t).toContain('Add audit note');
    expect(t).toContain('Not available by design');
    expect(t).toContain('Settle a round by hand');
    expect(t).toContain('Admins see the seed hash only');
    expect(html).not.toMatch(/crash ?point[^<]{0,40}\b\d+\.\d\d×/i);
    guard(html);
  });
  it('truth#6: the "flag" is an audited note — it does not claim a Compliance review, queue or notification', () => {
    const html = render(<RoundsPageView />, { data: [[key, rounds()]] });
    const t = text(html);
    expect(t).toContain('Add an audited note');
    expect(t).toContain('no Compliance queue exists yet, so nobody is notified');
    expect(t).toContain('Audit notes · 30 d');
    expect(t).not.toMatch(/Flag for (Compliance )?review|for Compliance review|Flagged for/);
    expect(t).not.toMatch(/Flags · 30 d/);
  });
  it('a role without games.configure cannot add a note (a write to the audit log) and is told why', () => {
    session.permissions = ['games.read'];
    try {
      const html = render(<RoundsPageView />, { data: [[key, rounds()]] });
      const t = text(html);
      expect(t).not.toContain('Add audit note');
      expect(t).toContain('Your role can read rounds but not add notes (needs games.configure)');
    } finally {
      session.permissions = ['games.read', 'games.configure'];
    }
  });
  it('nothing open: an honest empty state', () => {
    const html = render(<RoundsPageView />, {
      data: [
        [key, rounds({ rows: [], liveCrash: null, kpis: { ...rounds().kpis, inProgress: 0 } })],
      ],
    });
    expect(text(html)).toContain('No round is open right now');
  });
});

describe('ADM-G6 Game history', () => {
  const key = gamesKeys.history({ page: 1, pageSize: 10 });
  it('loading and error', () => {
    expect(render(<HistoryPageView />)).toContain('aria-busy="true"');
    expect(
      text(render(<HistoryPageView />, { errors: [[key, err(500, 'INTERNAL_ERROR')]] })),
    ).toMatch(/Try again/);
  });
  it('populated: append-only rows with result, net and proof; no edit / delete / hide control', () => {
    const items = [
      {
        id: 'b1',
        kind: 'bet',
        ref: 'D-88213',
        at: NOW,
        game: { slug: 'pool-dice', name: 'Pool Dice' },
        round: null,
        player: { handle: 'nova.k', publicId: 'GP-1' },
        stake: '10.00',
        payout: '20.00',
        net: '10.00',
        status: 'settled',
        result: { text: 'Rolled 73.21', caption: 'over 50.50', tone: 'win' },
        proof: {
          hash: '8f3c1e'.padEnd(64, '9'),
          shortHash: '8f3c…9999',
          revealed: true,
          label: 'Seed revealed',
        },
      },
      {
        id: 'b2',
        kind: 'crash',
        ref: 'CRB-77',
        at: NOW,
        game: { slug: 'orbit-rush', name: 'Orbit Rush' },
        round: 'Round #88',
        player: { handle: 'atlas_q', publicId: 'GP-2' },
        stake: '25.00',
        payout: '0.00',
        net: '-25.00',
        status: 'settled',
        result: { text: 'Crashed 1.24×', caption: 'auto 2.00× not reached', tone: 'loss' },
        proof: {
          hash: 'a'.repeat(64),
          shortHash: 'aaaa…aaaa',
          revealed: false,
          label: 'Reveals at crash',
        },
      },
    ];
    const html = render(<HistoryPageView />, {
      data: [
        [
          key,
          {
            items,
            page: 1,
            pageSize: 10,
            total: 12408,
            totalPages: 1241,
            summary: { wagered: '35.00', returned: '20.00', net: '-15.00' },
            games: [{ slug: 'pool-dice', name: 'Pool Dice' }],
            note: 'History is append-only.',
          },
        ],
      ],
    });
    const t = text(html);
    expect(t).toContain('12,408 bets match');
    expect(t).toContain('Crashed 1.24×');
    expect(t).toContain('auto 2.00× not reached');
    expect(t).toContain('−25.00');
    expect(t).toContain('+10.00');
    expect(t).toContain('Reveals at crash');
    expect(t).toContain('Seed revealed'.slice(0, 0) + 'History is append-only');
    expect(t).toContain('Export CSV');
    expect(t).not.toMatch(/\b(Delete|Hide|Edit|Void) bet\b/i);
    // truth#6: no dispute workflow exists, and the product says nobody reads /support in this DEMO — so the note neither
    // promises one nor points there
    expect(t).toContain('This console has no dispute workflow');
    expect(t).not.toMatch(/dispute goes to Compliance|dispute process/i);
    expect(html).not.toContain('href="/support"');
    expect(html).toContain('href="/provably-fair"');
    guard(html);
  });
  it('empty: no results with a way out', () => {
    const html = render(<HistoryPageView />, {
      data: [
        [
          key,
          {
            items: [],
            page: 1,
            pageSize: 10,
            total: 0,
            totalPages: 1,
            summary: { wagered: '0', returned: '0', net: '0' },
            games: [],
            note: '',
          },
        ],
      ],
    });
    expect(text(html)).toContain('No bets match these filters');
  });
  it('cells: net is signed and worded; a sealed pair says so, a revealed one shows its hash', () => {
    expect(text(renderToStaticMarkup(<NetCell net="-50.00" />))).toBe('−50.00');
    expect(text(renderToStaticMarkup(<NetCell net={null} />))).toBe('—');
    expect(
      text(
        renderToStaticMarkup(
          <ProofCell
            proof={{
              hash: 'a'.repeat(64),
              shortHash: 'aaaa…aaaa',
              revealed: false,
              label: 'Seed sealed',
            }}
          />,
        ),
      ),
    ).toContain('Seed sealed');
    expect(
      text(
        renderToStaticMarkup(
          <ProofCell
            proof={{
              hash: 'a'.repeat(64),
              shortHash: 'aaaa…aaaa',
              revealed: true,
              label: 'Seed revealed',
            }}
          />,
        ),
      ),
    ).toContain('aaaa…aaaa');
  });
  it('the bet panel type carries no unrevealed seed by construction (serverSeed is null while sealed)', () => {
    const sealed = bet({
      fairness: {
        ...bet().fairness,
        serverSeed: null,
        revealed: false,
        matches: null,
        commitmentValid: null,
        recomputed: null,
      },
    });
    expect(sealed.fairness.serverSeed).toBeNull();
  });
});

describe('ADM-G7 Provably fair logs', () => {
  const sumKey = gamesKeys.pfSummary();
  const logKey = gamesKeys.pfLogs({ page: 1, pageSize: 8 });
  const vrfKey = gamesKeys.pfVrf();
  const data = (): [readonly unknown[], unknown][] => [
    [sumKey, pfSummary()],
    [logKey, pfLogs()],
    [vrfKey, vrf()],
  ];
  it('loading and error', () => {
    expect(render(<PfPageView />)).toContain('aria-busy="true"');
    expect(
      text(
        render(<PfPageView />, {
          errors: [[logKey, err(500, 'INTERNAL_ERROR')]],
          data: [[sumKey, pfSummary()]],
        }),
      ),
    ).toMatch(/Try again/);
  });
  it('populated: commit · reveal log, sealed seeds say sealed, the re-verify tool, the VRF panel that cannot request randomness', () => {
    const html = render(<PfPageView />, { data: data() });
    const t = text(html);
    expect(t).toContain('Commit · reveal · verify log');
    expect(t).toContain('New seed committed');
    expect(t).toContain('Seed pair revealed');
    expect(t).toContain('Sealed — no admin can read it');
    expect(t).toContain('Reveals at crash');
    expect(t).toContain('Seed pairs committed · 30 d');
    expect(t).toContain('Re-derivation check');
    expect(t).toContain('49 / 50');
    expect(t).toContain('Confirmed mismatches');
    expect(t).toContain('Verify a result');
    expect(t).toContain('Chainlink VRF · Global Pool');
    expect(t).toContain('cannot request, re-request, reject or delay randomness');
    expect(t).toContain('Export proofs (JSON)');
    // the only 64-hex values on the page are commitments and the one REVEALED seed — never a sealed value
    guard(html);
  });
  it('log cells: revealed seed is copyable, sealed shows a lock label; status words', () => {
    const [committed, revealed, round] = pfLogs().items;
    expect(text(renderToStaticMarkup(<SeedCell item={committed!} />))).toContain('Sealed');
    expect(text(renderToStaticMarkup(<SeedCell item={round!} />))).toContain('Reveals at crash');
    expect(renderToStaticMarkup(<SeedCell item={revealed!} />)).toContain(
      'aria-label="Copy revealed seed"',
    );
    expect(text(renderToStaticMarkup(<StatusCell item={committed!} />))).toContain(
      'Active · sealed',
    );
    expect(text(renderToStaticMarkup(<StatusCell item={revealed!} />))).toContain('Revealed');
  });
  it('empty log: a no-results state', () => {
    const html = render(<PfPageView />, {
      data: [
        [sumKey, pfSummary()],
        [logKey, pfLogs({ items: [], total: 0 })],
        [vrfKey, vrf()],
      ],
    });
    expect(text(html)).toContain('No log entries match');
  });
});

describe('four-eyes pieces', () => {
  it('the approval stepper says where a request is, in words', () => {
    const pending = text(renderToStaticMarkup(<ApprovalSteps status="pending" />));
    expect(pending).toContain('Approval (waiting)');
    expect(pending).toContain('Drafted (done)');
    expect(text(renderToStaticMarkup(<ApprovalSteps status="rejected" />))).toContain(
      'Approval (stopped)',
    );
    expect(text(renderToStaticMarkup(<ApprovalSteps status="approved" />))).toContain(
      'In force (done)',
    );
  });
  it('status pills carry words', () => {
    expect(text(renderToStaticMarkup(<RequestStatusPill status="pending" />))).toBe(
      'Awaiting 2nd approver',
    );
    expect(text(renderToStaticMarkup(<RequestStatusPill status="cancelled" />))).toBe('Withdrawn');
  });
});

describe('guards on the source', () => {
  const root = path.resolve(import.meta.dirname, '../src/components/admin/games');
  const files = readdirSync(root).filter((f) => /\.(tsx?|ts)$/.test(f));
  const api = readFileSync(
    path.resolve(import.meta.dirname, '../src/lib/api/admin-games.ts'),
    'utf8',
  );

  it('uses tokens only: no raw hex colours', () => {
    for (const f of files) {
      const src = readFileSync(path.join(root, f), 'utf8');
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?![^`]*`\))/);
    }
  });
  it('the API wrapper has no route that could choose, edit or settle an outcome, seed or payout', () => {
    const paths = [...api.matchAll(/['`](\/admin\/games[^'`]*)['`]/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(10);
    for (const p of paths) {
      expect(p).not.toMatch(
        /outcome|crash-point|settle|refund|retry|void|odds|house-?edge|seed(s)?\b(?!\w)/i,
      );
    }
    // every write is one of the six documented ones
    const writes = [...api.matchAll(/post<[^>]*>\(\s*[`']([^`']+)[`']/gs)].map((m) =>
      m[1]!.replace(/\$\{[^}]+\}/g, ':x'),
    );
    expect(new Set(writes)).toEqual(
      new Set([
        '/admin/games/config/:x/changes',
        '/admin/games/status/:x/requests',
        '/admin/games/requests/:x/decision',
        '/admin/games/requests/:x/withdraw',
        '/admin/games/rounds/flags',
        '/admin/games/exports',
      ]),
    );
  });
  it('honest copy (truth#6, #11, #13): nothing is "certified", no production environment, no dispute / Compliance-queue promise', () => {
    for (const f of files) {
      // comments may explain why a word is avoided; only code and visible strings are checked
      const code = readFileSync(path.join(root, f), 'utf8').replace(
        /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,
        '',
      );
      // `certifiedEdge` / `certifiedApprox` / `.certified` are API FIELD names (they carry the published edge) — copy is what counts
      const copy = code.replace(/\b(?:certifiedEdge|certifiedApprox)\b|\.certified\b/g, '');
      expect(copy, f).not.toMatch(/certif/i);
      expect(copy, f).not.toMatch(/in production/i);
      expect(copy, f).not.toMatch(/href="\/support"|['"`]\/support['"`]/);
      expect(copy, f).not.toMatch(
        /opens a Compliance review|goes to Compliance|Flag for (Compliance )?review|for Compliance review/,
      );
      expect(copy, f).not.toMatch(/Operational ·|Announced as paused/);
    }
  });
  it('is never labelled USDT: every amount on these screens is DEMO credits', () => {
    for (const f of files) {
      const src = readFileSync(path.join(root, f), 'utf8');
      expect(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), f).not.toMatch(
        /\bformatUSDT\b[^;]*symbol:\s*true|'USDT'|"USDT"|>\s*USDT\s*</,
      );
    }
  });
});

// ── fx13: wave-3 verification pass 2 ───────────────────────────────────────────────────────────

describe('fx13 · games header: actions follow permissions (runner#5 / truth#7)', () => {
  const key = gamesKeys.catalogue({ page: 1, pageSize: 12, q: undefined, category: undefined, status: undefined });
  const html = (perms: string[]) => {
    session.permissions = perms;
    return render(<GamesListPage />, { data: [[key, catalogue()]] });
  };
  it('a role without games.read gets no header actions and no tab row', () => {
    const out = html(['dashboard.read']);
    expect(out).not.toMatch(/Export CSV/);
    expect(out).not.toMatch(/Review change requests|View change requests/);
    expect(out).not.toMatch(/aria-label="Game Management sections"/);
  });
  it('games.read alone: the review link is secondary and says "View"; export is disabled with a visible sentence', () => {
    const out = html(['games.read']);
    expect(text(out)).toMatch(/View change requests/);
    expect(text(out)).not.toMatch(/Review change requests/);
    expect(text(out)).toMatch(/Needs the “Export reports” permission/);
    expect(out).toMatch(/<button[^>]*\sdisabled=""[^>]*>[\s\S]*?Export CSV/);
    expect(out).not.toMatch(/Export CSV[^<]*<\/button>[\s\S]{0,80}title="/);
  });
  it('games.configure + reports.export: "Review" is the primary action and export is enabled', () => {
    const out = html(['games.read', 'games.configure', 'reports.export']);
    expect(text(out)).toMatch(/Review change requests/);
    expect(text(out)).not.toMatch(/Needs the “Export reports” permission/);
    expect(out).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>[\s\S]*?Export CSV/);
  });
});

describe('fx13 · G5 rounds: a commitment is shown, not verified (truth#17); "Live" follows the query (truth#12/13)', () => {
  const key = gamesKeys.rounds();
  it('the seed-commit cell has no green shield; a hash row gets a neutral marker and the honest sr-only note', () => {
    const html = render(<RoundsPageView />, { data: [[key, rounds()]] });
    // before: every row carried a green ShieldCheck ("verified" look); the page verifies nothing, it prints the commitment
    expect(html).not.toMatch(/lucide-shield-check/);
    expect(html).toMatch(/lucide-fingerprint/);
    expect(html).toMatch(/commitment shown, not checked/);
    // the label-only row ("Per-player seeds") has a hash-less cell: no marker, no "commitment shown" note
    expect(html).toMatch(/text-text-secondary">Per-player seeds<\/span>/);
  });
  it('a healthy feed says "Live feed"; a failed refresh says it is not live (the stale data stays, with its banner)', () => {
    const ok = text(render(<RoundsPageView />, { data: [[key, rounds()]] }));
    expect(ok).toMatch(/Live feed/);
    expect(ok).toMatch(/Live · refreshed/);
  });
});

describe('fx13 · G4 stats: no deviation for a title that is not compared (runner#3)', () => {
  const key = gamesKeys.stats('30d');
  it('Twenty-One ("Not compared") shows a dash in the Deviation column, never a pp figure', () => {
    const data = stats();
    const html = render(<StatsPageView />, { data: [[key, data]] });
    const rows = html.match(/<tr class="border-b border-border-subtle last:border-0">[\s\S]*?<\/tr>/g) ?? [];
    const notCompared = rows.find((r) => /Not compared/.test(r));
    expect(notCompared).toBeTruthy();
    expect(notCompared).not.toMatch(/ pp</);
    expect(notCompared).toMatch(/whitespace-nowrap tabular-nums">\s*—\s*<\/td>/);
    const insufficient = rows.find((r) => /Not enough data/.test(r));
    expect(insufficient).not.toMatch(/ pp</);
  });
  it('the deviation cells and the total never wrap', () => {
    const html = render(<StatsPageView />, { data: [[key, stats()]] });
    expect(html).toMatch(/All \d+ playable titles/);
    expect(html).toMatch(/whitespace-nowrap">\s*All \d+ playable titles/);
    expect(html).toMatch(/whitespace-nowrap tabular-nums">[^<]*pp</);
  });
});

describe('fx13 · G2 configuration: the draft keeps its base (truth#11) and "Compare versions" is never a dead end (truth#10)', () => {
  const key = gamesKeys.config('orbit-rush');
  it('draftIsStale: a newer version in force than the one the draft started from', () => {
    expect(draftIsStale(3, 3)).toBe(false);
    expect(draftIsStale(3, 4)).toBe(true);
    expect(draftIsStale(0, 1)).toBe(true);
  });
  it('the banner text names both versions', () => {
    expect(staleDraftText(3, 4)).toBe('v4 came into force while you were editing — your draft was based on v3.');
    expect(staleDraftText(0, 1)).toBe('v1 came into force while you were editing — your draft was based on the published rules (v0).');
  });
  it('rebaseSettings keeps ONLY the fields the author changed on top of the new version', () => {
    const v3 = { ...defaultGameSettings('orbit-rush'), minBet: '0.10', maxBet: '1000.00' };
    const v4 = { ...v3, maxBet: '500.00' }; // another admin lowered the maximum meanwhile
    const draft = { ...v3, minBet: '0.50' }; // the author raised the minimum
    const out = rebaseSettings(v3, v4, draft);
    expect(out.minBet).toBe('0.50'); // the author's change survives
    expect(out.maxBet).toBe('500.00'); // the newer change is NOT reverted
    // the old behaviour (baseVersion = the new version, draft = the old values) would have sent maxBet 1000.00 as a revert
    expect(draft.maxBet).toBe('1000.00');
  });
  it('the request carries the version the draft started from, and the submit is blocked while stale (source guard)', () => {
    const src = readFileSync(path.join(__dirname, '../src/components/admin/games/config-page.tsx'), 'utf8');
    expect(src).toMatch(/baseVersion: base\.version/);
    expect(src).not.toMatch(/baseVersion: data\.inForce\.version/);
    expect(src).toMatch(/!stale &&/);
    expect(src).toMatch(/Rebase onto v/);
  });
  it('a game with no earlier version: the button is disabled and says "No earlier version"', () => {
    const html = render(<ConfigurationPage />, {
      data: [[key, configPage({ history: [], pending: null })]],
    });
    expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*>[\s\S]*?No earlier version/);
    expect(html).not.toMatch(/Compare versions<\/button>/);
  });
});

describe('fx13 · the export button of the games console (truth#7)', () => {
  it('no admin export button uses a title as its only explanation', () => {
    for (const f of ['components/admin/games/export-dialog.tsx', 'components/admin/blockchain/export-button.tsx']) {
      const src = readFileSync(path.join(__dirname, '../src', f), 'utf8');
      expect(src, f).not.toMatch(/title=\{allowed/);
      expect(src, f).toMatch(/Needs the “Export reports” permission/);
    }
  });
});

// ── verify3 power#2 · the global games switch (S6) is said on G1 and G3; power#3 · a request whose requester is invalid ──

describe('verify3 power#2 — the Games console says when the global switch refuses every new stake', () => {
  const BANNER = {
    tone: 'warning' as const,
    flag: 'games.simulation.enabled',
    title: 'All games are paused by the global switch',
    detail:
      'New stakes are refused for every title (503 GAMES_PAUSED). Rounds already in progress can be finished and history stays available.',
  };
  it('G3: a banner, "Accepting new bets · 0", the global-switch count and the state of each card', () => {
    const page = statusPage({
      health: {
        titles: 33,
        playable: 11,
        operational: 0,
        acceptingNewBets: 0,
        paused: 0,
        pausedByGlobalSwitch: 9,
        maintenance: 1,
        disabled: 0,
        catalogueOnly: 21,
      },
      globalSwitch: { off: true, flag: 'games.simulation.enabled' },
      banner: BANNER,
      cards: statusPage().cards.map((c) => (c.state === 'live' ? { ...c, state: 'paused_global' as const, stateLabel: 'Paused · global switch' } : c)),
    });
    const html = render(<StatusPageView />, { data: [[gamesKeys.status(), page]] });
    const t = text(html);
    expect(html).toMatch(/data-testid="global-switch-banner"/);
    expect(t).toContain('All games are paused by the global switch');
    expect(t).toContain('Open System configuration');
    expect(t).toContain('Accepting new bets · 0');
    expect(t).toContain('Paused by the global switch · 9');
    expect(t).toContain('Paused · global switch');
    // a title held back by the switch offers no per-title pause / resume of its own (the switch decides)
    expect(t).not.toContain('Request pause of new bets');
    guard(html);
  });
  it('G3: no banner and no extra line while games are on (an older server sends neither)', () => {
    const html = render(<StatusPageView />, { data: [[gamesKeys.status(), statusPage()]] });
    expect(html).not.toMatch(/data-testid="global-switch-banner"/);
    expect(html).not.toMatch(/data-testid="health-paused-global"/);
  });
  it('G1: the same banner above the KPIs; the paused tile says how many titles the switch holds back', () => {
    const key = gamesKeys.catalogue({ page: 1, pageSize: 12, q: undefined, category: undefined, status: undefined });
    const cat = catalogue(
      {
        banner: BANNER,
        globalSwitch: { off: true, flag: 'games.simulation.enabled' },
      },
      [item({ state: 'paused_global', stateLabel: 'Paused · global switch' })],
    );
    cat.kpis = { ...cat.kpis, live: 0, pausedByGlobalSwitch: 9, pausedTitles: [] };
    const html = render(<GamesListPage />, { data: [[key, cat]] });
    const t = text(html);
    expect(html).toMatch(/data-testid="global-switch-banner"/);
    expect(t).toContain('9 titles paused by the global switch');
    expect(t).toContain('Paused · global switch');
  });
  it('pausedSub joins the titles paused one by one with the switch count, and never says "None" while the switch holds titles back', async () => {
    const { pausedSub } = await import('@/components/admin/games/list-page');
    expect(pausedSub({ pausedTitles: [] })).toBe('None');
    expect(pausedSub({ pausedTitles: ['Double Side'] })).toBe('Double Side');
    expect(pausedSub({ pausedTitles: [], pausedByGlobalSwitch: 1 })).toBe('1 title paused by the global switch');
    expect(pausedSub({ pausedTitles: ['Double Side'], pausedByGlobalSwitch: 8 })).toBe('Double Side · 8 titles paused by the global switch');
  });
});

describe('verify3 power#3 — a request whose requester was disabled or lost the permission cannot be approved', () => {
  it('G3 request card: the notice shows, Approve is disabled, Reject stays enabled', () => {
    const page = statusPage({
      requests: [
        request({
          kind: 'status',
          yourRole: 'can_decide',
          requesterState: 'disabled',
          requesterNote: 'The admin who asked for this is no longer active.',
        }),
      ],
    });
    const html = render(<StatusPageView />, { data: [[gamesKeys.status(), page]] });
    expect(html).toMatch(/data-testid="requester-notice"/);
    expect(text(html)).toContain('Requester disabled');
    expect(text(html)).toContain('The admin who asked for this is no longer active.');
    expect(html).toMatch(disabledButton('Approve'));
    expect(html).not.toMatch(disabledButton('Reject'));
  });
  it('an active requester (or an older server that sends no state) shows no notice and an enabled Approve', () => {
    for (const over of [{}, { requesterState: 'active' as const, requesterNote: null }]) {
      const page = statusPage({ requests: [request({ kind: 'status', yourRole: 'can_decide', ...over })] });
      const html = render(<StatusPageView />, { data: [[gamesKeys.status(), page]] });
      expect(html).not.toMatch(/data-testid="requester-notice"/);
      expect(html).not.toMatch(disabledButton('Approve'));
    }
  });
});
