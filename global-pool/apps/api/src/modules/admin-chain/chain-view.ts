/**
 * Pure helpers of the Blockchain admin section (ADM-B1…B8): row mapping, honest status wording, gas aggregation,
 * address-proposal checks and retry eligibility. No I/O — unit-tested in chain-view.spec.ts.
 *
 * Money: decimal strings only (decimal.js via @gp/shared/money); wei / gas are bigint. Nothing here is a float.
 */
import { getAddress, isAddress, zeroAddress } from 'viem';
import { fromBaseUnits, money, roundHalfUp, toUSDTString } from '@gp/shared/money';
import type {
  ChainAddressKey,
  ChainEventCategory,
  ChainEventRow,
  ChainGasPurposeRow,
  ChainTxRow,
} from '@gp/shared/schemas';

import { explorerAddressUrl, explorerTxUrl } from '../blockchain/evm-chain';

/** A queued / broadcast withdrawal that has not moved for this long counts as stuck (the tracker retries every 15 s). */
export const STUCK_AFTER_MINUTES = 10;
/** Operations SLA shown next to the oldest open failure. */
export const FAILURE_SLA_MINUTES = 240;
/** A change / retry request lapses (and changes nothing) after this many hours. */
export const CHANGE_REQUEST_TTL_HOURS = 24;

/** Dual control, as for the circuit breaker: a different person holding a different one of these roles. */
export const CHAIN_CONFIG_ROLES = ['super_admin', 'finance', 'compliance'] as const;
export type ChainConfigRole = (typeof CHAIN_CONFIG_ROLES)[number];
export const CHAIN_CONFIG_ROLE_LABEL: Record<ChainConfigRole, string> = {
  super_admin: 'Super Admin',
  finance: 'Finance',
  compliance: 'Compliance',
};
export const chainConfigRolesOf = (roles: readonly string[]): ChainConfigRole[] =>
  roles.filter((r): r is ChainConfigRole => (CHAIN_CONFIG_ROLES as readonly string[]).includes(r));

export const APPROVAL_ACTION = {
  addressChange: 'chain.address.change',
  broadcastRetry: 'chain.broadcast.retry',
} as const;
/**
 * Approval rows of a broadcast retry use their OWN target type (`chain_withdrawal`): the withdrawals module sweeps and
 * lists approvals of target type `withdrawal` as its four-eyes releases, which a retry request is not. The AUDIT rows of
 * a retry still carry target type `withdrawal`, so they show up in the withdrawal's audit trail in Finance.
 */
export const APPROVAL_TARGET = { config: 'chain_config', withdrawal: 'chain_withdrawal' } as const;
export const AUDIT_TARGET_WITHDRAWAL = 'withdrawal';

// ── numbers ─────────────────────────────────────────────────────────────────────────────────────

/** wei (decimal string) → gwei with at most 4 decimals ("0.02", "34.5"). */
export function weiToGwei(wei: string | bigint | null | undefined): string {
  if (wei === null || wei === undefined || wei === '') return '0';
  return trimDecimal(fromBaseUnits(BigInt(wei), 9).toDecimalPlaces(4).toFixed());
}

/** wei → ETH with at most 8 decimals ("0.00001234"). */
export function weiToEth(wei: bigint): string {
  return trimDecimal(fromBaseUnits(wei, 18).toDecimalPlaces(8).toFixed());
}

/** Drop trailing zeros of a decimal string ("1.2000" → "1.2", "3.000" → "3"). */
export function trimDecimal(v: string): string {
  if (!v.includes('.')) return v;
  return v.replace(/0+$/, '').replace(/\.$/, '');
}

export const parseBig = (v: string | null | undefined): bigint => {
  try {
    return v ? BigInt(v) : 0n;
  } catch {
    return 0n;
  }
};

/** Whole-number average of a bigint total over a count (rounded down); '0' when empty. */
export const avgBig = (total: bigint, n: number): bigint => (n > 0 ? total / BigInt(n) : 0n);

export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
}

// ── transfers (B4) ──────────────────────────────────────────────────────────────────────────────

interface DepositLike {
  id: string;
  number: number;
  txHash: string;
  fromAddress: string | null;
  amount: { toFixed(): string };
  confirmations: number;
  requiredConfirmations: number;
  status: 'detected' | 'confirming' | 'credited' | 'rejected';
  blockNumber: bigint | null;
  detectedAt: Date;
  isDemo: boolean;
}

