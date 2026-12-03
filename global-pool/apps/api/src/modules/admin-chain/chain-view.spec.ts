import { describe, expect, it } from 'vitest';

import {
  CHAIN_CONFIG_ROLES,
  STUCK_AFTER_MINUTES,
  aggregateGas,
  averageUsdt,
  avgBig,
  chainConfigRolesOf,
  checkAddressProposal,
  depositRow,
  mergeByTimeDesc,
  minutesBetween,
  retryEligibility,
  sumUsdt,
  rolloutState,
  roundOpRow,
  trimDecimal,
  weiToEth,
  weiToGwei,
  withdrawalRow,
} from './chain-view';

const dec = (v: string) => ({ toFixed: () => v });
const A = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;

describe('number formatting (bigint / decimal, never floats)', () => {
  it('converts wei to gwei and ETH exactly', () => {
    expect(weiToGwei('20000000')).toBe('0.02');
    expect(weiToGwei('34500000000')).toBe('34.5');
    expect(weiToGwei(null)).toBe('0');
    expect(weiToEth(1_234_500_000_000_000n)).toBe('0.0012345');
    expect(weiToEth(0n)).toBe('0');
    // 18 decimals do not lose precision through a float
    expect(weiToEth(123_456_789_012_345_678n)).toBe('0.12345679');
  });
  it('trims trailing zeros only', () => {
    expect(trimDecimal('1.2000')).toBe('1.2');
    expect(trimDecimal('3.000')).toBe('3');
    expect(trimDecimal('100')).toBe('100');
  });
  it('averages bigints without rounding up', () => {
    expect(avgBig(10n, 3)).toBe(3n);
    expect(avgBig(10n, 0)).toBe(0n);
  });
  it('counts whole minutes', () => {
    expect(minutesBetween(new Date('2026-12-01T10:00:00Z'), new Date('2026-12-01T10:09:59Z'))).toBe(
      9,
    );
    expect(minutesBetween(new Date('2026-12-01T10:00:00Z'), new Date('2026-12-01T09:00:00Z'))).toBe(
      0,
    );
  });
});

describe('transfer rows', () => {
  const at = new Date('2026-12-01T09:30:00Z');
  it('maps deposits: credited / confirming / unsupported, DEMO has no explorer link', () => {
    const base = {
      id: 'd1',
      number: 77412,
      txHash: `0x${'ab'.repeat(32)}`,
      fromAddress: A(1),
      amount: dec('1000.00'),
      confirmations: 7,
      requiredConfirmations: 20,
      blockNumber: 12n,
      detectedAt: at,
      isDemo: false,
    };
    const confirming = depositRow({ ...base, status: 'confirming' }, 421614);
    expect(confirming).toMatchObject({
      ref: 'DP-77412',
      direction: 'in',
      status: 'pending',
      statusLabel: 'Confirming',
      confirmations: { current: 7, required: 20 },
      onChain: true,
    });
    expect(confirming.explorerUrl).toBe(`https://sepolia.arbiscan.io/tx/${base.txHash}`);
    expect(depositRow({ ...base, status: 'credited' }, 421614).status).toBe('confirmed');
    expect(depositRow({ ...base, status: 'rejected' }, 421614)).toMatchObject({
      status: 'failed',
      statusLabel: 'Not credited · unsupported',
    });
    const demo = depositRow({ ...base, status: 'credited', isDemo: true }, 421614);
    expect(demo).toMatchObject({ onChain: false, isDemo: true, explorerUrl: null });
    // local devnet: no public explorer
    expect(depositRow({ ...base, status: 'credited' }, 31337).explorerUrl).toBeNull();
  });

  it('maps withdrawals by status and shows the net amount that went on-chain', () => {
    const w = {
      id: 'w1',
      number: 20941,
      toAddress: A(2),
      netAmount: dec('349.92'),
      txHash: `0x${'cd'.repeat(32)}`,
      broadcastAt: at,
      createdAt: new Date('2026-12-01T09:00:00Z'),
      isDemo: false,
    };
    expect(withdrawalRow({ ...w, status: 'broadcast' }, 421614)).toMatchObject({
      ref: 'WD-20941',
      direction: 'out',
      amount: '349.92',
      status: 'pending',
      statusLabel: 'Broadcasting',
      at: at.toISOString(),
    });
    expect(withdrawalRow({ ...w, status: 'confirmed' }, 421614).statusLabel).toBe('Completed');
    expect(withdrawalRow({ ...w, status: 'failed' }, 421614).status).toBe('failed');
    expect(
      withdrawalRow({ ...w, status: 'confirmed', isDemo: true }, 421614).explorerUrl,
    ).toBeNull();
  });

  it('maps round steps with a readable type label', () => {
    const op = roundOpRow(
      {
        id: 'o1',
        step: 'commit',
        status: 'sent',
        txHash: `0x${'ef'.repeat(32)}`,
        blockNumber: null,
        createdAt: at,
        updatedAt: at,
        round: { number: 1248, isDemo: true },
      },
      421614,
    );
    expect(op).toMatchObject({
      ref: 'RO-1248-commit',
      typeLabel: 'Round #1248 · commit entries',
      direction: 'neutral',
      status: 'pending',
      statusLabel: 'Sent',
      isDemo: true,
    });
  });

  it('merges newest first, stable on equal times', () => {
    const rows = mergeByTimeDesc([
      [
        { id: 'a', at: '2026-12-01T10:00:00Z' },
        { id: 'c', at: '2026-12-01T08:00:00Z' },
      ],
      [
        { id: 'b', at: '2026-12-01T09:00:00Z' },
        { id: 'z', at: '2026-12-01T10:00:00Z' },
      ],
    ]);
    expect(rows.map((r) => r.id)).toEqual(['z', 'a', 'b', 'c']);
  });
});

