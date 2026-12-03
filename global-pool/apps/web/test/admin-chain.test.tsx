/**
 * Admin › Blockchain (ADM-B1…B8): pure helpers + the rendered state matrix of every screen — loading, error (500 with
 * retry, 403 without retry, offline), empty, populated, no RPC / not deployed, degraded, DEMO rows, and the four-eyes
 * request cards. The screens are read-only: no rendered state offers to send, return or pay out funds, to edit an address
 * directly, or to enter / show a private key.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ChainAddressesResponse,
  ChainChangeRow,
  ChainContractsResponse,
  ChainEventsResponse,
  ChainFailureRow,
  ChainFailuresResponse,
  ChainGasResponse,
  ChainHealthResponse,
  ChainNetworksResponse,
  ChainRpcState,
  ChainTransactionsResponse,
} from '@gp/shared/schemas';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  permissions: ['system.read', 'deposits.read', 'reports.export'] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/blockchain/networks',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  useAdminSession: () => ({
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
    status: 'signed_in',
  }),
}));

import { ADMIN_NAV, adminDestinations, resolveAdminNav } from '@/components/admin-a/nav-config';
import { AddressesPage } from '@/components/admin/blockchain/addresses-page';
import {
  ChangeRequestCard,
  ChangeRequestSummary,
} from '@/components/admin/blockchain/change-requests';
import { ContractsPage } from '@/components/admin/blockchain/contracts-page';
import { EventsPage } from '@/components/admin/blockchain/events-page';
import {
  ChainExportButton,
  EXPORT_COPY,
  EVENT_EXPORT_DAYS,
  downloadChainExport,
} from '@/components/admin/blockchain/export-button';
import { FailureDrawer, FailuresPage } from '@/components/admin/blockchain/failures-page';
import {
  CHANGE_STATUS_LABEL,
  EVENT_CATEGORY_LABEL,
  FAILURE_KIND_LABEL,
  MODE_LABEL,
  RPC_LABEL,
  VERIFICATION_LABEL,
  ageLabel,
  blockLabel,
  confirmationsLabel,
  confirmationsPercent,
  durationLabel,
  groupDigits,
  plural,
  rolloutLabel,
  secondsLabel,
  shortHex,
  signedAmount,
  verificationLabel,
} from '@/components/admin/blockchain/format';
import { GasPage } from '@/components/admin/blockchain/gas-page';
import { HealthPage } from '@/components/admin/blockchain/health-page';
import { NetworksPage } from '@/components/admin/blockchain/networks-page';
import { BLOCKCHAIN_NAV } from '@/components/admin/blockchain/nav';
import { TransactionsPage } from '@/components/admin/blockchain/transactions-page';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';
import { adminChainKeys as K } from '@/lib/api/admin-chain';

import { resolves } from './support/routes';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

const NOW = '2026-12-01T10:00:00.000Z';
const HASH = `0x${'ab'.repeat(32)}`;
const ADDR = `0x${'12'.repeat(20)}`;

const rpc = (over: Partial<ChainRpcState> = {}): ChainRpcState => ({
  status: 'operational',
  summary: 'The Arbitrum Sepolia RPC answers; latest block 274121406 is 1 s old.',
  configured: true,
  reachable: true,
  chainId: 421614,
  expectedChainId: 421614,
  headBlock: '274121406',
  headAgeSeconds: 1,
  latencyMs: 88,
  watcherBlock: '274121404',
  watcherLagBlocks: 2,
  watcherUpdatedAt: NOW,
  localDevnet: false,
  checkedAt: NOW,
  ...over,
});
const NO_RPC = rpc({
  status: 'not_configured',
  summary:
    'No Arbitrum Sepolia RPC is configured in this environment, so chain health is not measured.',
  configured: false,
  reachable: false,
  chainId: null,
  headBlock: null,
  headAgeSeconds: null,
  latencyMs: null,
  watcherBlock: null,
  watcherLagBlocks: null,
  watcherUpdatedAt: null,
});

const change = (over: Partial<ChainChangeRow> = {}): ChainChangeRow => ({
  id: 'c1',
  ref: 'AR-1C62A4',
  kind: 'address_change',
  status: 'pending',
  rollout: null,
  title: 'Change Test USDT token address',
  target: {
    key: 'test_usdt',
    label: 'Test USDT token',
    from: ADDR,
    to: `0x${'34'.repeat(20)}`,
    configKey: 'TEST_USDT_ADDRESS_ARBITRUM_SEPOLIA',
  },
  requestedBy: 'S. Iyer',
  requestedByMe: false,
  reason: 'Redeployed test token — rotating the configured address',
  reasonCategory: 'Redeployed contract',
  createdAt: '2026-12-01T09:00:00.000Z',
  expiresAt: '2026-12-02T09:00:00.000Z',
  decidedBy: null,
  decisionReason: null,
  decidedAt: null,
  execution: null,
  canDecide: true,
  cannotDecideBecause: null,
  ...over,
});

const networks = (over: Partial<ChainNetworksResponse> = {}): ChainNetworksResponse => {
  const coming = (
    key: string,
    name: string,
    testnet: string,
    id: number,
    std: string,
    fee: string,
  ) => ({
    key,
    name,
    testnetName: testnet,
    chainId: id,
    status: 'coming_soon' as const,
    health: 'not_enabled' as const,
    healthLabel: 'Not enabled',
    usdtStandard: std,
    tokenLabel: 'Test USDT',
    tokenAddress: null,
    tokenExplorerUrl: null,
    depositConfirmations: 15,
    confirmationsLabel: '15',
    withdrawalConfirmations: null,
    depositMode: 'coming_soon' as const,
    depositNote: 'Not available in this build. Owner decision: only Arbitrum Sepolia is live.',
    withdrawalMode: 'coming_soon' as const,
    withdrawalNote: 'Not available in this build. Owner decision: only Arbitrum Sepolia is live.',
    typicalNetworkFee: fee,
    explorerUrl: 'https://example.invalid',
    rpc: null,
  });
  return {
    generatedAt: NOW,
    environment: {
      chainEnv: 'testnet',
      evmChainId: 421614,
      localDevnet: false,
      realMoneyEnabled: false,
      demoMode: true,
    },
    networks: [
      {
        key: 'arbitrum',
        name: 'Arbitrum',
        testnetName: 'Arbitrum Sepolia',
        chainId: 421614,
        status: 'live',
        health: 'operational',
        healthLabel: 'Operational',
        usdtStandard: 'Test USDT (Arbitrum Sepolia)',
        tokenLabel: 'Test USDT',
        tokenAddress: ADDR,
        tokenExplorerUrl: null,
        depositConfirmations: 20,
        confirmationsLabel: '20',
        withdrawalConfirmations: 20,
        depositMode: 'live',
        depositNote: 'The deposit watcher scans test-USDT Transfer logs.',
        withdrawalMode: 'demo_simulation',
        withdrawalNote: 'The testnet broadcaster is off.',
        typicalNetworkFee: '0.08',
        explorerUrl: 'https://sepolia.arbiscan.io',
        rpc: rpc(),
      },
      coming('bnb', 'BNB Chain', 'BSC Testnet', 97, 'USDT (BEP-20)', '0.12'),
      coming('polygon', 'Polygon', 'Polygon Amoy', 80002, 'USDT (PoS)', '0.02'),
      coming('ethereum', 'Ethereum', 'Sepolia', 11155111, 'USDT (ERC-20)', '2.40'),
      coming('solana', 'Solana', 'Solana Devnet', 0, 'USDT (SPL)', '0.01'),
    ],
    limits: [
      { key: 'minDeposit', label: 'Minimum deposit', value: '10.00 USDT' },
      { key: 'platformFee', label: 'Platform withdrawal fee', value: '0.00 USDT' },
    ],
    flags: [
      { key: 'deposits.enabled', label: 'Deposits', enabled: true },
      { key: 'withdrawals.enabled', label: 'Withdrawals', enabled: false },
    ],
    configurationNote: 'Network settings are deployment configuration, not data in this console.',
    recentChanges: [],
    isDemo: true,
    ...over,
  };
};

const contracts = (
  over: Partial<ChainContractsResponse['contracts'][number]> = {},
): ChainContractsResponse => ({
  generatedAt: NOW,
  chain: { chainId: 421614, name: 'Arbitrum Sepolia' },
  contracts: [
    {
      key: 'global_pool_rounds',
      name: 'GlobalPoolRounds',
      version: '0.1.0',
      summary: 'Public, append-only registry of every Global Pool draw.',
      deployment: 'not_deployed',
      deploymentLabel: 'Not deployed on a public testnet in this build',
      address: null,
      explorerUrl: null,
      chainId: 421614,
      audit: 'unaudited',
      mirror: { enabled: false, randomnessProvider: 'mock' },
      onchain: null,
      onchainNote: null,
      lastEvent: null,
      ...over,
    },
  ],
  vrf: {
    provider: 'mock',
    version: 'Chainlink VRF v2.5 (subscription)',
    note: 'Values below are read-only.',
    settings: [
      {
        key: 'coordinator',
        label: 'VRF coordinator',
        configured: null,
        onchain: null,
        matches: null,
        note: 'Pinned in the contract by lockCoordinator().',
      },
      {
        key: 'callbackGasLimit',
        label: 'Callback gas limit',
        configured: '500000',
        onchain: '500000',
        matches: true,
      },
      {
        key: 'keyHash',
        label: 'Key hash (gas lane)',
        configured: `0x${'aa'.repeat(32)}`,
        onchain: `0x${'bb'.repeat(32)}`,
        matches: false,
      },
    ],
  },
  functions: [
    {
      fn: 'pause() · unpause()',
      who: 'PAUSER_ROLE',
      approval: 'Request a pause in Policy & breaker (four-eyes)',
      console: 'request',
      consoleLabel: 'Request only',
    },
    {
      fn: 'setWinner() · editResult()',
      who: 'Nobody',
      approval: 'Not present in the contract code',
      console: 'does_not_exist',
      consoleLabel: 'Does not exist',
    },
  ],
  abi: {
    package: '@gp/contracts',
    version: '0.1.0',
    functions: 55,
    events: 14,
    errors: 30,
    sha256: 'f'.repeat(64),
  },
  breaker: { entriesEnabled: true, decideAt: '/admin/pool/policy' },
  cannot: ['Set, edit or re-request a random word', 'Read, enter or export a signer private key'],
  isDemo: true,
});

const addressEntry = (
  over: Partial<ChainAddressesResponse['entries'][number]> = {},
): ChainAddressesResponse['entries'][number] => ({
  key: 'test_usdt',
  label: 'Test USDT token',
  description: 'Test token for deposits and withdrawals',
  type: 'token',
  network: 'arbitrum',
  address: ADDR,
  configKey: 'TEST_USDT_ADDRESS_ARBITRUM_SEPOLIA',
  configured: true,
  explorerUrl: `https://sepolia.arbiscan.io/address/${ADDR}`,
  verification: {
    state: 'verified',
    detail: 'Contract code present at block 274121406.',
    block: '274121406',
    checkedAt: NOW,
    nativeBalance: null,
    usdtBalance: null,
  },
  pendingProposal: null,
  ...over,
});
const addresses = (over: Partial<ChainAddressesResponse> = {}): ChainAddressesResponse => ({
  generatedAt: NOW,
  entries: [
    addressEntry(),
    addressEntry({
      key: 'signer_hot_wallet',
      label: 'Withdrawal hot wallet',
      type: 'signer',
      configKey: 'WITHDRAWAL_SIGNER_PRIVATE_KEY (address derived; key never shown)',
      verification: {
        state: 'verified',
        detail: 'Externally owned account (no contract code) · balances read at block 274121406.',
        block: '274121406',
        checkedAt: NOW,
        nativeBalance: '0.5',
        usdtBalance: '1250.5',
      },
    }),
    addressEntry({
      key: 'pool_contract',
      label: 'GlobalPoolRounds',
      type: 'contract',
      address: null,
      configured: false,
      explorerUrl: null,
      configKey: 'POOL_CONTRACT_ADDRESS',
      verification: {
        state: 'not_configured',
        detail: 'Not configured in this environment.',
        block: null,
        checkedAt: null,
        nativeBalance: null,
        usdtBalance: null,
      },
    }),
  ],
  rpc: rpc(),
  verifiedCount: 2,
  checkedCount: 2,
  proposals: [],
  rules: {
    roles: ['Super Admin', 'Finance', 'Compliance'],
    secondApprover: 'A different person holding a different role',
    reauth: 'reason + 2FA',
    ttlHours: 24,
    takesEffect:
      'Approving only records the decision. The address changes through the normal configuration path — never from this console.',
  },
  you: { canPropose: true, roles: ['finance'] },
  isDemo: true,
  ...over,
});

const tx = (
  over: Partial<ChainTransactionsResponse['items'][number]> = {},
): ChainTransactionsResponse['items'][number] => ({
  id: 'deposit:d1',
  kind: 'deposit',
  ref: 'DP-77412',
  typeLabel: 'Deposit',
  direction: 'in',
  network: 'arbitrum',
  txHash: HASH,
  counterparty: ADDR,
  amount: '1000.00',
  confirmations: { current: 7, required: 20 },
  status: 'pending',
  statusLabel: 'Confirming',
  at: NOW,
  blockNumber: '274121400',
  explorerUrl: `https://sepolia.arbiscan.io/tx/${HASH}`,
  onChain: true,
  isDemo: false,
  ...over,
});
const transactions = (
  items: ChainTransactionsResponse['items'],
  rpcState = rpc(),
): ChainTransactionsResponse => ({
  items,
  page: 1,
  pageSize: 20,
  total: items.length,
  totalPages: items.length ? 1 : 0,
  summary: {
    inFlight: 2,
    inFlightDeposits: 1,
    inFlightWithdrawals: 1,
    inFlightRoundOps: 0,
    confirmed24h: 8,
    deposits24h: 5,
    withdrawals24h: 3,
    failed24h: 1,
    unsupportedDeposits: 1,
  },
  rpc: rpcState,
  generatedAt: NOW,
});

const events = (items: ChainEventsResponse['items'], rpcState = rpc()): ChainEventsResponse => ({
  items,
  page: 1,
  pageSize: 20,
  total: items.length,
  totalPages: items.length ? 1 : 0,
  counts: {
    all: items.length,
    rounds: 1,
    vrf: 1,
    settlement: 0,
    refunds: 0,
    deposits: 0,
    withdrawals: 0,
  },
  indexer: {
    rpc: rpcState,
    reorgs24h: 0,
    providers: rpcState.configured ? 1 : 0,
    note: 'Events are the platform’s recorded rows mirrored from the chain — not a separate indexer.',
  },
  generatedAt: NOW,
});
const event = (
  over: Partial<ChainEventsResponse['items'][number]> = {},
): ChainEventsResponse['items'][number] => ({
  id: 'round_op:o1',
  name: 'EntriesCommitted',
  category: 'rounds',
  source: 'round_chain_ops',
  summary: 'Round #1247 · commit entries',
  roundNumber: 1247,
  txHash: HASH,
  blockNumber: '274110010',
  at: NOW,
  status: 'confirmed',
  statusLabel: 'Confirmed',
  explorerUrl: null,
  isDemo: true,
  ...over,
});

const health = (over: Partial<ChainHealthResponse> = {}): ChainHealthResponse => ({
  generatedAt: NOW,
  rpc: rpc(),
  rows: [
    {
      key: 'arbitrum',
      name: 'Arbitrum',
      status: 'operational',
      statusLabel: 'Operational',
      headBlock: '274121406',
      indexerLagBlocks: 2,
      rpcLatencyMs: 88,
      providers: 1,
      avgConfirmationSeconds: 25,
      confirmationSample: 14,
      requiredConfirmations: 20,
    },
    ...['bnb', 'polygon', 'ethereum', 'solana'].map((key) => ({
      key,
      name: key,
      status: 'not_enabled' as const,
      statusLabel: 'Not enabled',
      headBlock: null,
      indexerLagBlocks: null,
      rpcLatencyMs: null,
      providers: 0,
      avgConfirmationSeconds: null,
      confirmationSample: 0,
      requiredConfirmations: 12,
    })),
  ],
  components: [
    {
      key: 'chain',
      name: 'Arbitrum Sepolia RPC',
      status: 'operational',
      summary: 'The RPC answers.',
      metrics: {},
    },
  ],
  signers: [
    {
      role: 'signer_operator',
      label: 'Operator signer',
      address: ADDR,
      nextNonce: 12,
      inFlight: 1,
      configured: true,
    },
    {
      role: 'signer_keeper',
      label: 'Keeper signer',
      address: null,
      nextNonce: null,
      inFlight: 0,
      configured: false,
    },
  ],
  throughput: {
    bucketMinutes: 5,
    windowMinutes: 60,
    buckets: Array.from({ length: 12 }, (_, i) => ({
      at: new Date(Date.UTC(2026, 11, 1, 9, i * 5)).toISOString(),
      deposits: i % 3,
      withdrawals: i % 2,
      roundOps: 0,
    })),
    totals: { deposits: 11, withdrawals: 6, roundOps: 0 },
  },
  incidents: { active: [], recent: [] },
  reorgs24h: 0,
  note: 'Health is measured from this API’s own RPC probe. One RPC provider is configured, so there is no cross-check between providers.',
  ...over,
});

const failure = (over: Partial<ChainFailureRow> = {}): ChainFailureRow => ({
  id: 'withdrawal:w1',
  kind: 'withdrawal_stuck',
  ref: 'WD-20918',
  network: 'arbitrum',
  amount: '2399.92',
  reason: 'Queued but not sent yet — usually hot-wallet liquidity or an unreachable RPC',
  attempts: null,
  since: '2026-12-01T09:20:00.000Z',
  status: 'open',
  statusLabel: 'Queued · stuck',
  txHash: null,
  explorerUrl: null,
  isDemo: false,
  retry: { available: true, unavailableBecause: null, pending: null },
  ledgerNote:
    'The amount stays Locked in the player’s ledger until the transfer confirms (then it settles) or fails (then it returns to Available automatically).',
  links: [{ label: 'Withdrawal review', href: '/admin/finance/withdrawals/w1' }],
  ...over,
});
const failures = (
  items: ChainFailureRow[],
  over: Partial<ChainFailuresResponse> = {},
): ChainFailuresResponse => ({
  view: 'needs_action',
  items,
  retryRequests: [],
  page: 1,
  pageSize: 20,
  total: items.length,
  totalPages: items.length ? 1 : 0,
  counts: { needsAction: items.length, systemHandled30d: 3, retryRequests30d: 1 },
  kpis: {
    openCount: items.length,
    systemHandled24h: 2,
    valueAtRisk: '2399.92',
    oldestOpenMinutes: 40,
    slaMinutes: 240,
  },
  rules: {
    stuckAfterMinutes: 10,
    retryNote: 'A retry hands ONE stuck withdrawal back to the existing broadcaster.',
    returnNote:
      'There is no manual return or payout: when a transfer fails, the ledger returns the full amount automatically.',
  },
  broadcaster: { enabled: true, note: 'The testnet withdrawal broadcaster is on.' },
  generatedAt: NOW,
  ...over,
});

const gas = (over: Partial<ChainGasResponse> = {}): ChainGasResponse => ({
  generatedAt: NOW,
  days: 14,
  from: '2026-11-17T10:00:00.000Z',
  to: NOW,
  nativeSymbol: 'ETH',
  totals: {
    txCount: 20,
    pendingOrUnknown: 1,
    gasUsedTotal: '4500000',
    gasUsedAvg: '225000',
    nativeFeeUpperBound: '0.00045',
    reverted: 1,
  },
  purposes: [
    {
      key: 'withdrawal',
      label: 'Withdrawals (hot wallet)',
      txCount: 12,
      gasUsedTotal: '620000',
      gasUsedAvg: '51666',
      feeCapAvgGwei: '0.1',
      nativeFeeUpperBound: '0.000062',
    },
  ],
  steps: [{ key: 'commit', label: 'commit entries', txCount: 2, gasUsedAvg: '410250' }],
  vrf: { draws: 2, requestGasAvg: '151200', callbackGasLimit: 500000 },
  daily: Array.from({ length: 14 }, (_, i) => ({
    date: `2026-11-${String(17 + i).padStart(2, '0')}`,
    withdrawal: i % 4,
    roundOp: i % 2,
    txCount: (i % 4) + (i % 2),
  })),
  players: {
    withdrawals: 12,
    networkFeesCharged: '0.96',
    avgNetworkFee: '0.08',
    platformWithdrawalFees: '0.00',
  },
  network: { key: 'arbitrum', name: 'Arbitrum Sepolia', typicalNetworkFee: '0.08' },
  note: 'The price actually paid per gas is not stored, so the native-token cost shown is an UPPER BOUND. There is no price feed, so nothing is converted to USDT.',
  isDemo: false,
  ...over,
});

// ── render helper ──────────────────────────────────────────────────────────────────────────────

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
  new ApiRequestError(status, '/admin/blockchain/x', 'boom', code, 'req-1', undefined, undefined);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Nothing a screen renders may offer to move funds, return money, edit an address directly or take a key. */