export function depositRow(d: DepositLike, chainId: number): ChainTxRow {
  const status: ChainTxRow['status'] =
    d.status === 'credited' ? 'confirmed' : d.status === 'rejected' ? 'failed' : 'pending';
  const label =
    d.status === 'credited'
      ? 'Credited'
      : d.status === 'rejected'
        ? 'Not credited · unsupported'
        : d.status === 'detected'
          ? 'Detected'
          : 'Confirming';
  return {
    id: `deposit:${d.id}`,
    kind: 'deposit',
    ref: `DP-${d.number}`,
    typeLabel: 'Deposit',
    direction: 'in',
    network: 'arbitrum',
    txHash: d.txHash,
    counterparty: d.fromAddress,
    amount: d.amount.toFixed(),
    confirmations: { current: d.confirmations, required: d.requiredConfirmations },
    status,
    statusLabel: label,
    at: d.detectedAt.toISOString(),
    blockNumber: d.blockNumber?.toString() ?? null,
    explorerUrl: d.isDemo ? null : explorerTxUrl(chainId, d.txHash),
    onChain: !d.isDemo,
    isDemo: d.isDemo,
  };
}

interface WithdrawalLike {
  id: string;
  number: number;
  toAddress: string;
  netAmount: { toFixed(): string };
  status: string;
  txHash: string | null;
  broadcastAt: Date | null;
  createdAt: Date;
  isDemo: boolean;
}

export function withdrawalRow(w: WithdrawalLike, chainId: number): ChainTxRow {
  const status: ChainTxRow['status'] =
    w.status === 'confirmed' ? 'confirmed' : w.status === 'failed' ? 'failed' : 'pending';
  const label =
    w.status === 'confirmed' ? 'Completed' : w.status === 'failed' ? 'Failed' : 'Broadcasting';
  return {
    id: `withdrawal:${w.id}`,
    kind: 'withdrawal',
    ref: `WD-${w.number}`,
    typeLabel: 'Withdrawal',
    direction: 'out',
    network: 'arbitrum',
    txHash: w.txHash,
    counterparty: w.toAddress,
    amount: w.netAmount.toFixed(),
    confirmations: null,
    status,
    statusLabel: label,
    at: (w.broadcastAt ?? w.createdAt).toISOString(),
    blockNumber: null,
    explorerUrl: w.isDemo || !w.txHash ? null : explorerTxUrl(chainId, w.txHash),
    onChain: !w.isDemo,
    isDemo: w.isDemo,
  };
}

export const ROUND_STEP_LABEL: Record<string, string> = {
  open: 'open round',
  commit: 'commit entries',
  request_draw: 'request draw',
  settle: 'record settlement',
  cancel: 'cancel round',
};

interface RoundOpLike {
  id: string;
  step: string;
  status: 'pending' | 'sent' | 'confirmed' | 'failed';
  txHash: string | null;
  blockNumber: bigint | null;
  createdAt: Date;
  updatedAt: Date;
  round: { number: number; isDemo: boolean };
}

export function roundOpRow(o: RoundOpLike, chainId: number): ChainTxRow {
  const status: ChainTxRow['status'] =
    o.status === 'confirmed' ? 'confirmed' : o.status === 'failed' ? 'failed' : 'pending';
  return {
    id: `round_op:${o.id}`,
    kind: 'round_op',
    ref: `RO-${o.round.number}-${o.step}`,
    typeLabel: `Round #${o.round.number} · ${ROUND_STEP_LABEL[o.step] ?? o.step}`,
    direction: 'neutral',
    network: 'arbitrum',
    txHash: o.txHash,
    counterparty: null,
    amount: null,
    confirmations: null,
    status,
    statusLabel:
      o.status === 'confirmed'
        ? 'Confirmed'
        : o.status === 'failed'
          ? 'Failed'
          : o.status === 'sent'
            ? 'Sent'
            : 'Waiting to send',
    at: o.updatedAt.toISOString(),
    blockNumber: o.blockNumber?.toString() ?? null,
    explorerUrl: o.txHash ? explorerTxUrl(chainId, o.txHash) : null,
    onChain: true,
    isDemo: o.round.isDemo,
  };
}

/** Merge several newest-first lists into one newest-first list (stable by id on equal times). */
export function mergeByTimeDesc<T extends { at: string; id: string }>(lists: T[][]): T[] {
  return lists
    .flat()
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1));
}

// ── contract events (B5) ────────────────────────────────────────────────────────────────────────