describe('gas aggregation from recorded receipts', () => {
  const day = (d: number, h = 12) => new Date(Date.UTC(2026, 10, d, h));
  const rows = [
    {
      purpose: 'withdrawal',
      status: 'mined',
      gasUsed: '65000',
      maxFeePerGas: '100000000',
      minedAt: day(28),
      createdAt: day(28),
      step: null,
    },
    {
      purpose: 'withdrawal',
      status: 'mined',
      gasUsed: '55000',
      maxFeePerGas: '300000000',
      minedAt: day(28),
      createdAt: day(28),
      step: null,
    },
    {
      purpose: 'round_op',
      status: 'mined',
      gasUsed: '200000',
      maxFeePerGas: '100000000',
      minedAt: day(29),
      createdAt: day(29),
      step: 'commit',
    },
    {
      purpose: 'round_op',
      status: 'reverted',
      gasUsed: '30000',
      maxFeePerGas: '100000000',
      minedAt: day(29),
      createdAt: day(29),
      step: 'settle',
    },
    {
      purpose: 'round_op',
      status: 'broadcast',
      gasUsed: null,
      maxFeePerGas: '100000000',
      minedAt: null,
      createdAt: day(30),
      step: 'request_draw',
    },
    {
      purpose: 'withdrawal',
      status: 'mined',
      gasUsed: null,
      maxFeePerGas: '100000000',
      minedAt: day(30),
      createdAt: day(30),
      step: null,
    },
  ];
  const agg = aggregateGas(rows, day(27, 0), day(30, 18));

  it('totals only mined / reverted receipts that recorded gas used', () => {
    expect(agg.totals.txCount).toBe(4);
    expect(agg.totals.pendingOrUnknown).toBe(2);
    expect(agg.totals.reverted).toBe(1);
    expect(agg.totals.gasUsedTotal).toBe(65_000n + 55_000n + 200_000n + 30_000n);
  });

  it('fee is gas used × the signed fee cap — an upper bound, computed in wei', () => {
    // 65000×1e8 + 55000×3e8 + 200000×1e8 + 30000×1e8 = 6.5e12 + 1.65e13 + 2e13 + 3e12 = 4.6e13 wei
    expect(agg.totals.nativeFeeWei).toBe(46_000_000_000_000n);
    expect(weiToEth(agg.totals.nativeFeeWei)).toBe('0.000046');
    const w = agg.purposes.find((p) => p.key === 'withdrawal')!;
    expect(w).toMatchObject({ txCount: 2, gasUsedAvg: '60000', feeCapAvgGwei: '0.2' });
  });

  it('breaks round steps down and fills every day of the window', () => {
    expect(agg.steps.find((s) => s.key === 'commit')).toMatchObject({
      txCount: 1,
      gasUsedAvg: '200000',
    });
    expect(agg.daily.map((d) => d.date)).toEqual([
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
    expect(agg.daily[1]).toMatchObject({ withdrawal: 2, roundOp: 0, txCount: 2 });
    expect(agg.daily[2]).toMatchObject({ withdrawal: 0, roundOp: 2, txCount: 2 });
  });

  it('is empty-safe', () => {
    const empty = aggregateGas([], day(1, 0), day(3, 0));
    expect(empty.totals.txCount).toBe(0);
    expect(empty.purposes).toEqual([]);
    expect(empty.daily).toHaveLength(3);
  });
});

describe('address proposal checks (public addresses only)', () => {
  const current = A(0xabc);
  const input = (newAddress: string) => ({
    entryKey: 'test_usdt' as const,
    newAddress,
    currentAddress: current,
    otherAddresses: [A(0xdef)],
  });
  it('accepts a valid new address and checksums it', () => {
    const r = checkAddressProposal(input(A(0x123)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.normalized.toLowerCase()).toBe(A(0x123));
  });
  it('refuses garbage, the zero address, no-op changes and addresses used by another entry', () => {
    expect(checkAddressProposal(input('not-an-address'))).toMatchObject({
      ok: false,
      code: 'invalid',
    });
    expect(checkAddressProposal(input('0x1234'))).toMatchObject({ ok: false, code: 'invalid' });
    expect(checkAddressProposal(input(A(0)))).toMatchObject({ ok: false, code: 'zero' });
    expect(checkAddressProposal(input(current.toUpperCase().replace('0X', '0x')))).toMatchObject({
      ok: false,
      code: 'same',
    });
    expect(checkAddressProposal(input(A(0xdef)))).toMatchObject({ ok: false, code: 'duplicate' });
    // a 64-hex private key is not an address
    expect(checkAddressProposal(input(`0x${'11'.repeat(32)}`))).toMatchObject({
      ok: false,
      code: 'invalid',
    });
  });
  it('an approved change is waiting until the configuration holds the new address', () => {
    expect(rolloutState(false, current, A(1))).toBeNull();
    expect(rolloutState(true, current, A(1))).toBe('waiting');
    expect(rolloutState(true, A(1), A(1).toUpperCase().replace('0X', '0x'))).toBe('applied');
    expect(rolloutState(true, null, A(1))).toBe('waiting');
  });
});

describe('broadcast retry eligibility', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const old = new Date(now.getTime() - (STUCK_AFTER_MINUTES + 5) * 60_000);
  const base = { status: 'queued', isDemo: false, network: 'arbitrum', sinceAt: old };
  it('is available only for a stuck, real, queued/broadcast withdrawal with the broadcaster on', () => {
    expect(retryEligibility(base, now, true)).toEqual({
      available: true,
      unavailableBecause: null,
    });
    expect(retryEligibility({ ...base, status: 'broadcast' }, now, true).available).toBe(true);
  });
  it('says why not, honestly', () => {
    expect(retryEligibility({ ...base, isDemo: true }, now, true).unavailableBecause).toMatch(
      /DEMO/,
    );
    expect(retryEligibility({ ...base, network: 'bnb' }, now, true).unavailableBecause).toMatch(
      /Arbitrum Sepolia/,
    );
    expect(retryEligibility(base, now, false).unavailableBecause).toMatch(
      /WITHDRAWAL_BROADCASTER_ENABLED/,
    );
    expect(
      retryEligibility({ ...base, sinceAt: new Date(now.getTime() - 3 * 60_000) }, now, true)
        .unavailableBecause,
    ).toMatch(/3 min old/);
    const failed = retryEligibility({ ...base, status: 'failed' }, now, true);
    expect(failed.available).toBe(false);
    expect(failed.unavailableBecause).toMatch(/went back to the player’s Available balance/);
    expect(
      retryEligibility({ ...base, status: 'confirmed' }, now, true).unavailableBecause,
    ).toMatch(/confirmed/);
  });
});

describe('dual control roles', () => {
  it('only Super Admin, Finance and Compliance take part', () => {
    expect([...CHAIN_CONFIG_ROLES]).toEqual(['super_admin', 'finance', 'compliance']);
    expect(chainConfigRolesOf(['support', 'finance', 'read_only'])).toEqual(['finance']);
    expect(chainConfigRolesOf(['support', 'marketing'])).toEqual([]);
  });
});

describe('players’ network fees (decimal strings, never floats)', () => {
  it('averages with half-up rounding to 6 decimals — a non-terminating average does not throw', () => {
    expect(averageUsdt(['0.08', '0.10', '0.10'])).toBe('0.093333');
    expect(averageUsdt(['0.08', '0.08', '0.09'])).toBe('0.083333');
    expect(averageUsdt(['0.000001', '0.000002'])).toBe('0.000002'); // 0.0000015 rounds half up
    expect(averageUsdt(['0.08'])).toBe('0.08');
    expect(averageUsdt([])).toBe('0.00');
  });
  it('sums exactly', () => {
    expect(sumUsdt(['0.1', '0.2'])).toBe('0.30');
    expect(sumUsdt(['0.08', '0.08', '0.08'])).toBe('0.24');
    expect(sumUsdt([])).toBe('0.00');
  });
});
