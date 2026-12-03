/**
 * Pure formatting + wording helpers of the Blockchain admin screens (unit-tested in test/admin-chain.test.tsx).
 * No React, no I/O. Numbers arrive as strings (block numbers, gas, decimal amounts) and are never turned into floats
 * that matter: grouping is done on the digit string.
 */
import type {
  ChainAddressEntry,
  ChainChangeRow,
  ChainEventCategory,
  ChainFailureRow,
  ChainHealthStatus,
  ChainMode,
  ChainTxRow,
} from '@gp/shared/schemas-lite';

import type { Tone } from '@/components/admin-b/primitives';

/** "274121406" → "274,121,406" (digit strings of any length; non-digits pass through). */
export function groupDigits(v: string | number | bigint | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v);
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}

/**
 * Every amount on the chain console is TEST USDT on Arbitrum Sepolia: a bare "USDT" becomes "test USDT" (an amount that
 * already says "test USDT" is left alone), whatever text the API sends (verify2 runner#10).
 */
export function testUsdt(text: string): string {
  return text.replace(/(?<![Tt]est )\bUSDT\b/g, 'test USDT');
}

/**
 * The native gas token of the (testnet-only) chain, said as what it is: "test ETH", never a bare "ETH" next to "test USDT"
 * (verify3 truth#14). An amount that already says "test …" is left alone.
 */
export function testNative(symbol: string): string {
  return /^test /i.test(symbol) ? symbol : `test ${symbol}`;
}

/** "1 deposit" / "2 deposits" — counts in KPI sub-lines must read correctly for 0, 1 and many. */
export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${groupDigits(n)} ${n === 1 ? one : many}`;
}

export const blockLabel = (b: string | null | undefined) => (b ? `#${groupDigits(b)}` : '—');

/** "12 s ago" / "5 min ago" / "2 h ago" / "3 d ago" (UTC clock, injectable `now` for tests). */
export function ageLabel(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** Duration in minutes → "9 min", "2 h 39 min", "1 d 3 h". */
export function durationLabel(min: number | null | undefined): string {
  if (min === null || min === undefined) return '—';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ${String(min % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** Seconds → "25 s", "4 min 12 s". */
export function secondsLabel(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '—';
  if (sec < 60) return `${sec} s`;
  return `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')} s`;
}

export const RPC_LABEL: Record<ChainHealthStatus | 'not_enabled', string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  not_configured: 'No RPC configured',
  not_enabled: 'Not enabled',
};
export const RPC_TONE: Record<ChainHealthStatus | 'not_enabled', Tone> = {
  operational: 'success',
  degraded: 'warning',
  outage: 'danger',
  not_configured: 'neutral',
  not_enabled: 'neutral',
};

export const MODE_LABEL: Record<ChainMode, string> = {
  live: 'Live (testnet)',
  demo_simulation: 'DEMO simulation',
  paused: 'Paused',
  coming_soon: 'Coming soon',
  not_configured: 'Not configured',
};
export const MODE_TONE: Record<ChainMode, Tone> = {
  live: 'success',
  demo_simulation: 'info',
  paused: 'warning',
  coming_soon: 'neutral',
  not_configured: 'neutral',
};

/**
 * The check only reads the code at the address (`eth_getCode`) at one block: a contract entry passes when code is present, a
 * signer when there is none. There is no bytecode-hash or ABI comparison, so nothing here says "verified" (truth#15). The state
 * key `verified` is the API's; its label depends on the entry type — see `verificationLabel`.
 */
export const VERIFICATION_LABEL: Record<ChainAddressEntry['verification']['state'], string> = {
  verified: 'Contract code present',
  no_code: 'No contract code',
  has_code: 'Unexpected code',
  unreachable: 'RPC unreachable',
  wrong_chain: 'Wrong chain',
  not_configured: 'Not configured',
  not_checked: 'Not checked',
};
/** Label of a check result for one address book entry ("Wallet (no code)" for a signer, "Contract code present" otherwise). */
export function verificationLabel(
  state: ChainAddressEntry['verification']['state'],
  type: ChainAddressEntry['type'],
): string {
  if (state === 'verified' && type === 'signer') return 'Wallet (no code)';
  return VERIFICATION_LABEL[state];
}

export const VERIFICATION_TONE: Record<ChainAddressEntry['verification']['state'], Tone> = {
  verified: 'success',
  no_code: 'danger',
  has_code: 'danger',
  unreachable: 'warning',
  wrong_chain: 'danger',
  not_configured: 'neutral',
  not_checked: 'neutral',
};

export const CHANGE_STATUS_LABEL: Record<ChainChangeRow['status'], string> = {
  pending: 'Awaiting 2nd approver',
  approved: 'Approved',
  rejected: 'Declined',
  expired: 'Expired',
  cancelled: 'Withdrawn',
};
export const CHANGE_STATUS_TONE: Record<ChainChangeRow['status'], Tone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
};

/** Wording of an approved address change: it is only "applied" once the configuration holds the new address. */
export function rolloutLabel(
  row: Pick<ChainChangeRow, 'status' | 'rollout' | 'kind'>,
): string | null {
  if (row.kind !== 'address_change' || row.status !== 'approved') return null;
  return row.rollout === 'applied'
    ? 'Applied — the configuration holds this address'
    : 'Approved — waiting for the configuration rollout (nothing changed yet)';
}

export const TX_STATUS_TONE: Record<ChainTxRow['status'], Tone> = {
  pending: 'info',
  confirmed: 'success',
  failed: 'danger',
};

export const EVENT_CATEGORY_LABEL: Record<ChainEventCategory | 'all', string> = {
  all: 'All events',
  rounds: 'Rounds',
  vrf: 'VRF',
  settlement: 'Settlement',
  refunds: 'Refunds & cancels',
  deposits: 'Deposits',
  withdrawals: 'Withdrawals',
};

export const FAILURE_KIND_LABEL: Record<ChainFailureRow['kind'], string> = {
  withdrawal_stuck: 'Withdrawal not confirmed',
  withdrawal_failed: 'Withdrawal failed',
  tx_reverted: 'Transaction reverted',
  tx_dropped: 'Transaction dropped',
  round_op_failed: 'Round step failed',
  deposit_unsupported: 'Deposit not credited',
};

/** Signed-looking amount for a transfer row: deposits "+", withdrawals "−", others plain. */
export function signedAmount(row: Pick<ChainTxRow, 'direction' | 'amount'>): string {
  if (!row.amount) return '—';
  const [i, f = ''] = row.amount.split('.');
  const body = `${groupDigits(i)}.${(f + '00').slice(0, 2)}${f.length > 2 ? f.slice(2).replace(/0+$/, '') : ''}`;
  return row.direction === 'in' ? `+${body}` : row.direction === 'out' ? `−${body}` : body;
}

/** Confirmations "7 / 20" or "—". */
export const confirmationsLabel = (c: ChainTxRow['confirmations']): string =>
  c ? `${c.current} / ${c.required ?? '?'}` : '—';

/** Percentage 0–100 of a confirmations progress (clamped; 0 when the target is unknown). */
export function confirmationsPercent(c: ChainTxRow['confirmations']): number {
  if (!c || !c.required) return 0;
  return Math.max(0, Math.min(100, Math.round((c.current / c.required) * 100)));
}

/** "0x1234…abcd" from a long hex string (keeps 0x + lead, tail). */
export function shortHex(v: string | null | undefined, lead = 8, tail = 6): string {
  if (!v) return '—';
  return v.length <= lead + tail + 1 ? v : `${v.slice(0, lead)}…${v.slice(-tail)}`;
}