export const ROUND_STEP_EVENT: Record<string, { name: string; category: ChainEventCategory }> = {
  open: { name: 'RoundOpened', category: 'rounds' },
  commit: { name: 'EntriesCommitted', category: 'rounds' },
  request_draw: { name: 'DrawRequested', category: 'vrf' },
  settle: { name: 'RoundSettled', category: 'settlement' },
  cancel: { name: 'RoundCancelled', category: 'refunds' },
};

export function eventStatus(
  s: 'pending' | 'sent' | 'confirmed' | 'failed',
): ChainEventRow['status'] {
  return s === 'confirmed' ? 'confirmed' : s === 'failed' ? 'failed' : 'pending';
}
export const EVENT_STATUS_LABEL: Record<ChainEventRow['status'], string> = {
  confirmed: 'Confirmed',
  pending: 'Pending',
  failed: 'Failed',
};

export function eventExplorerUrl(chainId: number, txHash: string | null): string | null {
  return explorerTxUrl(chainId, txHash);
}

// ── gas (B8) ────────────────────────────────────────────────────────────────────────────────────

export interface GasInput {
  purpose: string;
  status: string;
  gasUsed: string | null;
  maxFeePerGas: string;
  minedAt: Date | null;
  createdAt: Date;
  /** Round step for `round_op` transactions. */
  step: string | null;
}

export interface GasAggregate {
  purposes: ChainGasPurposeRow[];
  steps: { key: string; label: string; txCount: number; gasUsedAvg: string }[];
  daily: { date: string; withdrawal: number; roundOp: number; txCount: number }[];
  totals: {
    txCount: number;
    pendingOrUnknown: number;
    gasUsedTotal: bigint;
    nativeFeeWei: bigint;
    reverted: number;
  };
}

export const PURPOSE_LABEL: Record<string, string> = {
  withdrawal: 'Withdrawals (hot wallet)',
  round_op: 'Round mirroring (operator, settler, keeper)',
};

/** Aggregate recorded receipts (`chain_transactions` mined / reverted with `gas_used`). Fee = gas used × signed fee cap. */
export function aggregateGas(rows: readonly GasInput[], from: Date, to: Date): GasAggregate {
  const days = new Map<string, { withdrawal: number; roundOp: number; txCount: number }>();
  for (
    let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    t <= to.getTime();
    t += 86_400_000
  ) {
    days.set(new Date(t).toISOString().slice(0, 10), { withdrawal: 0, roundOp: 0, txCount: 0 });
  }
  const byPurpose = new Map<string, { n: number; gas: bigint; cap: bigint; fee: bigint }>();
  const bySteps = new Map<string, { n: number; gas: bigint }>();
  let totalGas = 0n;
  let totalFee = 0n;
  let counted = 0;
  let unknown = 0;
  let reverted = 0;
  for (const r of rows) {
    if (r.status !== 'mined' && r.status !== 'reverted') {
      unknown++;
      continue;
    }
    if (r.gasUsed === null) {
      unknown++;
      continue;
    }
    const gas = parseBig(r.gasUsed);
    const cap = parseBig(r.maxFeePerGas);
    const fee = gas * cap;
    counted++;
    if (r.status === 'reverted') reverted++;
    totalGas += gas;
    totalFee += fee;
    const p = byPurpose.get(r.purpose) ?? { n: 0, gas: 0n, cap: 0n, fee: 0n };
    p.n++;
    p.gas += gas;
    p.cap += cap;
    p.fee += fee;
    byPurpose.set(r.purpose, p);
    if (r.step) {
      const s = bySteps.get(r.step) ?? { n: 0, gas: 0n };
      s.n++;
      s.gas += gas;
      bySteps.set(r.step, s);
    }
    const day = (r.minedAt ?? r.createdAt).toISOString().slice(0, 10);
    const d = days.get(day);
    if (d) {
      d.txCount++;
      if (r.purpose === 'withdrawal') d.withdrawal++;
      else d.roundOp++;
    }
  }
  return {
    purposes: [...byPurpose.entries()]
      .sort((a, b) => (a[1].fee < b[1].fee ? 1 : -1))
      .map(([key, p]) => ({
        key,
        label: PURPOSE_LABEL[key] ?? key,
        txCount: p.n,
        gasUsedTotal: p.gas.toString(),
        gasUsedAvg: avgBig(p.gas, p.n).toString(),
        feeCapAvgGwei: weiToGwei(avgBig(p.cap, p.n)),
        nativeFeeUpperBound: weiToEth(p.fee),
      })),
    steps: [...bySteps.entries()].map(([key, s]) => ({
      key,
      label: ROUND_STEP_LABEL[key] ?? key,
      txCount: s.n,
      gasUsedAvg: avgBig(s.gas, s.n).toString(),
    })),
    daily: [...days.entries()].map(([date, v]) => ({ date, ...v })),
    totals: {
      txCount: counted,
      pendingOrUnknown: unknown,
      gasUsedTotal: totalGas,
      nativeFeeWei: totalFee,
      reverted,
    },
  };
}

