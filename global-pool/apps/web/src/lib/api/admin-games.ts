/**
 * Admin Games section (ADM-G1…G7) wrappers over the shared `apiRequest()` client (admin bearer token). Response types
 * mirror apps/api/src/modules/admin-games/*. Amounts are DEMO credits (decimal strings, no cash value) — never USDT.
 *
 * Writes are limited to: a configuration CHANGE REQUEST (new immutable version, applied only after a second admin
 * approves), a status request (pause NEW bets / resume / maintenance window, same dual control), a decision on such a
 * request, a withdraw of one's own request, an audit-only flag for Compliance and audited exports. There is no wrapper
 * that could choose, edit, re-roll or bias an outcome, a seed or a payout, or settle a round.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GameSettings, SettingChange } from '@gp/shared/fair';
import type {
  GameConfigChange,
  GameExport,
  GameHistoryQuery,
  GameRequestDecision,
  GameStatsPeriod,
  GameStatusRequest,
  PfLogsQuery,
  PfVerifyQuery,
  RoundFlag,
} from '@gp/shared/schemas';

import { apiRequest } from './client';

type Q = Record<string, string | number | boolean | undefined | null>;
const admin = <T>(path: string, query?: Q) => apiRequest<T>(path, { auth: 'admin', query });
const post = <T>(path: string, body: unknown) =>
  apiRequest<T>(path, { auth: 'admin', method: 'POST', body });

export type { GameSettings, SettingChange };

// ── shared shapes ─────────────────────────────────────────────────────────────────────────────

export type TitleState =
  | 'live'
  | 'paused'
  /** The S6 global games switch is OFF: a title that would be live refuses NEW stakes (fx14, verify3 power#2). */
  | 'paused_global'
  | 'maintenance'
  | 'disabled'
  | 'catalogue_only'
  | 'managed_elsewhere';

/** The banner the Games console shows while the global games switch is off (`null` / absent while games are on). */
export interface GlobalSwitchBanner {
  tone: 'warning';
  flag: string;
  title: string;
  detail: string;
}
/** The state of the S6 "games.simulation.enabled" switch as the Games console reads it (absent on an older server = on). */
export interface GlobalSwitchView {
  off: boolean;
  flag: string;
}

/** Is the title refusing new stakes only because the global switch is off? */
export const isPausedByGlobalSwitch = (state: TitleState): boolean => state === 'paused_global';

export interface GameStatusView {
  state: 'live' | 'paused' | 'maintenance';
  since: string | null;
  until: string | null;
  ref: string | null;
  publicMessage: string | null;
  upcoming: {
    startsAt: string;
    endsAt: string | null;
    ref: string;
    publicMessage: string | null;
  } | null;
}

export interface RequestView {
  approvalId: string;
  approvalRef: string;
  kind: 'config' | 'status';
  game: { slug: string; name: string };
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  ref: string | null;
  version: number | null;
  baseVersion: number | null;
  summary: string;
  changes: SettingChange[];
  settings: GameSettings | null;
  statusAction: {
    action: string;
    startsAt: string | null;
    endsAt: string | null;
    publicMessage: string | null;
  } | null;
  reason: string;
  reasonCategory: string | null;
  requestedBy: { id: string; name: string; title: string | null; roles: string[] };
  requestedAt: string;
  expiresAt: string | null;
  decidedBy: { id: string; name: string; title: string | null } | null;
  decisionReason: string | null;
  decidedAt: string | null;
  yourRole: 'requester' | 'can_decide' | 'not_eligible' | 'decided';
  /**
   * Is the admin who asked still active and still holding games.configure? (fx14, verify3 power#3.) `disabled` / `lost_permission`:
   * the request can be declined but not approved (409 REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION). Absent = `active`.
   */
  requesterState?: 'active' | 'disabled' | 'lost_permission';
  requesterNote?: string | null;
  effectNote: string;
}