const guard = (html: string) => {
  const t = text(html);
  expect(t).not.toMatch(
    /return to player|pay out now|send funds|transfer funds|create transfer|manual payout|top up from/i,
  );
  expect(t).not.toMatch(/\bVPN\b|bypass/i);
  expect(html).not.toMatch(/<input[^>]+type="password"/);
  expect(html).not.toMatch(/<input[^>]*value="(0x)?[0-9a-fA-F]{64}"/); // no field holds a key-shaped value
  // "edit" of an address is only ever a proposal
  expect(t).not.toMatch(/\bSave address\b|\bUpdate address\b|\bApply change\b/i);
};

// ── pure helpers ───────────────────────────────────────────────────────────────────────────────

describe('formatting (digit strings, never floats)', () => {
  it('groups block numbers and gas without a number round-trip', () => {
    expect(groupDigits('274121406')).toBe('274,121,406');
    expect(groupDigits('123456789012345678901234567890')).toBe(
      '123,456,789,012,345,678,901,234,567,890',
    );
    expect(groupDigits('1234.5')).toBe('1,234.5');
    expect(groupDigits(null)).toBe('—');
    expect(groupDigits('abc')).toBe('abc');
    expect(blockLabel('7')).toBe('#7');
    expect(blockLabel(null)).toBe('—');
  });
  it('counts read correctly for zero, one and many (KPI sub-lines)', () => {
    expect(plural(0, 'deposit')).toBe('0 deposits');
    expect(plural(1, 'deposit')).toBe('1 deposit');
    expect(plural(2, 'withdrawal')).toBe('2 withdrawals');
    expect(plural(1, 'round step')).toBe('1 round step');
    expect(plural(1200, 'round step')).toBe('1,200 round steps');
    expect(plural(2, 'index', 'indices')).toBe('2 indices');
  });
  it('words ages, durations and seconds honestly', () => {
    const now = Date.parse(NOW);
    expect(ageLabel('2026-12-01T09:59:58.000Z', now)).toBe('just now');
    expect(ageLabel('2026-12-01T09:59:30.000Z', now)).toBe('30 s ago');
    expect(ageLabel('2026-12-01T09:55:00.000Z', now)).toBe('5 min ago');
    expect(ageLabel('2026-12-01T07:00:00.000Z', now)).toBe('3 h ago');
    expect(ageLabel('2026-11-26T10:00:00.000Z', now)).toBe('5 d ago');
    expect(ageLabel(null, now)).toBe('—');
    expect(ageLabel('not a date', now)).toBe('—');
    expect(durationLabel(9)).toBe('9 min');
    expect(durationLabel(159)).toBe('2 h 39 min');
    expect(durationLabel(240)).toBe('4 h 00 min');
    expect(durationLabel(null)).toBe('—');
    expect(secondsLabel(25)).toBe('25 s');
    expect(secondsLabel(252)).toBe('4 min 12 s');
  });
  it('shows signed amounts with a sign and no rounding', () => {
    expect(signedAmount({ direction: 'in', amount: '1000' })).toBe('+1,000.00');
    expect(signedAmount({ direction: 'out', amount: '349.92' })).toBe('−349.92');
    expect(signedAmount({ direction: 'neutral', amount: '8420.5' })).toBe('8,420.50');
    expect(signedAmount({ direction: 'in', amount: '0.123456' })).toBe('+0.123456');
    expect(signedAmount({ direction: 'neutral', amount: null })).toBe('—');
  });
  it('confirmations: label + clamped percent (0 when the target is unknown)', () => {
    expect(confirmationsLabel({ current: 7, required: 20 })).toBe('7 / 20');
    expect(confirmationsLabel(null)).toBe('—');
    expect(confirmationsPercent({ current: 7, required: 20 })).toBe(35);
    expect(confirmationsPercent({ current: 25, required: 20 })).toBe(100);
    expect(confirmationsPercent({ current: 3, required: null })).toBe(0);
    expect(shortHex(HASH)).toBe(`${HASH.slice(0, 8)}…${HASH.slice(-6)}`);
    expect(shortHex('0x12')).toBe('0x12');
  });
  it('every enum value of the contract has a label (no raw keys in the UI)', () => {
    for (const k of ['operational', 'degraded', 'outage', 'not_configured', 'not_enabled'] as const)
      expect(RPC_LABEL[k]).toBeTruthy();
    for (const k of ['live', 'demo_simulation', 'paused', 'coming_soon', 'not_configured'] as const)
      expect(MODE_LABEL[k]).toBeTruthy();
    for (const k of [
      'verified',
      'no_code',
      'has_code',
      'unreachable',
      'wrong_chain',
      'not_configured',
      'not_checked',
    ] as const)
      expect(VERIFICATION_LABEL[k]).toBeTruthy();
    for (const k of ['pending', 'approved', 'rejected', 'expired', 'cancelled'] as const)
      expect(CHANGE_STATUS_LABEL[k]).toBeTruthy();
    for (const k of [
      'all',
      'rounds',
      'vrf',
      'settlement',
      'refunds',
      'deposits',
      'withdrawals',
    ] as const)
      expect(EVENT_CATEGORY_LABEL[k]).toBeTruthy();
    for (const k of [
      'withdrawal_stuck',
      'withdrawal_failed',
      'tx_reverted',
      'tx_dropped',
      'round_op_failed',
      'deposit_unsupported',
    ] as const)
      expect(FAILURE_KIND_LABEL[k]).toBeTruthy();
  });
  it('an approved address change is only "applied" once the configuration holds it', () => {
    expect(
      rolloutLabel({ kind: 'address_change', status: 'approved', rollout: 'waiting' }),
    ).toMatch(/nothing changed yet/);
    expect(
      rolloutLabel({ kind: 'address_change', status: 'approved', rollout: 'applied' }),
    ).toMatch(/^Applied/);
    expect(rolloutLabel({ kind: 'address_change', status: 'pending', rollout: null })).toBeNull();
    expect(rolloutLabel({ kind: 'broadcast_retry', status: 'approved', rollout: null })).toBeNull();
  });
});

