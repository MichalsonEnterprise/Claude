import { z } from 'zod';

import { totpCodeSchema } from './auth';
import { evmAddressSchema } from './address';
import { adminReasonSchema } from './admin-ops';
import { idempotencyKeySchema, paginationQuerySchema } from './common';

/**
 * Admin › Blockchain management contracts (ADM-B1…B8, key adm-chain).
 *
 * Everything here is READ-ONLY monitoring of what the platform has recorded about the chain, plus two audited
 * request flows that never act alone: a PROPOSAL to change a contract / token / signer address (four-eyes: a second
 * admin, reason + 2FA from both; approving it records the decision — the address only changes through the normal
 * configuration path, never from the console) and a request to RE-RUN the existing withdrawal broadcaster for ONE
 * stuck withdrawal (same amount, same destination — nothing can be edited). There is no schema for transferring
 * funds, editing a balance or a ledger row, choosing a result or touching signer keys.
 *
 * The backend is never the authority for blockchain balances: values read from the RPC carry their block number and
 * read time; values recorded in the database say so ("mirrored").
 */

// ── requests ────────────────────────────────────────────────────────────────────────────────────

/** Address book entries that can be the target of a change proposal (public addresses only — never keys). */
export const CHAIN_ADDRESS_KEYS = [
  'pool_contract',
  'test_usdt',
  'vrf_coordinator',
  'signer_operator',
  'signer_settler',
  'signer_keeper',
  'signer_hot_wallet',
] as const;
export type ChainAddressKey = (typeof CHAIN_ADDRESS_KEYS)[number];

export const CHAIN_TX_KINDS = ['deposit', 'withdrawal', 'round_op'] as const;
export type ChainTxKind = (typeof CHAIN_TX_KINDS)[number];

export const CHAIN_TX_STATUS_FILTERS = ['pending', 'confirmed', 'failed'] as const;
export type ChainTxStatusFilter = (typeof CHAIN_TX_STATUS_FILTERS)[number];

export const adminChainTransactionsQuerySchema = paginationQuerySchema.extend({
  type: z.enum(CHAIN_TX_KINDS).optional(),
  status: z.enum(CHAIN_TX_STATUS_FILTERS).optional(),
  q: z.string().trim().max(120).optional(),
});
export type AdminChainTransactionsQuery = z.infer<typeof adminChainTransactionsQuerySchema>;

export const CHAIN_EVENT_CATEGORIES = [
  'rounds',
  'vrf',
  'settlement',
  'refunds',
  'deposits',
  'withdrawals',
] as const;
export type ChainEventCategory = (typeof CHAIN_EVENT_CATEGORIES)[number];

export const adminChainEventsQuerySchema = paginationQuerySchema.extend({
  category: z.enum(CHAIN_EVENT_CATEGORIES).optional(),
  q: z.string().trim().max(120).optional(),
});
export type AdminChainEventsQuery = z.infer<typeof adminChainEventsQuerySchema>;

export const CHAIN_FAILURE_VIEWS = ['needs_action', 'system_handled', 'retry_requests'] as const;
export type ChainFailureView = (typeof CHAIN_FAILURE_VIEWS)[number];

export const adminChainFailuresQuerySchema = paginationQuerySchema.extend({
  view: z.enum(CHAIN_FAILURE_VIEWS).default('needs_action'),
  q: z.string().trim().max(120).optional(),
});
export type AdminChainFailuresQuery = z.infer<typeof adminChainFailuresQuerySchema>;

export const adminChainGasQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
});
export type AdminChainGasQuery = z.infer<typeof adminChainGasQuerySchema>;

/** Reason categories offered by the propose-change dialog (a written reason is still required). */
export const CHAIN_CHANGE_REASON_CATEGORIES = [
  'Scheduled key or address rotation',
  'Redeployed contract',
  'Compromised or retired address',
  'Correcting a configuration mistake',
  'Other',
] as const;