export interface RequestDetail extends RequestView {
  eligibleApprovers: { id: string; name: string; title: string | null }[];
  auditTrail: {
    seq: string;
    action: string;
    actor: string | null;
    reason: string | null;
    hash: string;
    at: string;
  }[];
}

export interface Paged {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// ── G1 ────────────────────────────────────────────────────────────────────────────────────────

export interface CatalogueItem {
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  /** 'Platform (in-house)' for engine titles; `null` for a catalogue-only title (no provider data model exists). */
  provider: string | null;
  mechanic: string;
  engine: boolean;
  state: TitleState;
  stateLabel: string;
  /**
   * What the engine PUBLISHES (fx8): `edge` = one value, `approx` = a range / approximation (`detail` says why), `none` = a
   * catalogue-only title with no engine and no edge on record (`display` is null: the screen shows a dash).
   */
  houseEdge: { kind: 'edge' | 'approx' | 'none'; display: string | null; detail?: string | null };
  limits: { minBet: string; maxBet: string; tableMax: string | null; perSpot: boolean } | null;
  players24h: number | null;
  config: {
    version: number;
    ref: string | null;
    label: string;
    rulesVersion: string;
    pending: { ref: string; approvalId: string } | null;
  } | null;
  status: {
    state: 'live' | 'paused' | 'maintenance';
    since: string | null;
    until: string | null;
    ref: string | null;
    pending: string | null;
  };
}

export interface CatalogueResponse extends Paged {
  generatedAt: string;
  kpis: {
    titles: number;
    live: number;
    playable: number;
    paused: number;
    /** Titles that would be live but the global switch refuses their new stakes (absent on an older server). */
    pausedByGlobalSwitch?: number;
    maintenance: number;
    disabled: number;
    catalogueOnly: number;
    managedElsewhere: number;
    pausedTitles: string[];
    maintenanceTitles: string[];
    pendingRequests: number;
    pendingRefs: string[];
    pendingTitles: string[];
  };
  /** The global games switch (S6): `banner` is non-null while it is OFF. Absent on an older server = on. */
  globalSwitch?: GlobalSwitchView;
  banner?: GlobalSwitchBanner | null;
  categories: { key: string; label: string; count: number }[];
  items: CatalogueItem[];
  note: string;
  currency: 'DEMO';
  isDemo: true;
}

// ── G2 ────────────────────────────────────────────────────────────────────────────────────────

export interface ConfigHistoryRow {
  version: number;
  ref: string;
  state: 'in_force' | 'superseded' | 'proposed' | 'rejected' | 'withdrawn' | 'expired';
  summary: string;
  changes: SettingChange[];
  settings: GameSettings;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  effectiveFrom: string | null;
}

export interface Bounds {
  minBet: { min: string; max: string };
  maxBet: { min: string; max: string };
  tableMax: { min: string; max: string } | null;
}

export interface ConfigPage {
  game: {
    slug: string;
    name: string;
    category: string;
    provider: string | null;
    mechanic: string;
    mode: 'instant' | 'stateful' | 'round';
    rulesVersion: string;
  };
  status: GameStatusView;
  inForce: {
    version: number;
    ref: string | null;
    settings: GameSettings;
    effectiveFrom: string | null;
    published: boolean;
  };
  defaults: GameSettings;
  bounds: Bounds;
  labels: Record<string, string>;
  fixed: { label: string; value: string }[];
  timing: { label: string; value: string; note: string }[];
  pending: RequestView | null;
  pendingStatus: RequestView | null;
  history: ConfigHistoryRow[];
  otherOpen: RequestView[];
  games: { slug: string; name: string; category: string }[];
  availability: { complianceBlockedCountries: number; note: string };
  canPropose: boolean;
  proposeBlockedReason: string | null;
  eligibleApprovers: { id: string; name: string; title: string | null }[];
  limits: { requestTtlHours: number };
  generatedAt: string;
}

export interface ProposeResult {
  status: 'pending_approval';
  approvalId: string;
  approvalRef: string;
  ref?: string;
  version?: number;
  expiresAt: string;
  auditSeq: string;
  note: string;
}

// ── G3 ────────────────────────────────────────────────────────────────────────────────────────

export interface StatusPage {
  generatedAt: string;
  health: {
    titles: number;
    playable: number;
    /** Alias of `acceptingNewBets` (older clients). */
    operational: number;
    /** Playable titles that are not paused, in maintenance or disabled — they accept NEW bets; this is not an uptime figure. */
    acceptingNewBets?: number;
    paused: number;
    /** Playable titles that would accept new bets but the global switch refuses them (absent on an older server). */
    pausedByGlobalSwitch?: number;
    maintenance: number;
    disabled: number;
    catalogueOnly: number;
  };
  globalSwitch?: GlobalSwitchView;
  banner?: GlobalSwitchBanner | null;
  checks: { key: string; label: string; tone: 'ok' | 'warning' | 'neutral'; detail: string }[];
  incidents: {
    id: string;
    ref: string;
    title: string;
    status: string;
    impact: string;
    components: string[];
    startedAt: string;
  }[];
  cards: {
    slug: string;
    name: string;
    category: string;
    mechanic: string;
    state: TitleState;
    stateLabel: string;
    since: string | null;
    until: string | null;
    ref: string | null;
    publicMessage: string | null;
    bets24h: number;
    players24h: number;
    openRounds: number;
    lastBetAt: string | null;
    pending: RequestView | null;
  }[];
  windows: {
    game: { slug: string; name: string };
    active: {
      ref: string | null;
      since: string | null;
      until: string | null;
      message: string | null;
    } | null;
    upcoming: GameStatusView['upcoming'];
  }[];
  requests: RequestView[];
  canRequest: boolean;
  capabilities: { allowed: string[]; notAvailable: string[] };
}

// ── G4 ────────────────────────────────────────────────────────────────────────────────────────

export type CheckState = 'in_tolerance' | 'review' | 'insufficient' | 'not_compared';

export interface StatsResponse {
  period: GameStatsPeriod;
  range: { from: string; to: string };
  generatedAt: string;
  kpis: {
    wagered: { value: string; change: string | null; series: { at: string; value: string }[] };
    ggr: { value: string; change: string | null; series: { at: string; value: string }[] };
    realisedEdge: { value: string | null; certified: string | null; deviationPp: string | null };
    players: { value: number; change: string | null; ofActive: number };
    bets: number;
  };
  ggrByTitle: {
    items: { slug: string; name: string; ggr: string; wagered: string }[];
    other: { count: number; ggr: string; wagered: string } | null;
  };
  perTitle: {
    slug: string;
    name: string;
    category: string;
    mechanic: string;
    wagered: string;
    ggr: string;
    certifiedEdge: string;
    certifiedApprox: boolean;
    realisedEdge: string | null;
    deviationPp: string | null;
    bets: number;
    check: CheckState;
    z: string | null;
    trend: { at: string; ggr: string; wagered: string }[];
  }[];
  totals: {
    wagered: string;
    ggr: string;
    certifiedEdge: string | null;
    realisedEdge: string | null;
    deviationPp: string | null;
    bets: number;
  };
  distribution: {
    game: string;
    n: number;
    bins: number;
    expected: string;
    chi2: string;
    df: number;
    critical: string;
    min: number;
    max: number;
    state: CheckState;
    histogram: { from: string; to: string; count: number }[];
  };
  checks: { key: string; label: string; state: CheckState; detail: string }[];
  method: string;
  currency: 'DEMO';
}

// ── G5 ────────────────────────────────────────────────────────────────────────────────────────

export interface RoundsResponse {
  generatedAt: string;
  kpis: {
    inProgress: number;
    settledLastHour: number;
    medianRoundSeconds: string | null;
    medianSample: number;
    idleOpenRounds: number;
    idleHours: number;
    flags30d: number;
  };
  rows: {
    key: string;
    game: { slug: string; name: string; category: string; mechanic: string };
    round: string;
    phase: { kind: 'betting' | 'running' | 'open'; label: string; multiplier?: string };
    startedAt: string | null;
    bets: number;
    staked: string;
    seedCommit: { short: string | null; label: string };
    status: string;
  }[];
  liveCrash: {
    number: number;
    phase: string;
    multiplier: string;
    elapsedSeconds: string;
    commitment: string;
    commitmentShort: string | null;
    committedAt: string;
    bets: number;
    cashedOut: number;
    staked: string;
    curve: { points: { t: number; m: string }[]; maxSeconds: number; cap: string };
    configVersion: number;
    reveal: string;
    houseEdgePercent: string;
  } | null;
  flags: {
    seq: string;
    by: string | null;
    reason: string | null;
    game: string | null;
    ref: string | null;
    at: string;
    hash: string;
  }[];
  controls: {
    permitted: { key: string; label: string; detail: string }[];
    notAvailable: string[];
    settlement: string;
  };
  note: string;
}

export interface OpenRoundsResponse {
  game: string;
  items: {
    id: string;
    ref: string;
    player: { handle: string | null; publicId: string };
    stake: string;
    startedAt: string;
    idleMinutes: number;
  }[];
}

// ── G6 ────────────────────────────────────────────────────────────────────────────────────────

export interface ResultLabel {
  text: string;
  caption: string | null;
  tone: 'win' | 'loss' | 'neutral' | 'pending';
}

export interface HistoryItem {
  id: string;
  kind: 'bet' | 'crash';
  ref: string;
  at: string;
  game: { slug: string; name: string };
  round: string | null;
  player: { handle: string | null; publicId: string };
  stake: string;
  payout: string | null;
  net: string | null;
  status: 'open' | 'settled';
  result: ResultLabel;
  proof: { hash: string | null; shortHash: string | null; revealed: boolean; label: string };
}

export interface HistoryResponse extends Paged {
  items: HistoryItem[];
  summary: { wagered: string; returned: string; net: string };
  games: { slug: string; name: string }[];
  note: string;
}

export interface Fairness {
  serverSeedHash: string;
  serverSeed: string | null;
  clientSeed: string | null;
  nonce: number | null;
  revealed: boolean;
  commitmentValid: boolean | null;
  recomputed: Record<string, unknown> | null;
  matches: boolean | null;
  replayable: boolean | null;
  message: string;
  betsOnPair: number | null;
  chainCommitment?: string;
  recorded?: string | null;
}

export interface BetDetail {
  kind: 'bet' | 'crash';
  id: string;
  ref: string;
  game: { slug: string; name: string };
  player: { handle: string | null; publicId: string };
  status: 'open' | 'settled';
  stake: string;
  payout: string | null;
  net: string | null;
  multiplier: string | null;
  result: ResultLabel;
  createdAt: string;
  settledAt: string | null;
  rulesVersion: string | null;
  configVersion: number;
  round?: { number: number; status: string; crashPoint: string | null };
  fairness: Fairness;
  ledger: { id: string; ref: string; kind: string; amount: string; at: string }[];
}

export interface RoundVerify {
  kind: 'round';
  game: { slug: string; name: string };
  ref: string;
  fairness: Fairness & { chainCommitment: string; recorded: string | null };
}

// ── G7 ────────────────────────────────────────────────────────────────────────────────────────

export interface PfSummary {
  generatedAt: string;
  seedPairsCommitted: { value: number; previous: number; since: string };
  seedsRevealed: { pairs: number; rounds: number; value: number; stillActive: number };
  rounds: { committed: number; revealed: number };
  committedBeforeFirstBet: { total: number; violations: number };
  integrity: {
    sample: number;
    matches: number;
    mismatches: number;
    notReplayable: number;
    sampleSize: number;
  };
}

export interface PfLogs extends Paged {
  items: {
    at: string;
    kind: 'seed_committed' | 'seed_revealed' | 'round_committed' | 'round_revealed';
    event: string;
    game: { slug: string; name: string };
    scope: string;
    commitment: string;
    commitmentShort: string | null;
    revealedSeed: string | null;
    revealedSeedShort: string | null;
    nonce: string | null;
    status: 'active' | 'rotated' | 'revealed';
    sealed: boolean;
  }[];
  games: { slug: string; name: string }[];
  note: string;
}

export interface Vrf {
  provider: string;
  network: string;
  contract: string | null;
  nextDraw: {
    roundNumber: number;
    status: string;
    closesAt: string;
    entries: number;
    requested: boolean;
  } | null;
  items: {
    roundNumber: number;
    roundStatus: string;
    status: string;
    provider: string;
    requestId: string;
    requestedAt: string;
    fulfilledAt: string | null;
    confirmations: number | null;
    randomWord: string | null;
    failureReason: string | null;
  }[];
  note: string;
}

export interface ExportResult {
  dataset: string;
  format: 'csv' | 'json';
  filename: string;
  rows: number;
  sha256: string;
  content: string;
  auditSeq: string;
  generatedAt: string;
}

// ── queries ───────────────────────────────────────────────────────────────────────────────────

const root = ['admin', 'games'] as const;
export const gamesKeys = {
  all: root,
  catalogue: (q: Q) => [...root, 'catalogue', q] as const,
  config: (slug: string) => [...root, 'config', slug] as const,
  status: () => [...root, 'status'] as const,
  stats: (p: string) => [...root, 'stats', p] as const,
  rounds: () => [...root, 'rounds'] as const,
  openRounds: (slug: string) => [...root, 'rounds', slug] as const,
  history: (q: Q) => [...root, 'history', q] as const,
  bet: (id: string) => [...root, 'bet', id] as const,
  pfSummary: () => [...root, 'pf', 'summary'] as const,
  pfLogs: (q: Q) => [...root, 'pf', 'logs', q] as const,
  pfVrf: () => [...root, 'pf', 'vrf'] as const,
  request: (id: string) => [...root, 'request', id] as const,
  requests: () => [...root, 'requests'] as const,
};

export const useCatalogue = (q: Q) =>
  useQuery({
    queryKey: gamesKeys.catalogue(q),
    queryFn: () => admin<CatalogueResponse>('/admin/games/catalogue', q),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
export const useConfigPage = (slug: string | null) =>
  useQuery({
    queryKey: gamesKeys.config(slug ?? ''),
    queryFn: () => admin<ConfigPage>(`/admin/games/config/${slug}`),
    enabled: Boolean(slug),
    refetchInterval: 30_000,
  });
export const useStatusPage = () =>
  useQuery({
    queryKey: gamesKeys.status(),
    queryFn: () => admin<StatusPage>('/admin/games/status'),
    refetchInterval: 15_000,
  });
export const useStats = (period: GameStatsPeriod) =>
  useQuery({
    queryKey: gamesKeys.stats(period),
    queryFn: () => admin<StatsResponse>('/admin/games/stats', { period }),
    placeholderData: keepPreviousData,
  });
export const useRounds = () =>
  useQuery({
    queryKey: gamesKeys.rounds(),
    queryFn: () => admin<RoundsResponse>('/admin/games/rounds'),
    refetchInterval: 2_000,
  });
export const useOpenRounds = (slug: string | null) =>
  useQuery({
    queryKey: gamesKeys.openRounds(slug ?? ''),
    queryFn: () => admin<OpenRoundsResponse>(`/admin/games/rounds/${slug}/open`),
    enabled: Boolean(slug),
    refetchInterval: 10_000,
  });
export const useHistory = (q: Partial<GameHistoryQuery>) =>
  useQuery({
    queryKey: gamesKeys.history(q as Q),
    queryFn: () => admin<HistoryResponse>('/admin/games/history', q as Q),
    placeholderData: keepPreviousData,
  });
export const useBetDetail = (id: string | null) =>
  useQuery({
    queryKey: gamesKeys.bet(id ?? ''),
    queryFn: () => admin<BetDetail>(`/admin/games/history/${id}`),
    enabled: Boolean(id),
  });
export const usePfSummary = () =>
  useQuery({
    queryKey: gamesKeys.pfSummary(),
    queryFn: () => admin<PfSummary>('/admin/games/pf/summary'),
  });
export const usePfLogs = (q: Partial<PfLogsQuery>) =>
  useQuery({
    queryKey: gamesKeys.pfLogs(q as Q),
    queryFn: () => admin<PfLogs>('/admin/games/pf/logs', q as Q),
    placeholderData: keepPreviousData,
  });
export const usePfVrf = () =>
  useQuery({ queryKey: gamesKeys.pfVrf(), queryFn: () => admin<Vrf>('/admin/games/pf/vrf') });
/** Open and recent configuration / status requests of the whole section (newest first). */
export const useRequestList = () =>
  useQuery({
    queryKey: gamesKeys.requests(),
    queryFn: () => admin<RequestView[]>('/admin/games/requests'),
    refetchInterval: 30_000,
  });

/**
 * Where "Review change requests" must open: the game that HAS the first pending request (`/admin/games/config?game=<slug>`
 * for a limits request, the Game status page for a pause / maintenance request). Without a pending request — or while the
 * list is not known — the Configuration page of the default game, as before.
 */
export function reviewRequestsHref(
  requests: readonly Pick<RequestView, 'kind' | 'status' | 'game'>[] | undefined,
): string {
  const first = requests?.find((r) => r.status === 'pending');
  if (!first) return '/admin/games/config';
  return first.kind === 'status'
    ? '/admin/games/status'
    : `/admin/games/config?game=${encodeURIComponent(first.game.slug)}`;
}

export const useRequestDetail = (id: string | null) =>
  useQuery({
    queryKey: gamesKeys.request(id ?? ''),
    queryFn: () => admin<RequestDetail>(`/admin/games/requests/${id}`),
    enabled: Boolean(id),
  });

/** The re-verify tool: one call per submit (not a cached query — the result belongs to the last entered reference). */
export const useVerifyRef = () =>
  useMutation({
    mutationFn: (q: PfVerifyQuery) =>
      admin<BetDetail | RoundVerify>('/admin/games/pf/verify', q as unknown as Q),
  });

// ── mutations ─────────────────────────────────────────────────────────────────────────────────

function useInvalidating<TVars, TRes>(fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: gamesKeys.all }),
        qc.invalidateQueries({ queryKey: ['admin', 'approvals'] }),
      ]);
    },
  });
}

export const useProposeConfig = (slug: string) =>
  useInvalidating((v: GameConfigChange) =>
    post<ProposeResult>(`/admin/games/config/${slug}/changes`, v),
  );
export const useProposeStatus = (slug: string) =>
  useInvalidating((v: GameStatusRequest) =>
    post<ProposeResult>(`/admin/games/status/${slug}/requests`, v),
  );
export const useDecideRequest = (id: string) =>
  useInvalidating((v: GameRequestDecision) =>
    post<{ decision: 'approve' | 'reject'; approvalRef: string; auditSeq: string }>(
      `/admin/games/requests/${id}/decision`,
      v,
    ),
  );
export const useWithdrawRequest = (id: string) =>
  useInvalidating((v: { reason: string }) =>
    post<{ status: 'cancelled'; approvalRef: string; auditSeq: string }>(
      `/admin/games/requests/${id}/withdraw`,
      v,
    ),
  );
export const useFlagRound = () =>
  useInvalidating((v: RoundFlag) =>
    post<{ auditSeq: string; hash: string; note: string }>('/admin/games/rounds/flags', v),
  );
export const useGameExport = () =>
  useMutation({ mutationFn: (v: GameExport) => post<ExportResult>('/admin/games/exports', v) });