describe('server-side exports (runner#12): nothing is generated in the browser', () => {
  const src = (f: string) =>
    readFileSync(join(import.meta.dirname, '..', 'src/components/admin/blockchain', f), 'utf8');
  it('the address-book and events screens carry no CSV generator and no local file writer', () => {
    for (const f of ['addresses-page.tsx', 'events-page.tsx', 'format.ts', 'primitives.tsx']) {
      const code = src(f);
      expect(code, f).not.toMatch(/new Blob\(/);
      expect(code, f).not.toMatch(/\bcsvCell\b|\beventsCsv\b|\baddressBookCsv\b|\bdownloadText\b/);
    }
  });
  it('both screens hand the file to the server export (reason + audit), not to a local generator', () => {
    expect(src('addresses-page.tsx')).toMatch(/<ChainExportButton\s+dataset="addresses"/);
    expect(src('events-page.tsx')).toMatch(/<ChainExportButton\s+dataset="events"/);
    expect(src('export-button.tsx')).toMatch(/useChainExport/);
  });
  it('the dialog words what the server really does: a reason, a watermark, a checksum, an audit entry, never a key', () => {
    expect(EXPORT_COPY.addresses.description).toMatch(/PUBLIC addresses/);
    expect(EXPORT_COPY.addresses.description).toMatch(/Never a key or a secret/);
    expect(EXPORT_COPY.addresses.description).toMatch(
      /watermarked, checksummed and written to the audit log/,
    );
    expect(EXPORT_COPY.events.description).toMatch(/up to 10,000 rows/);
    expect(EXPORT_COPY.events.description).toMatch(/filters on this page are not applied/);
    expect([...EVENT_EXPORT_DAYS]).toEqual([1, 7, 30, 90]);
  });
  it('saves the file the API returned, with the API file name and type', () => {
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
    downloadChainExport({
      csv: '# GLOBAL POOL · DEMO\r\nkey,label\r\n',
      fileName: 'blockchain-addresses-2026-12-03.csv',
      contentType: 'text/csv; charset=utf-8',
    });
    expect(a.download).toBe('blockchain-addresses-2026-12-03.csv');
    expect(calls).toEqual(['blob:text/csv; charset=utf-8', 'append', 'click', 'remove']);
    vi.unstubAllGlobals();
  });
  it('the button is offered with reports.export and disabled (with its reason) without it', () => {
    const html = render(<ChainExportButton dataset="addresses" label="Export address book" />);
    expect(text(html)).toMatch(/Export address book/);
    expect(html).not.toMatch(/ disabled=""/);
    session.permissions = ['system.read', 'deposits.read'];
    try {
      const off = render(<ChainExportButton dataset="events" label="Export events (CSV)" />);
      expect(off).toMatch(/ disabled=""/);
      // a VISIBLE sentence (a title is not readable by keyboard or touch users — verify2 truth#7)
      expect(text(off)).toMatch(/Needs the “Export reports” permission/);
      expect(off).not.toMatch(/ title="/);
    } finally {
      session.permissions = ['system.read', 'deposits.read', 'reports.export'];
    }
  });
});

describe('address checks say what they check (truth#15)', () => {
  it('"verified" is never claimed: code present / wallet without code, no bytecode comparison', () => {
    expect(VERIFICATION_LABEL.verified).toBe('Contract code present');
    expect(verificationLabel('verified', 'contract')).toBe('Contract code present');
    expect(verificationLabel('verified', 'token')).toBe('Contract code present');
    expect(verificationLabel('verified', 'signer')).toBe('Wallet (no code)');
    expect(verificationLabel('no_code', 'contract')).toBe('No contract code');
    for (const k of Object.keys(VERIFICATION_LABEL) as (keyof typeof VERIFICATION_LABEL)[])
      expect(verificationLabel(k, 'contract')).not.toMatch(/verified/i);
  });
});

describe('navigation', () => {
  const group = ADMIN_NAV.find((g) => g.key === 'blockchain')!;
  it('the sidebar group is open (not "Soon") and lists the eight screens in order', () => {
    expect(group.planned).toBeUndefined();
    expect(group.children?.map((c) => c.href)).toEqual(BLOCKCHAIN_NAV.map((n) => n.href));
    expect(group.children).toHaveLength(8);
    expect(group.anyOf).toEqual(['system.read', 'deposits.read']);
    for (const c of group.children ?? []) expect(c.anyOf).toEqual(['system.read', 'deposits.read']);
  });
  it('every link resolves to a built page, the section landing page too', () => {
    for (const n of BLOCKCHAIN_NAV) expect(resolves(n.href, { exact: true }), n.href).toBe(true);
    expect(resolves('/admin/blockchain', { exact: true })).toBe(true);
    // the Network health screen links to the public status page and the audit log from B1 — both must be real routes
    expect(resolves('/status', { exact: true })).toBe(true);
    expect(resolves('/admin/audit', { exact: true })).toBe(true);
    expect(resolves('/admin/pool/policy', { exact: true })).toBe(true);
    expect(resolveAdminNav('/admin/blockchain/failed').child?.label).toBe('Failed transactions');
    expect(resolveAdminNav('/admin/blockchain/gas').group?.key).toBe('blockchain');
    expect(adminDestinations().map((d) => d.href)).toContain('/admin/blockchain/addresses');
  });
});

// ── screens ────────────────────────────────────────────────────────────────────────────────────

const SCREENS: [string, React.ReactElement, readonly unknown[]][] = [
  ['B1 networks', <NetworksPage key="n" />, K.networks()],
  ['B2 contracts', <ContractsPage key="c" />, K.contracts()],
  ['B3 addresses', <AddressesPage key="a" />, K.addresses()],
  ['B4 transactions', <TransactionsPage key="t" />, K.transactions({ page: 1, pageSize: 20 })],
  ['B5 events', <EventsPage key="e" />, K.events({ page: 1, pageSize: 20 })],
  ['B6 health', <HealthPage key="h" />, K.health()],
  [
    'B7 failures',
    <FailuresPage key="f" />,
    K.failures({ view: 'needs_action', page: 1, pageSize: 20 }),
  ],
  ['B8 gas', <GasPage key="g" />, K.gas(14)],
];

describe('every screen: loading and failed-query states', () => {
  for (const [name, ui, key] of SCREENS) {
    it(`${name}: skeleton while loading (busy, labelled, no fake numbers)`, () => {
      const html = render(ui);
      expect(html).toMatch(/aria-busy="true"/);
      expect(html).toMatch(/Loading/);
      expect(html).not.toMatch(/DEMO simulation|No transfers|Not deployed/);
      guard(html);
    });
    it(`${name}: a 500 shows an error with Try again — never an empty state`, () => {
      const html = render(ui, { errors: [[key, err(500, 'INTERNAL_ERROR')]] });
      const t = text(html);
      expect(t).toMatch(/Try again/);
      expect(html).toMatch(/role="alert"/);
      expect(t).not.toMatch(/No transfers|Nothing needs attention|No contract events recorded/);
    });
    it(`${name}: a 403 explains the role limit without a retry`, () => {
      const html = render(ui, { errors: [[key, err(403, 'FORBIDDEN')]] });
      expect(text(html)).toMatch(/Your role can’t open this page/);
      expect(text(html)).not.toMatch(/Try again/);
    });
    it(`${name}: offline is worded as offline, not as a broken screen`, () => {
      const html = render(ui, { errors: [[key, new ApiNetworkError('/admin/blockchain/x')]] });
      expect(text(html)).toMatch(/offline|connection|internet|reach/i);
      expect(text(html)).toMatch(/Try again/);
    });
  }
});

describe('B1 supported networks', () => {
  it('Arbitrum Sepolia is live; the other four are "coming soon" with no measurements; real money is shown as off', () => {
    const html = render(<NetworksPage />, { data: [[K.networks(), networks()]] });
    const t = text(html);
    expect(t).toMatch(/Arbitrum Sepolia/);
    expect((t.match(/Coming soon/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(t).toMatch(/Not enabled/);
    expect(t).toMatch(/REAL_MONEY_ENABLED is false/);
    expect(t).toMatch(/Platform withdrawal fee/);
    expect(t).toMatch(/deployment configuration/);
    expect(t).toMatch(/Propose an address change/);
    expect(t).not.toMatch(/Ethereum is congested|INC-0457/); // the Figma incident is not real data
    // runner#14: the token of the testnet is TEST USDT on Arbitrum Sepolia, never the mainnet standard name
    expect(t).toMatch(/Test USDT \(Arbitrum Sepolia\)/);
    expect(t).not.toMatch(/USDT \(Arbitrum One\)|Arbitrum One/);
    expect(t).toMatch(/0\.08 test USDT/);
    guard(html);
  });
  it('without an RPC it says so and does not call anything "live"', () => {
    const n = networks();
    n.networks[0] = {
      ...n.networks[0]!,
      health: 'not_configured',
      healthLabel: 'No RPC configured',
      rpc: NO_RPC,
      depositMode: 'demo_simulation',
      depositNote:
        'No RPC configured: deposits can only be simulated (DEMO), nothing is credited from a chain.',
    };
    const t = text(render(<NetworksPage />, { data: [[K.networks(), n]] }));
    expect(t).toMatch(/No RPC configured/);
    expect(t).toMatch(/nothing is read from a chain here/);
    expect(t).toMatch(/DEMO simulation/);
  });
  it('shows recent change requests with their real status', () => {
    const t = text(
      render(<NetworksPage />, {
        data: [
          [
            K.networks(),
            networks({
              recentChanges: [
                change({ status: 'approved', rollout: 'waiting', decidedBy: 'A. Marin' }),
              ],
            }),
          ],
        ],
      }),
    );
    expect(t).toMatch(/AR-1C62A4/);
    expect(t).toMatch(/Approved/);
    expect(t).toMatch(/waiting for the configuration rollout/);
  });
});

describe('B2 smart contracts', () => {
  it('not deployed: honest copy, UNAUDITED badge, the "does not exist" row and the pause request link only', () => {
    const html = render(<ContractsPage />, { data: [[K.contracts(), contracts()]] });
    const t = text(html);
    expect(t).toMatch(/Not deployed on a public testnet in this build/);
    expect(t).toMatch(/UNAUDITED/);
    expect(t).toMatch(/GlobalPoolRounds/);
    expect(t).toMatch(/v0\.1\.0/);
    expect(t).toMatch(/One contract, no treasury/);
    expect(t).toMatch(/Does not exist/);
    expect(t).toMatch(/Request pause of new entries/);
    expect(t).toMatch(/Differs/);
    expect(t).toMatch(/Matches/);
    expect(html).toMatch(/href="\/admin\/pool\/policy"/);
    guard(html);
  });
  it('deployed and read: chain-derived flags carry their block', () => {
    const c = contracts({
      deployment: 'configured',
      deploymentLabel: 'Deployed · address configured',
      address: ADDR,
      explorerUrl: `https://sepolia.arbiscan.io/address/${ADDR}`,
      mirror: { enabled: true, randomnessProvider: 'chainlink' },
      onchain: {
        readAt: NOW,
        block: '274121406',
        paused: false,
        coordinatorLocked: true,
        coordinatorPinned: true,
        owner: ADDR,
        coordinator: ADDR,
        vrfConfig: null,
      },
    });
    const t = text(render(<ContractsPage />, { data: [[K.contracts(), c]] }));
    expect(t).toMatch(/Paused: no/);
    expect(t).toMatch(/Coordinator locked: yes/);
    expect(t).toMatch(/#274,121,406/);
    expect(t).toMatch(/Read from the contract through the RPC/);
    expect(t).not.toMatch(/Not deployed on a public testnet/);
  });
  it('a configured address with no code or the wrong chain is flagged, not hidden', () => {
    const t = text(
      render(<ContractsPage />, {
        data: [
          [
            K.contracts(),
            contracts({
              deployment: 'wrong_chain',
              deploymentLabel: 'Configured · RPC serves a different chain',
              address: ADDR,
              onchainNote: 'RPC serves chain 1, expected 421614 — refusing to use it',
            }),
          ],
        ],
      }),
    );
    expect(t).toMatch(/RPC serves a different chain/);
    expect(t).toMatch(/refusing to use it/);
  });
});

describe('B3 contract addresses', () => {
  it('lists the book read-only, verification per row, balances with their block, never a key', () => {
    const html = render(<AddressesPage />, { data: [[K.addresses(), addresses()]] });
    const t = text(html);
    expect(t).toMatch(/2 of 2 configured addresses show the expected on-chain type/);
    expect(t).toMatch(/This is not a bytecode or ABI comparison/);
    expect(t).toMatch(/Contract code present/);
    expect(t).not.toMatch(/verified on-chain/i);
    expect(t).toMatch(/Not configured/);
    expect(t).toMatch(/0\.5 test ETH · 1250\.5 test USDT at block #274,121,406/);
    expect(t).toMatch(/Export address book/);
    expect(t).toMatch(/Propose address change/);
    expect(t).toMatch(/Keys are never\s+displayed, entered or exported here/);
    expect(t).toMatch(/never from this console/);
    expect(html).not.toMatch(/disabled=""[^>]*>\s*Propose address change/);
    guard(html);
  });
  it('a viewer without a change role can read but not propose', () => {
    const html = render(<AddressesPage />, {
      data: [[K.addresses(), addresses({ you: { canPropose: false, roles: [] } })]],
    });
    expect(text(html)).toMatch(/can’t propose or decide changes/);
    expect(html).toMatch(/disabled=""/);
  });
  it('shows unverified states in words (no RPC, wrong chain, no code)', () => {
    const entries = [
      addressEntry({
        verification: {
          state: 'not_checked',
          detail:
            'No RPC is configured in this environment, so nothing can be read from the chain.',
          block: null,
          checkedAt: null,
          nativeBalance: null,
          usdtBalance: null,
        },
      }),
      addressEntry({
        key: 'pool_contract',
        label: 'GlobalPoolRounds',
        verification: {
          state: 'no_code',
          detail: 'No contract code at this address on chain 421614 (block 5).',
          block: '5',
          checkedAt: NOW,
          nativeBalance: null,
          usdtBalance: null,
        },
      }),
      addressEntry({
        key: 'vrf_coordinator',
        label: 'Coordinator',
        verification: {
          state: 'wrong_chain',
          detail: 'RPC serves chain 1, expected 421614',
          block: null,
          checkedAt: NOW,
          nativeBalance: null,
          usdtBalance: null,
        },
      }),
    ];
    const t = text(
      render(<AddressesPage />, {
        data: [
          [K.addresses(), addresses({ entries, verifiedCount: 0, checkedCount: 3, rpc: NO_RPC })],
        ],
      }),
    );
    expect(t).toMatch(/Not checked/);
    expect(t).toMatch(/No contract code/);
    expect(t).toMatch(/Wrong chain/);
    expect(t).toMatch(/0 of 3 configured addresses show the expected on-chain type/);
  });
  it('shows pending / approved / declined proposals with the right actions', () => {
    const proposals = [
      change(),
      change({
        id: 'c2',
        ref: 'AR-2',
        status: 'approved',
        rollout: 'waiting',
        canDecide: false,
        cannotDecideBecause: 'This request is approved.',
        decidedBy: 'A. Marin',
        decisionReason: 'Verified against the deployment record',
        decidedAt: NOW,
      }),
      change({
        id: 'c3',
        ref: 'AR-3',
        status: 'rejected',
        canDecide: false,
        cannotDecideBecause: 'This request is rejected.',
        decidedBy: 'K. Osei',
        decisionReason: 'Not the agreed rotation window',
        decidedAt: NOW,
      }),
    ];
    const t = text(
      render(<AddressesPage />, { data: [[K.addresses(), addresses({ proposals })]] }),
    );
    expect(t).toMatch(/Approve — record decision/);
    expect(t).toMatch(/Decline/);
    expect(t).toMatch(/Approved — waiting for the configuration rollout \(nothing changed yet\)/);
    expect(t).toMatch(/Declined by K\. Osei/);
  });
});

describe('four-eyes change request cards', () => {
  it('the second approver sees Approve / Decline; the requester sees Withdraw and why they cannot approve', () => {
    const canDecide = text(render(<ChangeRequestCard row={change()} />));
    expect(canDecide).toMatch(/Approve — record decision/);
    expect(canDecide).not.toMatch(/Withdraw my request/);
    const mine = text(
      render(
        <ChangeRequestCard
          row={change({
            requestedByMe: true,
            canDecide: false,
            cannotDecideBecause: 'You requested this change, so you can’t approve it.',
          })}
        />,
      ),
    );
    expect(mine).toMatch(/Withdraw my request/);
    expect(mine).toMatch(/you can’t approve it/);
    expect(mine).not.toMatch(/Approve — record decision/);
  });
  it('a same-role or viewer admin sees the reason, not a button', () => {
    const t = text(
      render(
        <ChangeRequestCard
          row={change({
            canDecide: false,
            cannotDecideBecause:
              'Dual control: the second approver must hold a different role than the requester.',
          })}
        />,
      ),
    );
    expect(t).toMatch(/Dual control/);
    expect(t).not.toMatch(/Approve —/);
  });
  it('an approved address change says nothing changed; an applied one says the configuration holds it', () => {
    const waiting = text(
      render(
        <ChangeRequestCard
          row={change({ status: 'approved', rollout: 'waiting', canDecide: false })}
        />,
      ),
    );
    expect(waiting).toMatch(/nothing changed yet/);
    const applied = text(
      render(
        <ChangeRequestCard
          row={change({ status: 'approved', rollout: 'applied', canDecide: false })}
        />,
      ),
    );
    expect(applied).toMatch(/Applied — the configuration holds this address/);
  });
  it('a retry request shows what the broadcaster did after approval', () => {
    const t = text(
      render(
        <ChangeRequestCard
          row={change({
            kind: 'broadcast_retry',
            title: 'Retry broadcast · WD-20918 · 2,399.92 USDT',
            status: 'approved',
            canDecide: false,
            target: { key: 'w1', label: 'WD-20918', from: null, to: null, configKey: null },
            execution: {
              at: NOW,
              outcome: 'sent',
              detail: 'The broadcaster signed and sent the transfer; the tracker confirms it.',
            },
          })}
        />,
      ),
    );
    expect(t).toMatch(/Broadcaster · sent/);
    expect(t).toMatch(/signed and sent the transfer/);
    expect(t).not.toMatch(/Configuration slot/);
  });
  it('expired and withdrawn requests carry no actions', () => {
    for (const status of ['expired', 'cancelled'] as const) {
      const t = text(render(<ChangeRequestCard row={change({ status, canDecide: false })} />));
      expect(t).toMatch(CHANGE_STATUS_LABEL[status]);
      expect(t).not.toMatch(/Approve —|Decline|Withdraw my request/);
    }
  });
  it('summary list handles empty and populated', () => {
    expect(text(render(<ChangeRequestSummary rows={[]} empty="Nothing requested." />))).toMatch(
      /Nothing requested\./,
    );
    expect(text(render(<ChangeRequestSummary rows={[change()]} empty="x" />))).toMatch(/AR-1C62A4/);
  });
});

describe('B4 transaction monitoring', () => {
  const key = (over = {}) => K.transactions({ page: 1, pageSize: 20, ...over });
  it('rows: direction, signed amount, confirmations, status; DEMO rows are badged and have no explorer link', () => {
    const items = [
      tx(),
      tx({
        id: 'withdrawal:w1',
        kind: 'withdrawal',
        ref: 'WD-20941',
        typeLabel: 'Withdrawal',
        direction: 'out',
        amount: '349.92',
        confirmations: null,
        status: 'confirmed',
        statusLabel: 'Completed',
      }),
      tx({
        id: 'deposit:d9',
        ref: 'DP-77416',
        isDemo: true,
        onChain: false,
        explorerUrl: null,
        status: 'confirmed',
        statusLabel: 'Credited',
        confirmations: { current: 20, required: 20 },
      }),
      tx({
        id: 'deposit:d10',
        ref: 'DP-77418',
        status: 'failed',
        statusLabel: 'Not credited · unsupported',
        confirmations: { current: 12, required: 20 },
      }),
    ];
    const html = render(<TransactionsPage />, { data: [[key(), transactions(items)]] });
    const t = text(html);
    expect(t).toMatch(/DP-77412/);
    expect(t).toMatch(/\+1,000\.00/);
    expect(t).toMatch(/−349\.92/);
    expect(t).toMatch(/7 \/ 20/);
    expect(t).toMatch(/Not credited · unsupported/);
    expect(t).toMatch(/DEMO/);
    expect(t).toMatch(/4 transfers match/);
    expect(t).toMatch(/In flight now/);
    expect(t).toMatch(/KPIs count on-chain transfers only/);
    expect(html).toMatch(/role="progressbar"/);
    expect(t).toMatch(/Read from the RPC · head block #274,121,406/);
    expect(t).toMatch(/Amount \(test USDT\)/); // truth#28: test USDT on Arbitrum Sepolia, not a bare USDT
    expect(t).not.toMatch(/Amount \(USDT\)/);
    guard(html);
  });
  it('empty: says why, never invents a row', () => {
    const t = text(render(<TransactionsPage />, { data: [[key(), transactions([], NO_RPC)]] }));
    expect(t).toMatch(/No transfers match/);
    expect(t).toMatch(/No RPC is configured in this environment/);
    expect(t).not.toMatch(/DP-\d/);
  });
});

describe('B5 blockchain events', () => {
  const key = () => K.events({ page: 1, pageSize: 20 });
  it('rows with decode action; indexer facts are honest (one provider, no cross-check); filters with counts', () => {
    const html = render(<EventsPage />, {
      data: [
        [
          key(),
          events([
            event(),
            event({
              id: 'randomness:r1',
              name: 'DrawFulfilled',
              category: 'vrf',
              summary: 'Round #1247 · request 9f2c11aa…e71a · 20 confirmations',
            }),
          ]),
        ],
      ],
    });
    const t = text(html);
    expect(t).toMatch(/EntriesCommitted/);
    expect(t).toMatch(/DrawFulfilled/);
    expect(t).toMatch(/Export events \(CSV\)/);
    expect(t).not.toMatch(/Export this page/);
    const at = html.indexOf('Export events');
    const opening = html.slice(
      html.lastIndexOf('<button', at),
      html.indexOf('>', html.lastIndexOf('<button', at)),
    );
    expect(opening).not.toMatch(/ disabled=""/); // the attribute, not the disabled: utility classes
    expect(t).toMatch(/Watcher lag/);
    expect(t).toMatch(/One provider — no cross-check between providers/);
    expect(t).toMatch(/not a separate indexer/);
    expect(t).toMatch(/Refunds &amp; cancels|Refunds & cancels/);
    expect(t).toMatch(/Decode/);
    expect(t).toMatch(/Demo/);
    guard(html);
  });
  it('empty: nothing is invented when no contract or RPC exists', () => {
    const t = text(render(<EventsPage />, { data: [[key(), events([], NO_RPC)]] }));
    expect(t).toMatch(/No contract events recorded/);
    expect(t).toMatch(/nothing is invented/);
    expect(t).toMatch(/No RPC configured/);
  });
});

describe('B6 network health', () => {
  it('operational: measured RPC facts, sample size and the cross-check caveat; others not enabled', () => {
    const html = render(<HealthPage />, { data: [[K.health(), health()]] });
    const t = text(html);
    expect(t).toMatch(/274,121,406/);
    expect(t).toMatch(/88 ms/);
    expect(t).toMatch(/25 s/);
    expect(t).toMatch(/14 tx · 24 h/);
    expect((t.match(/Not enabled/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(t).toMatch(/no cross-check/);
    expect(t).toMatch(/keys are never shown/i);
    expect(t).toMatch(/not configured/);
    expect(t).toMatch(/No incident touching the chain or randomness is open/);
    expect(html).toMatch(/role="img"/);
    expect(t).not.toMatch(/Uptime|99\.\d+%/); // no uptime history is recorded
    guard(html);
  });
  it('degraded with an incident', () => {
    const h = health({
      rpc: rpc({
        status: 'degraded',
        summary: 'The RPC is answering but its latest block is 95 s old.',
        headAgeSeconds: 95,
      }),
      incidents: {
        active: [
          {
            id: 'i1',
            ref: 'INC-0457',
            title: 'Chain RPC lagging',
            status: 'monitoring',
            impact: 'minor',
            startedAt: NOW,
          },
        ],
        recent: [],
      },
    });
    h.rows[0] = { ...h.rows[0]!, status: 'degraded', statusLabel: 'Degraded' };
    const t = text(render(<HealthPage />, { data: [[K.health(), h]] }));
    expect(t).toMatch(/Degraded/);
    expect(t).toMatch(/INC-0457/);
    expect(t).toMatch(/Active incidents/);
  });
  it('no RPC: reported as not configured, not as an outage or as healthy', () => {
    const h = health({ rpc: NO_RPC });
    h.rows[0] = {
      ...h.rows[0]!,
      status: 'not_configured',
      statusLabel: 'No RPC configured',
      headBlock: null,
      indexerLagBlocks: null,
      rpcLatencyMs: null,
      providers: 0,
      avgConfirmationSeconds: null,
      confirmationSample: 0,
    };
    const t = text(render(<HealthPage />, { data: [[K.health(), h]] }));
    expect(t).toMatch(/No RPC configured/);
    expect(t).not.toMatch(/Outage/);
  });
});

describe('B7 failed transactions', () => {
  const key = () => K.failures({ view: 'needs_action', page: 1, pageSize: 20 });
  it('open items: amount, reason, age, status; SLA and the no-manual-return rule are stated', () => {
    const html = render(<FailuresPage />, {
      data: [
        [
          key(),
          failures([
            failure(),
            failure({
              id: 'deposit:d1',
              kind: 'deposit_unsupported',
              ref: 'DP-77416',
              amount: '500',
              reason: 'Transfer was not credited',
              statusLabel: 'Not credited · review',
              retry: {
                available: false,
                unavailableBecause: 'never credited by the console',
                pending: null,
              },
            }),
          ]),
        ],
      ],
    });
    const t = text(html);
    expect(t).toMatch(/WD-20918/);
    expect(t).toMatch(/2,399\.92/);
    expect(t).toMatch(/Queued · stuck/);
    expect(t).toMatch(/Oldest 40 min · target 4 h 00 min/);
    expect(t).toMatch(/no admin can return, redirect or pay out funds/);
    expect(t).toMatch(/There is no manual return or payout/);
    expect(t).toMatch(/Handled by the system · 30 d/);
    // truth#28: chain amounts are TEST USDT on Arbitrum Sepolia — never a bare "USDT" column
    expect(t).toMatch(/Amount \(test USDT\)/);
    expect(t).not.toMatch(/Amount \(USDT\)/);
    expect(t).not.toMatch(/nothing is lost/);
    guard(html);
  });
  it('empty: "Nothing needs attention" with the reason', () => {
    const t = text(
      render(<FailuresPage />, {
        data: [
          [
            key(),
            failures([], {
              kpis: {
                openCount: 0,
                systemHandled24h: 0,
                valueAtRisk: '0.00',
                oldestOpenMinutes: null,
                slaMinutes: 240,
              },
              counts: { needsAction: 0, systemHandled30d: 0, retryRequests30d: 0 },
            }),
          ],
        ],
      }),
    );
    expect(t).toMatch(/Nothing needs attention/);
    expect(t).toMatch(/computed from the platform’s records/);
    expect(t).toMatch(/Nothing is waiting/);
  });
  it('broadcaster off: says so', () => {
    const t = text(
      render(<FailuresPage />, {
        data: [
          [
            key(),
            failures(
              [
                failure({
                  retry: {
                    available: false,
                    unavailableBecause:
                      'The withdrawal broadcaster is switched off in this environment (WITHDRAWAL_BROADCASTER_ENABLED).',
                    pending: null,
                  },
                }),
              ],
              {
                broadcaster: {
                  enabled: false,
                  note: 'The testnet withdrawal broadcaster is off in this environment (WITHDRAWAL_BROADCASTER_ENABLED), so no retry can be run here.',
                },
              },
            ),
          ],
        ],
      }),
    );
    expect(t).toMatch(/broadcaster is off in this environment/);
  });
  it('drawer: retry request only when available; otherwise the reason; a pending request is shown; funds are never moved from here', () => {
    const ok = text(
      render(<FailureDrawer row={failure()} now={Date.parse(NOW)} onRetry={() => undefined} />),
    );
    expect(ok).toMatch(/Request retry/);
    expect(ok).toMatch(/the same amount to the same destination/);
    expect(ok).toMatch(/Funds are|Locked in the player’s ledger/);
    const no = text(
      render(
        <FailureDrawer
          row={failure({
            retry: {
              available: false,
              unavailableBecause: 'Only 3 min old — the broadcaster retries on its own.',
              pending: null,
            },
          })}
          now={Date.parse(NOW)}
          onRetry={() => undefined}
        />,
      ),
    );
    expect(no).not.toMatch(/Request retry/);
    expect(no).toMatch(/retries on its own/);
    const pending = text(
      render(
        <FailureDrawer
          row={failure({
            retry: {
              available: false,
              unavailableBecause: 'A retry request is already waiting for a second admin.',
              pending: change({
                kind: 'broadcast_retry',
                title: 'Retry broadcast · WD-20918',
                target: { key: 'w1', label: 'WD-20918', from: null, to: null, configKey: null },
              }),
            },
          })}
          now={Date.parse(NOW)}
          onRetry={() => undefined}
        />,
      ),
    );
    expect(pending).toMatch(/Retry broadcast · WD-20918/);
    expect(pending).toMatch(/Approve — run broadcaster once/);
    const failed = text(
      render(
        <FailureDrawer
          row={failure({
            kind: 'withdrawal_failed',
            status: 'system_handled',
            statusLabel: 'Failed · funds returned',
            ledgerNote:
              'The full amount went back to the player’s Available balance through a ledger posting; no network fee was charged. Nobody can return or move it from this console.',
            retry: {
              available: false,
              unavailableBecause:
                'The withdrawal already failed and its funds went back to the player’s Available balance.',
              pending: null,
            },
          })}
          now={Date.parse(NOW)}
          onRetry={() => undefined}
        />,
      ),
    );
    expect(failed).toMatch(/Nobody can return or move it from this console/);
    expect(failed).not.toMatch(/Request retry/);
  });
});

describe('B8 gas statistics', () => {
  it('shows gas units exactly, the fee as an upper bound, players’ fees from the ledger, and the no-price-feed caveat', () => {
    const html = render(<GasPage />, { data: [[K.gas(14), gas()]] });
    const t = text(html);
    expect(t).toMatch(/4,500,000/);
    expect(t).toMatch(/Fee upper bound \(test ETH\)/); // testnet native token: never a bare "ETH" (verify3 truth#14)
    expect(t).not.toMatch(/\(ETH\)/);
    expect(t).toMatch(/not the price paid/);
    expect(t).toMatch(/UPPER BOUND/);
    expect(t).toMatch(/no price feed/);
    expect(t).toMatch(/0\.96/);
    expect(t).toMatch(/platform withdrawal fee 0\.00 test USDT/);
    expect(t).toMatch(/1 transaction in this period has no mined receipt yet/);
    expect(t).toMatch(/never come out of the prize pool/);
    expect(t).toMatch(/Last 14 days/);
    expect(html).toMatch(/role="img"/);
    guard(html);
  });
  it('empty period: an explanation, not zero-filled fiction', () => {
    const t = text(
      render(<GasPage />, {
        data: [
          [
            K.gas(14),
            gas({
              purposes: [],
              steps: [],
              totals: {
                txCount: 0,
                pendingOrUnknown: 0,
                gasUsedTotal: '0',
                gasUsedAvg: '0',
                nativeFeeUpperBound: '0',
                reverted: 0,
              },
              daily: [],
            }),
          ],
        ],
      }),
    );
    expect(t).toMatch(/No receipt recorded in this period/);
    expect(t).toMatch(/None were recorded in this environment and period/);
  });
});

// ── regression guards on the source ────────────────────────────────────────────────────────────

describe('dialogs keep what the admin typed (e2e finding)', () => {
  // ReasonDialog resets its form whenever `categories` changes identity; an inline array literal gave the prop a new
  // identity on every render of the parent (clock tick, refetch, request state) and wiped the reason + the 2FA code
  // mid-typing. Playwright caught it on the retry-request dialog — the props must be module-level constants.
  const dir = join(__dirname, '../src/components/admin/blockchain');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tsx'));
  it('no file passes an inline array / object literal as the categories of a ReasonDialog', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, `${f}: inline categories literal`).not.toMatch(/categories=\{\s*[[{]/);
    }
  });
  it('the retry dialog uses a stable module-level list', () => {
    const src = readFileSync(join(dir, 'change-requests.tsx'), 'utf8');
    expect(src).toMatch(/const RETRY_REASON_CATEGORIES = \[/);
    expect(src).toMatch(/categories=\{RETRY_REASON_CATEGORIES\}/);
  });
});

// ── verify3 truth#5 · the list pages and their drawers use QueryView ─────────────────────────────────────────────────────

describe('events, transactions and failures: offline at first load and a failed refresh (verify3 truth#5)', () => {
  /** A query in an arbitrary state: `data` + `error` = a failed background refetch; `paused` = the browser is offline. */
  function renderState(
    ui: React.ReactElement,
    key: readonly unknown[],
    s: { data?: unknown; error?: unknown; paused?: boolean },
  ): string {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
    });
    if (s.data !== undefined) qc.setQueryData(key, s.data);
    const q = qc.getQueryCache().build(qc, { queryKey: key });
    q.setState({
      ...q.state,
      ...(s.error !== undefined ? { status: 'error', error: s.error, errorUpdateCount: 1 } : {}),
      ...(s.data === undefined && s.paused ? { status: 'pending', data: undefined } : {}),
      fetchStatus: s.paused ? 'paused' : 'idle',
    } as never);
    // a first load with nothing cached is PAUSED by TanStack while the browser is offline (that is what `onlineManager` reports)
    const offlineFirstLoad = s.data === undefined && s.paused === true;
    if (offlineFirstLoad) onlineManager.setOnline(false);
    try {
      return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
    } finally {
      if (offlineFirstLoad) onlineManager.setOnline(true);
    }
  }
  const PAGES: [string, React.ReactElement, readonly unknown[], () => unknown, RegExp][] = [
    ['events', <EventsPage key="e" />, K.events({ page: 1, pageSize: 20 }), () => events([event()]), /EntriesCommitted/],
    ['transactions', <TransactionsPage key="t" />, K.transactions({ page: 1, pageSize: 20 }), () => transactions([tx()]), /DP-77412/],
    [
      'failures',
      <FailuresPage key="f" />,
      K.failures({ view: 'needs_action', page: 1, pageSize: 20 }),
      () => failures([failure()]),
      /WD-20918/,
    ],
  ];
  for (const [name, ui, key, data, row] of PAGES) {
    it(`${name}: a first load paused offline says "You are offline" — not a skeleton forever`, () => {
      const out = renderState(ui, key, { paused: true });
      expect(text(out)).toMatch(/You are offline/);
      expect(out).toMatch(/data-testid="offline-panel"/);
      expect(out).not.toMatch(/aria-busy="true"/);
    });
    it(`${name}: a failed refresh keeps the rows on screen under a "Could not refresh" banner (no full error panel)`, () => {
      const out = renderState(ui, key, { data: data(), error: err(500, 'INTERNAL_ERROR') });
      const t = text(out);
      expect(t).toMatch(row);
      expect(out).toMatch(/data-testid="stale-banner"/);
      expect(t).toMatch(/Could not refresh/);
    });
    it(`${name}: a paused refresh keeps the rows and says the figures may be out of date`, () => {
      const out = renderState(ui, key, { data: data(), paused: true });
      expect(text(out)).toMatch(row);
      expect(text(out)).toMatch(/You are offline/);
    });
    it(`${name}: a 403 on a refresh unmounts the rows (a role downgrade leaves no data on screen)`, () => {
      const out = renderState(ui, key, { data: data(), error: err(403, 'FORBIDDEN') });
      expect(text(out)).not.toMatch(row);
      expect(text(out)).toMatch(/Your role can’t open this page/);
    });
  }
  it('the three pages and their drawers no longer hand-roll the isPending / isError chain', () => {
    const dir = join(__dirname, '../src/components/admin/blockchain');
    for (const f of ['events-page.tsx', 'failures-page.tsx', 'transactions-page.tsx']) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).toMatch(/<QueryView/);
      expect(src, f).not.toMatch(/\.isError \|\| !\w+\.data/);
      expect(src, f).not.toMatch(/QueryError/);
    }
  });
});

describe('verify3 power#3 — a chain request whose requester is disabled or lost the role cannot be approved', () => {
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[0]).trim());
  const approveDisabled = (html: string) => /<button[^>]*\sdisabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Approve — record decision/.test(html);
  it('disabled: a notice names it, Approve is disabled, Decline stays', () => {
    const html = render(
      <ChangeRequestCard row={change({ requesterState: 'disabled', requesterNote: 'The admin who asked for this is no longer active.' })} />,
    );
    expect(html).toMatch(/data-requester-state="disabled"/);
    expect(text(html)).toMatch(/Requester disabled/);
    expect(approveDisabled(html)).toBe(true);
    expect(buttons(html).some((b) => /^Decline/.test(b))).toBe(true);
  });
  it('lost_permission: the same, worded for the role', () => {
    const html = render(<ChangeRequestCard row={change({ requesterState: 'lost_permission' })} />);
    expect(text(html)).toMatch(/Requester lost permission/);
    expect(approveDisabled(html)).toBe(true);
  });
  it('active (or an older server that sends no state): no notice and Approve is enabled', () => {
    for (const over of [{}, { requesterState: 'active' as const, requesterNote: null }]) {
      const html = render(<ChangeRequestCard row={change(over)} />);
      expect(html).not.toMatch(/data-requester-state/);
      expect(approveDisabled(html)).toBe(false);
    }
  });
});