// ── address proposals (B3) ──────────────────────────────────────────────────────────────────────

export type ProposalCheck =
  | { ok: true; normalized: string }
  | { ok: false; code: 'invalid' | 'zero' | 'same' | 'duplicate'; message: string };

/** Pre-flight checks of a proposed PUBLIC address (never a key): valid, non-zero, a real change, not another entry's. */
export function checkAddressProposal(input: {
  entryKey: ChainAddressKey;
  newAddress: string;
  currentAddress: string | null;
  otherAddresses: readonly string[];
}): ProposalCheck {
  const raw = input.newAddress.trim();
  if (!isAddress(raw, { strict: false }))
    return {
      ok: false,
      code: 'invalid',
      message: 'Enter a valid EVM address (0x + 40 hex characters).',
    };
  const normalized = getAddress(raw);
  if (normalized === zeroAddress)
    return { ok: false, code: 'zero', message: 'The zero address cannot be used.' };
  if (input.currentAddress && normalized.toLowerCase() === input.currentAddress.toLowerCase())
    return { ok: false, code: 'same', message: 'This is already the configured address.' };
  if (input.otherAddresses.some((a) => a.toLowerCase() === normalized.toLowerCase()))
    return {
      ok: false,
      code: 'duplicate',
      message: 'This address is already used by another entry of the address book.',
    };
  return { ok: true, normalized };
}

/** An approved address change is `applied` once the configuration holds the new address, else it is waiting. */
export function rolloutState(
  approved: boolean,
  currentAddress: string | null,
  newAddress: string | null,
): 'waiting' | 'applied' | null {
  if (!approved || !newAddress) return null;
  return currentAddress && currentAddress.toLowerCase() === newAddress.toLowerCase()
    ? 'applied'
    : 'waiting';
}

// ── failures + retry (B7) ───────────────────────────────────────────────────────────────────────

export interface RetryInput {
  status: string;
  isDemo: boolean;
  network: string;
  /** When the withdrawal last moved (queued: `updatedAt`; broadcast: `broadcastAt`). */
  sinceAt: Date;
}

export function retryEligibility(
  w: RetryInput,
  now: Date,
  broadcasterEnabled: boolean,
): { available: boolean; unavailableBecause: string | null } {
  const no = (unavailableBecause: string) => ({ available: false, unavailableBecause });
  if (w.network !== 'arbitrum')
    return no('Only Arbitrum Sepolia broadcasting exists in this build.');
  if (w.isDemo)
    return no(
      'This is a DEMO withdrawal: no on-chain transfer exists, so there is nothing to send.',
    );
  if (w.status !== 'queued' && w.status !== 'broadcast')
    return no(
      w.status === 'failed'
        ? 'The withdrawal already failed and its funds went back to the player’s Available balance. A new withdrawal is a new request by the player.'
        : `The withdrawal is ${w.status}; there is nothing to retry.`,
    );
  if (!broadcasterEnabled)
    return no(
      'The withdrawal broadcaster is switched off in this environment (WITHDRAWAL_BROADCASTER_ENABLED).',
    );
  const age = minutesBetween(w.sinceAt, now);
  if (age < STUCK_AFTER_MINUTES)
    return no(
      `Only ${age} min old — the broadcaster retries on its own every few seconds. A manual retry opens after ${STUCK_AFTER_MINUTES} min.`,
    );
  return { available: true, unavailableBecause: null };
}

// ── links ───────────────────────────────────────────────────────────────────────────────────────

export { explorerAddressUrl, explorerTxUrl };

// ── players' fees (B8) ──────────────────────────────────────────────────────────────────────────

/** Average of USDT decimal strings, rounded half-up to the 6 decimals a USDT amount can have ('0.00' when empty). */
export function averageUsdt(values: readonly string[]): string {
  if (values.length === 0) return '0.00';
  const total = values.reduce((acc, v) => acc.plus(money(v)), money(0));
  return toUSDTString(roundHalfUp(total.div(values.length), 6));
}

/** Sum of USDT decimal strings as a USDT string. */
export function sumUsdt(values: readonly string[]): string {
  return toUSDTString(values.reduce((acc, v) => acc.plus(money(v)), money(0)));
}