/** PROPOSE a change to a configured address. Creates a four-eyes request; nothing changes by itself. */
export const chainAddressChangeRequestSchema = z.object({
  entryKey: z.enum(CHAIN_ADDRESS_KEYS),
  /** The new PUBLIC address (EIP-55 checksum accepted, lowercase accepted). Private keys are never accepted here. */
  newAddress: evmAddressSchema,
  reason: adminReasonSchema,
  reasonCategory: z.string().trim().max(60).optional(),
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ChainAddressChangeRequest = z.infer<typeof chainAddressChangeRequestSchema>;

/** Ask for ONE stuck withdrawal to be handed to the existing broadcaster again (four-eyes). */
export const chainBroadcastRetryRequestSchema = z.object({
  reason: adminReasonSchema,
  reasonCategory: z.string().trim().max(60).optional(),
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ChainBroadcastRetryRequest = z.infer<typeof chainBroadcastRetryRequestSchema>;

/** Second approver: approve or decline a pending change / retry request (own reason + fresh 2FA code). */
export const chainChangeDecisionSchema = z.object({
  decision: z.enum(['approve', 'decline']),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type ChainChangeDecision = z.infer<typeof chainChangeDecisionSchema>;

/** Requester withdraws their own pending request. */
export const chainChangeCancelSchema = z.object({ reason: adminReasonSchema });
export type ChainChangeCancel = z.infer<typeof chainChangeCancelSchema>;

// ── responses (types only; the API validates its inputs, the web mirrors these shapes) ───────────────

export type ChainHealthStatus = 'operational' | 'degraded' | 'outage' | 'not_configured';

/** The RPC state of the configured chain, measured now (public status probe). */
export interface ChainRpcState {
  status: ChainHealthStatus;
  summary: string;
  configured: boolean;
  reachable: boolean;
  /** `eth_chainId` of the RPC when it answered, and the chain this deployment expects (EVM_CHAIN_ID). */
  chainId: number | null;
  expectedChainId: number;
  headBlock: string | null;
  headAgeSeconds: number | null;
  latencyMs: number | null;
  /** Last block the deposit watcher scanned (`chain_cursors`) and how many blocks it is behind the head. */
  watcherBlock: string | null;
  watcherLagBlocks: number | null;
  watcherUpdatedAt: string | null;
  localDevnet: boolean;
  checkedAt: string;
}

export interface ChainEnvironmentInfo {
  chainEnv: 'testnet';
  evmChainId: number;
  localDevnet: boolean;
  realMoneyEnabled: false;
  demoMode: boolean;
}

export type ChainMode = 'live' | 'demo_simulation' | 'paused' | 'coming_soon' | 'not_configured';

export interface ChainNetworkRow {
  key: string;
  name: string;
  testnetName: string;
  chainId: number | null;
  status: 'live' | 'coming_soon';
  health: ChainHealthStatus | 'not_enabled';
  healthLabel: string;
  usdtStandard: string;
  tokenLabel: string;
  tokenAddress: string | null;
  tokenExplorerUrl: string | null;
  depositConfirmations: number;
  confirmationsLabel: string;
  withdrawalConfirmations: number | null;
  depositMode: ChainMode;
  depositNote: string;
  withdrawalMode: ChainMode;
  withdrawalNote: string;
  typicalNetworkFee: string;
  explorerUrl: string;
  rpc: ChainRpcState | null;
}

export interface ChainLimitRow {
  key: string;
  label: string;
  value: string;
}

export interface ChainNetworksResponse {
  generatedAt: string;
  environment: ChainEnvironmentInfo;
  networks: ChainNetworkRow[];
  limits: ChainLimitRow[];
  flags: { key: string; label: string; enabled: boolean }[];
  /** Where these values live: configuration is deployment config, not editable here. */
  configurationNote: string;
  recentChanges: ChainChangeRow[];
  isDemo: boolean;
}

export type ChainDeploymentState =
  'not_deployed' | 'configured' | 'unreachable' | 'wrong_chain' | 'no_code';

export interface ChainContractOnchain {
  readAt: string;
  block: string;
  paused: boolean;
  coordinatorLocked: boolean;
  coordinatorPinned: boolean;
  owner: string | null;
  /** `vrfCoordinator()` as the contract reports it. */
  coordinator: string | null;
  vrfConfig: {
    keyHash: string;
    subscriptionId: string;
    callbackGasLimit: number;
    requestConfirmations: number;
  } | null;
}

export interface ChainContractCard {
  key: 'global_pool_rounds';
  name: string;
  version: string;
  summary: string;
  deployment: ChainDeploymentState;
  deploymentLabel: string;
  address: string | null;
  explorerUrl: string | null;
  chainId: number;
  /** The contract has not been audited; the badge must stay until an audit report exists. */
  audit: 'unaudited';
  mirror: { enabled: boolean; randomnessProvider: 'chainlink' | 'mock' };
  /** Chain-derived values (RPC read now, with their block) — null when nothing could be read. */
  onchain: ChainContractOnchain | null;
  onchainNote: string | null;
  lastEvent: { name: string; at: string; txHash: string | null; roundNumber: number | null } | null;
}

export interface ChainVrfSetting {
  key: string;
  label: string;
  /** Value of the platform configuration (env). */
  configured: string | null;
  /** Value read from the contract when it could be read. */
  onchain: string | null;
  /** null = could not compare. */
  matches: boolean | null;
  note?: string;
}

export interface ChainFunctionRow {
  fn: string;
  who: string;
  approval: string;
  /** What the admin console can do with it. */
  console:
    'request' | 'automatic' | 'not_callable' | 'player_only' | 'not_in_console' | 'does_not_exist';
  consoleLabel: string;
}

export interface ChainContractsResponse {
  generatedAt: string;
  chain: { chainId: number; name: string };
  contracts: ChainContractCard[];
  vrf: {
    provider: 'chainlink' | 'mock';
    version: string;
    settings: ChainVrfSetting[];
    note: string;
  };
  functions: ChainFunctionRow[];
  abi: {
    package: string;
    version: string;
    functions: number;
    events: number;
    errors: number;
    sha256: string;
  };
  breaker: { entriesEnabled: boolean; decideAt: string };
  cannot: string[];
  isDemo: boolean;
}

export type ChainVerificationState =
  | 'verified'
  | 'no_code'
  | 'has_code'
  | 'unreachable'
  | 'wrong_chain'
  | 'not_configured'
  | 'not_checked';

export interface ChainAddressEntry {
  key: ChainAddressKey;
  label: string;
  description: string;
  type: 'contract' | 'token' | 'coordinator' | 'signer';
  network: 'arbitrum';
  address: string | null;
  /** Environment variable (or key slot) the address comes from — the only way it changes. */
  configKey: string;
  configured: boolean;
  explorerUrl: string | null;
  verification: {
    state: ChainVerificationState;
    detail: string;
    block: string | null;
    checkedAt: string | null;
    /** Chain-derived balances read at `block` (decimal strings; native in ETH, token in USDT). */
    nativeBalance: string | null;
    usdtBalance: string | null;
  };
  pendingProposal: ChainChangeRow | null;
}

export interface ChainAddressesResponse {
  generatedAt: string;
  entries: ChainAddressEntry[];
  rpc: ChainRpcState;
  verifiedCount: number;
  checkedCount: number;
  proposals: ChainChangeRow[];
  rules: {
    roles: string[];
    secondApprover: string;
    reauth: string;
    ttlHours: number;
    takesEffect: string;
  };
  /** The calling admin may request / decide (role rule). */
  you: { canPropose: boolean; roles: string[] };
  isDemo: boolean;
}

export type ChainChangeKind = 'address_change' | 'broadcast_retry';
export type ChainChangeStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';

export interface ChainChangeRow {
  id: string;
  ref: string;
  kind: ChainChangeKind;
  status: ChainChangeStatus;
  /** Address changes: an approved change is `waiting` until the configuration holds the new address. */
  rollout: 'waiting' | 'applied' | null;
  title: string;
  target: {
    key: string;
    label: string;
    from: string | null;
    to: string | null;
    configKey: string | null;
  };
  requestedBy: string;
  requestedByMe: boolean;
  reason: string;
  reasonCategory: string | null;
  createdAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  /** Retry requests: what the broadcaster did after the approval. */
  execution: { at: string; outcome: string; detail: string } | null;
  /** The calling admin could decide it now, or why not. */
  canDecide: boolean;
  cannotDecideBecause: string | null;
  /**
   * fx14 (verify3 power#3): is the admin who asked still active and still holding one of the chain-change roles? `disabled` or
   * `lost_permission`: the request can be DECLINED but not approved (409 REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION).
   * Absent on an older server: read it as `active`.
   */
  requesterState?: 'active' | 'disabled' | 'lost_permission';
  requesterNote?: string | null;
}

export interface ChainTxRow {
  id: string;
  kind: ChainTxKind;
  ref: string;
  typeLabel: string;
  direction: 'in' | 'out' | 'neutral';
  network: 'arbitrum';
  txHash: string | null;
  counterparty: string | null;
  amount: string | null;
  confirmations: { current: number; required: number | null } | null;
  status: 'pending' | 'confirmed' | 'failed';
  statusLabel: string;
  at: string;
  blockNumber: string | null;
  explorerUrl: string | null;
  /** false = a DEMO simulation: there is no transaction on any chain. */
  onChain: boolean;
  isDemo: boolean;
}

export interface ChainTransactionsResponse {
  items: ChainTxRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  summary: {
    inFlight: number;
    inFlightDeposits: number;
    inFlightWithdrawals: number;
    inFlightRoundOps: number;
    confirmed24h: number;
    deposits24h: number;
    withdrawals24h: number;
    failed24h: number;
    unsupportedDeposits: number;
  };
  rpc: ChainRpcState;
  generatedAt: string;
}

export interface ChainTxDetail {
  row: ChainTxRow;
  fields: { k: string; v: string; mono?: boolean }[];
  timeline: {
    title: string;
    at: string | null;
    detail?: string;
    tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  }[];
  ledgerNote: string;
  outbox: {
    nonce: number;
    status: string;
    gasLimit: string;
    maxFeePerGasGwei: string;
    gasUsed: string | null;
    broadcastAttempts: number;
    error: string | null;
  } | null;
  links: { label: string; href: string }[];
}

export interface ChainEventRow {
  id: string;
  name: string;
  category: ChainEventCategory;
  source: 'round_chain_ops' | 'randomness_requests' | 'deposits' | 'withdrawals';
  summary: string;
  roundNumber: number | null;
  txHash: string | null;
  blockNumber: string | null;
  at: string;
  status: 'confirmed' | 'pending' | 'failed';
  statusLabel: string;
  explorerUrl: string | null;
  isDemo: boolean;
}

export interface ChainEventsResponse {
  items: ChainEventRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  counts: Record<ChainEventCategory | 'all', number>;
  indexer: {
    rpc: ChainRpcState;
    reorgs24h: number;
    providers: number;
    note: string;
  };
  generatedAt: string;
}

export interface ChainEventDetail {
  row: ChainEventRow;
  fields: { k: string; v: string; mono?: boolean }[];
  note: string;
}

export interface ChainHealthRow {
  key: string;
  name: string;
  status: ChainHealthStatus | 'not_enabled';
  statusLabel: string;
  headBlock: string | null;
  indexerLagBlocks: number | null;
  rpcLatencyMs: number | null;
  providers: number;
  avgConfirmationSeconds: number | null;
  confirmationSample: number;
  requiredConfirmations: number;
}

export interface ChainHealthResponse {
  generatedAt: string;
  rpc: ChainRpcState;
  rows: ChainHealthRow[];
  components: {
    key: string;
    name: string;
    status: string;
    summary: string;
    metrics: Record<string, string | number | boolean | null>;
  }[];
  signers: {
    role: string;
    label: string;
    address: string | null;
    nextNonce: number | null;
    inFlight: number;
    configured: boolean;
  }[];
  throughput: {
    bucketMinutes: number;
    windowMinutes: number;
    buckets: { at: string; deposits: number; withdrawals: number; roundOps: number }[];
    totals: { deposits: number; withdrawals: number; roundOps: number };
  };
  incidents: {
    active: {
      id: string;
      ref: string;
      title: string;
      status: string;
      impact: string;
      startedAt: string;
    }[];
    recent: {
      id: string;
      ref: string;
      title: string;
      status: string;
      impact: string;
      startedAt: string;
      resolvedAt: string | null;
    }[];
  };
  reorgs24h: number;
  note: string;
}

export interface ChainFailureRow {
  id: string;
  kind:
    | 'withdrawal_stuck'
    | 'withdrawal_failed'
    | 'tx_reverted'
    | 'tx_dropped'
    | 'round_op_failed'
    | 'deposit_unsupported';
  ref: string;
  network: 'arbitrum';
  amount: string | null;
  reason: string;
  attempts: number | null;
  since: string;
  status: 'open' | 'system_handled';
  statusLabel: string;
  txHash: string | null;
  explorerUrl: string | null;
  isDemo: boolean;
  retry: {
    available: boolean;
    unavailableBecause: string | null;
    pending: ChainChangeRow | null;
  };
  /** What happened to the player's funds (always through the ledger). */
  ledgerNote: string;
  links: { label: string; href: string }[];
}

export interface ChainFailuresResponse {
  view: ChainFailureView;
  items: ChainFailureRow[];
  retryRequests: ChainChangeRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  counts: { needsAction: number; systemHandled30d: number; retryRequests30d: number };
  kpis: {
    openCount: number;
    systemHandled24h: number;
    valueAtRisk: string;
    oldestOpenMinutes: number | null;
    slaMinutes: number;
  };
  rules: { stuckAfterMinutes: number; retryNote: string; returnNote: string };
  broadcaster: { enabled: boolean; note: string };
  generatedAt: string;
}

export interface ChainGasPurposeRow {
  key: string;
  label: string;
  txCount: number;
  gasUsedTotal: string;
  gasUsedAvg: string;
  feeCapAvgGwei: string;
  /** Upper bound of the native fee: gas used × the fee cap that was signed (the price actually paid is not stored). */
  nativeFeeUpperBound: string;
}

export interface ChainGasResponse {
  generatedAt: string;
  days: number;
  from: string;
  to: string;
  nativeSymbol: string;
  totals: {
    txCount: number;
    pendingOrUnknown: number;
    gasUsedTotal: string;
    gasUsedAvg: string;
    nativeFeeUpperBound: string;
    reverted: number;
  };
  purposes: ChainGasPurposeRow[];
  steps: { key: string; label: string; txCount: number; gasUsedAvg: string }[];
  vrf: { draws: number; requestGasAvg: string | null; callbackGasLimit: number };
  daily: { date: string; withdrawal: number; roundOp: number; txCount: number }[];
  players: {
    withdrawals: number;
    networkFeesCharged: string;
    avgNetworkFee: string;
    platformWithdrawalFees: string;
  };
  network: { key: string; name: string; typicalNetworkFee: string };
  note: string;
  isDemo: boolean;
}

/**
 * POST /admin/blockchain/exports — server-side CSV of the address book or the recorded chain events (fx8, runner#12: these two
 * used to be generated in the browser with no audit row). Same shape as the other wave-3 exports: reason, watermark, SHA-256,
 * audit entry, spreadsheet-formula guard; addresses and event summaries only (never keys, never player data beyond what the
 * Blockchain screens already show).
 */
export const CHAIN_EXPORT_DATASETS = ['addresses', 'events'] as const;
export type ChainExportDataset = (typeof CHAIN_EXPORT_DATASETS)[number];
export const CHAIN_EXPORT_ROW_LIMIT = 10_000;
export const chainExportSchema = z.object({
  dataset: z.enum(CHAIN_EXPORT_DATASETS),
  /** Events only: how many days back (default 7). */
  days: z.coerce.number().int().min(1).max(90).optional(),
  reason: adminReasonSchema,
});
export type ChainExportInput = z.infer<typeof chainExportSchema>;

export interface ChainExportResult {
  fileName: string;
  dataset: ChainExportDataset;
  rows: number;
  bytes: number;
  sha256: string;
  generatedAt: string;
  auditSeq: string;
  contentType: string;
  csv: string;
}
