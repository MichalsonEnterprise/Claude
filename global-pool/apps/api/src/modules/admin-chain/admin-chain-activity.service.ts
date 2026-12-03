import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CHAINS } from '@gp/shared/chains';
import { money, toUSDTString } from '@gp/shared/money';
import {
  pageMeta,
  paginate,
  type AdminChainEventsQuery,
  type AdminChainFailuresQuery,
  type AdminChainGasQuery,
  type AdminChainTransactionsQuery,
  type ChainEventDetail,
  type ChainEventRow,
  type ChainEventsResponse,
  type ChainFailureRow,
  type ChainFailuresResponse,
  type ChainGasResponse,
  type ChainTransactionsResponse,
  type ChainTxDetail,
  type ChainTxRow,
} from '@gp/shared/schemas';

import { notFound } from '../../common/errors';
import type { AuthAdmin } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WithdrawalBroadcasterService } from '../withdrawals/withdrawal-broadcaster.service';
import { AdminChainChangesService } from './admin-chain-changes.service';
import { ChainStateService } from './chain-state.service';
import {
  EVENT_STATUS_LABEL,
  FAILURE_SLA_MINUTES,
  ROUND_STEP_EVENT,
  ROUND_STEP_LABEL,
  STUCK_AFTER_MINUTES,
  aggregateGas,
  averageUsdt,
  depositRow,
  eventExplorerUrl,
  eventStatus,
  explorerTxUrl,
  mergeByTimeDesc,
  minutesBetween,
  retryEligibility,
  sumUsdt,
  roundOpRow,
  weiToEth,
  weiToGwei,
  withdrawalRow,
} from './chain-view';

const DAY = 86_400_000;
const chainIdOf = (cfg: AppConfig) => cfg.env.EVM_CHAIN_ID;
const num = (n: bigint | number | null | undefined): string =>
  n === null || n === undefined ? '—' : n.toString();
const d = (v: Date | null | undefined): string | null => (v ? v.toISOString() : null);

/** Name of a ChainTxStatus → label for the outbox panel. */
const tx = (v: string | null | undefined): string => (v ? v : '—');

type Field = { k: string; v: string; mono?: boolean };

/**
 * Activity read side: transfers (B4), contract events (B5), failures (B7) and gas statistics (B8).
 *
 * Every row comes from the platform's own records of what it sent, saw and credited (deposits, withdrawals, the
 * signed-transaction outbox, round mirroring steps, randomness requests). They are MIRRORED from the chain by the
 * watchers and the signer — not an independent indexer — and say so. Nothing here changes a balance or a record.
 */
@Injectable()
export class AdminChainActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly state: ChainStateService,
    private readonly changes: AdminChainChangesService,
    private readonly broadcaster: WithdrawalBroadcasterService,
  ) {}

  // ── B4 transaction monitoring ───────────────────────────────────────────────────────────────

  async transactions(query: AdminChainTransactionsQuery): Promise<ChainTransactionsResponse> {
    const chainId = chainIdOf(this.config);
    const { page, pageSize, type, status } = query;
    const q = query.q?.trim() ?? '';
    const want = (k: 'deposit' | 'withdrawal' | 'round_op') => !type || type === k;
    const take = page * pageSize;

    // ── where clauses (shared by the list and its count)
    const dp = /^dp-?(\d+)$/i.exec(q);
    const wd = /^wd-?(\d+)$/i.exec(q);
    const hexQ = /^0x[0-9a-f]*$/i.test(q) ? q.toLowerCase() : null;
    const noDeposit = Boolean(wd) || (q !== '' && !dp && !hexQ);
    const noWithdrawal = Boolean(dp) || (q !== '' && !wd && !hexQ);

    const depositWhere: Prisma.DepositWhereInput = {
      network: 'arbitrum',
      ...(status === 'pending'
        ? { status: { in: ['detected', 'confirming'] } }
        : status === 'confirmed'
          ? { status: 'credited' }
          : status === 'failed'
            ? { status: 'rejected' }
            : {}),
      ...(dp ? { number: Number(dp[1]) } : {}),
      ...(hexQ
        ? {
            OR: [
              { txHash: { contains: hexQ, mode: 'insensitive' } },
              { fromAddress: { contains: hexQ, mode: 'insensitive' } },
              { toAddress: { contains: hexQ, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const withdrawalWhere: Prisma.WithdrawalWhereInput = {
      network: 'arbitrum',
      txHash: { not: null },
      status:
        status === 'pending'
          ? 'broadcast'
          : status === 'confirmed'
            ? 'confirmed'
            : status === 'failed'
              ? 'failed'
              : { in: ['broadcast', 'confirmed', 'failed'] },
      ...(wd ? { number: Number(wd[1]) } : {}),
      ...(hexQ
        ? {
            OR: [
              { txHash: { contains: hexQ, mode: 'insensitive' } },
              { toAddress: { contains: hexQ, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const roundOpWhere: Prisma.RoundChainOpWhereInput = {
      txHash: hexQ ? { contains: hexQ, mode: 'insensitive' } : { not: null },
      ...(status === 'pending'
        ? { status: { in: ['pending', 'sent'] } }
        : status === 'confirmed'
          ? { status: 'confirmed' }
          : status === 'failed'
            ? { status: 'failed' }
            : {}),
      ...(dp || wd ? { id: '00000000-0000-0000-0000-000000000000' } : {}),
    };
    const skipOps = Boolean(dp || wd) || (q !== '' && !hexQ);

    const [deposits, withdrawals, ops, nDeposits, nWithdrawals, nOps] = await Promise.all([
      want('deposit') && !noDeposit
        ? this.prisma.deposit.findMany({
            where: depositWhere,
            orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
            take,
          })
        : [],
      want('withdrawal') && !noWithdrawal
        ? this.prisma.withdrawal.findMany({
            where: withdrawalWhere,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take,
          })
        : [],
      want('round_op') && !skipOps
        ? this.prisma.roundChainOp.findMany({
            where: roundOpWhere,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take,
            include: { round: { select: { number: true, isDemo: true } } },
          })
        : [],
      want('deposit') && !noDeposit ? this.prisma.deposit.count({ where: depositWhere }) : 0,
      want('withdrawal') && !noWithdrawal
        ? this.prisma.withdrawal.count({ where: withdrawalWhere })
        : 0,
      want('round_op') && !skipOps ? this.prisma.roundChainOp.count({ where: roundOpWhere }) : 0,
    ]);
    const merged = mergeByTimeDesc<ChainTxRow>([
      deposits.map((x) => depositRow(x, chainId)),
      withdrawals.map((x) => withdrawalRow(x, chainId)),
      ops.map((x) => roundOpRow(x, chainId)),
    ]);
    const total = nDeposits + nWithdrawals + nOps;
    const items = merged.slice((page - 1) * pageSize, page * pageSize);

    const since24h = new Date(Date.now() - DAY);
    const [
      inDeposits,
      inWithdrawals,
      inOps,
      confirmedDeposits,
      confirmedWithdrawals,
      confirmedOps,
      failedDeposits24,
      failedWithdrawals,
      failedOps,
      unsupported,
      rpc,
    ] = await Promise.all([
      this.prisma.deposit.count({
        where: { isDemo: false, status: { in: ['detected', 'confirming'] } },
      }),
      this.prisma.withdrawal.count({ where: { isDemo: false, status: 'broadcast' } }),
      this.prisma.roundChainOp.count({
        where: { status: { in: ['pending', 'sent'] }, txHash: { not: null } },
      }),
      this.prisma.deposit.count({
        where: { isDemo: false, status: 'credited', creditedAt: { gte: since24h } },
      }),
      this.prisma.withdrawal.count({
        where: { isDemo: false, status: 'confirmed', confirmedAt: { gte: since24h } },
      }),
      this.prisma.roundChainOp.count({
        where: { status: 'confirmed', updatedAt: { gte: since24h } },
      }),
      this.prisma.deposit.count({
        where: { isDemo: false, status: 'rejected', updatedAt: { gte: since24h } },
      }),
      this.prisma.withdrawal.count({
        where: { isDemo: false, status: 'failed', failedAt: { gte: since24h } },
      }),
      this.prisma.roundChainOp.count({ where: { status: 'failed', updatedAt: { gte: since24h } } }),
      this.prisma.deposit.count({ where: { isDemo: false, status: 'rejected' } }),
      this.state.rpc(),
    ]);
    return {
      ...paginate(items, total, { page, pageSize }),
      summary: {
        inFlight: inDeposits + inWithdrawals + inOps,
        inFlightDeposits: inDeposits,
        inFlightWithdrawals: inWithdrawals,
        inFlightRoundOps: inOps,
        confirmed24h: confirmedDeposits + confirmedWithdrawals + confirmedOps,
        deposits24h: confirmedDeposits,
        withdrawals24h: confirmedWithdrawals,
        failed24h: failedDeposits24 + failedWithdrawals + failedOps,
        unsupportedDeposits: unsupported,
      },
      rpc,
      generatedAt: new Date().toISOString(),
    };
  }

  async transactionDetail(kind: string, id: string): Promise<ChainTxDetail> {
    const chainId = chainIdOf(this.config);
    if (kind === 'deposit') {
      const dep = await this.prisma.deposit.findUnique({
        where: { id },
        include: {
          user: { select: { id: true, publicId: true, handle: true } },
          amlAlerts: { select: { id: true, status: true, riskLevel: true } },
        },
      });
      if (!dep) throw notFound('Deposit');
      const row = depositRow(dep, chainId);
      const held = dep.amlAlerts.find((a) => a.status !== 'resolved' && a.status !== 'dismissed');
      return {
        row,
        fields: [
          { k: 'Reference', v: row.ref, mono: true },
          {
            k: 'Player',
            v: `${dep.user.handle ? `@${dep.user.handle}` : '—'} · ${dep.user.publicId}`,
          },
          { k: 'Amount', v: `${dep.amount.toFixed()} USDT` },
          { k: 'Token amount (raw)', v: dep.amountOnchain.toFixed(), mono: true },
          { k: 'Transaction hash', v: dep.txHash, mono: true },
          { k: 'Log index', v: String(dep.logIndex) },
          { k: 'Block', v: num(dep.blockNumber) },
          { k: 'Block hash', v: dep.blockHash ?? '—', mono: true },
          { k: 'From', v: dep.fromAddress ?? '—', mono: true },
          { k: 'To (deposit address)', v: dep.toAddress, mono: true },
          { k: 'Confirmations', v: `${dep.confirmations} / ${dep.requiredConfirmations}` },
        ],
        timeline: [
          {
            title: 'Transfer detected',
            at: d(dep.detectedAt),
            detail: dep.blockNumber ? `Block ${dep.blockNumber}` : undefined,
            tone: 'info',
          },
          {
            title: `Confirming · ${dep.confirmations} / ${dep.requiredConfirmations}`,
            at: null,
            detail:
              'The watcher re-checks the receipt until the required confirmations are reached; a re-org removes the transfer again.',
            tone: dep.status === 'credited' ? 'success' : 'neutral',
          },
          ...(dep.reorgSeenAtBlock
            ? [
                {
                  title: 'Re-org seen',
                  at: null,
                  detail: `Missing from the canonical chain at head block ${dep.reorgSeenAtBlock}`,
                  tone: 'warning' as const,
                },
              ]
            : []),
          dep.status === 'credited'
            ? { title: 'Credited to Available', at: d(dep.creditedAt), tone: 'success' as const }
            : dep.status === 'rejected'
              ? {
                  title: 'Not credited',
                  at: null,
                  detail: held
                    ? 'Held by an AML screening alert'
                    : 'Unsupported or rejected transfer — never credited',
                  tone: 'danger' as const,
                }
              : {
                  title: 'Credit pending',
                  at: null,
                  detail:
                    'Moves from Pending to Available automatically at the required confirmations',
                  tone: 'neutral' as const,
                },
        ],
        ledgerNote: dep.isDemo
          ? 'DEMO simulation: no transaction exists on any chain. The ledger posting is the same as for a real deposit.'
          : 'The chain is the source of this transfer; the ledger (Pending → Available) is the platform’s record. Credits happen only from observed logs after the required confirmations — an admin cannot add, edit or reverse one.',
        outbox: null,
        links: [
          { label: 'Open the player', href: `/admin/users/${dep.user.id}` },
          { label: 'Deposits (Finance)', href: '/admin/finance/deposits' },
        ],
      };
    }
    if (kind === 'withdrawal') {
      const w = await this.prisma.withdrawal.findUnique({
        where: { id },
        include: {
          user: { select: { id: true, publicId: true, handle: true } },
          events: { orderBy: { createdAt: 'asc' } },
        },
      });
      if (!w) throw notFound('Withdrawal');
      const row = withdrawalRow(w, chainId);
      const ctx = await this.prisma.chainTransaction.findFirst({
        where: { purpose: 'withdrawal', refId: w.id },
        orderBy: { createdAt: 'desc' },
      });
      return {
        row,
        fields: [
          { k: 'Reference', v: row.ref, mono: true },
          { k: 'Player', v: `${w.user.handle ? `@${w.user.handle}` : '—'} · ${w.user.publicId}` },
          { k: 'Requested', v: `${w.amount.toFixed()} USDT` },
          { k: 'Network fee (charged to the player)', v: `${w.networkFee.toFixed()} USDT` },
          { k: 'Sent on-chain', v: `${w.netAmount.toFixed()} USDT` },
          { k: 'Destination', v: w.toAddress, mono: true },
          { k: 'Transaction hash', v: w.txHash ?? '—', mono: true },
          { k: 'Status', v: w.status },
          ...(w.failureReason ? [{ k: 'Failure', v: w.failureReason }] : []),
        ],
        timeline: w.events.map((e) => ({
          title: e.toStatus.replace(/_/g, ' '),
          at: d(e.createdAt),
          detail: e.note ?? undefined,
          tone:
            e.toStatus === 'confirmed'
              ? ('success' as const)
              : e.toStatus === 'failed' || e.toStatus === 'rejected'
                ? ('danger' as const)
                : e.toStatus === 'broadcast'
                  ? ('info' as const)
                  : ('neutral' as const),
        })),
        ledgerNote: w.isDemo
          ? 'DEMO withdrawal: no transaction exists on any chain.'
          : 'The amount and destination come from the stored withdrawal and can never be edited. If the transfer fails, the ledger returns the full amount to the player’s Available balance automatically.',
        outbox: ctx
          ? {
              nonce: ctx.nonce,
              status: tx(ctx.status),
              gasLimit: ctx.gasLimit,
              maxFeePerGasGwei: weiToGwei(ctx.maxFeePerGas),
              gasUsed: ctx.gasUsed,
              broadcastAttempts: ctx.broadcastAttempts,
              error: ctx.error,
            }
          : null,
        links: [
          { label: 'Withdrawal review (Finance)', href: `/admin/finance/withdrawals/${w.id}` },
          { label: 'Open the player', href: `/admin/users/${w.user.id}` },
        ],
      };
    }
    if (kind === 'round_op') {
      const op = await this.prisma.roundChainOp.findUnique({
        where: { id },
        include: {
          round: { select: { number: true, isDemo: true, contractAddress: true } },
          chainTx: true,
        },
      });
      if (!op) throw notFound('Round step');
      const row = roundOpRow(op, chainId);
      return {
        row,
        fields: [
          { k: 'Round', v: `#${op.round.number}` },
          { k: 'Step', v: ROUND_STEP_LABEL[op.step] ?? op.step },
          { k: 'Attempt', v: String(op.attempt) },
          { k: 'Contract', v: op.round.contractAddress ?? '—', mono: true },
          { k: 'Transaction hash', v: op.txHash ?? '—', mono: true },
          { k: 'Block', v: num(op.blockNumber) },
          { k: 'Status', v: op.status },
          ...(op.error ? [{ k: 'Error', v: op.error }] : []),
        ],
        timeline: [
          { title: 'Step created', at: d(op.createdAt), tone: 'neutral' },
          {
            title: `Status · ${op.status}`,
            at: d(op.updatedAt),
            detail: op.error ?? undefined,
            tone:
              op.status === 'confirmed' ? 'success' : op.status === 'failed' ? 'danger' : 'info',
          },
        ],
        ledgerNote:
          'A mirroring step records the round on the GlobalPoolRounds contract. It moves no funds; the chain state decides and each step is idempotent.',
        outbox: op.chainTx
          ? {
              nonce: op.chainTx.nonce,
              status: tx(op.chainTx.status),
              gasLimit: op.chainTx.gasLimit,
              maxFeePerGasGwei: weiToGwei(op.chainTx.maxFeePerGas),
              gasUsed: op.chainTx.gasUsed,
              broadcastAttempts: op.chainTx.broadcastAttempts,
              error: op.chainTx.error,
            }
          : null,
        links: [{ label: 'Historical rounds', href: '/admin/pool/rounds' }],
      };
    }
    throw notFound('Transaction');
  }

  // ── B5 blockchain events ────────────────────────────────────────────────────────────────────

  private opSteps(category: string | undefined): string[] | undefined {
    if (!category) return undefined;
    return Object.entries(ROUND_STEP_EVENT)
      .filter(([, v]) => v.category === category)
      .map(([k]) => k);
  }

  async events(query: AdminChainEventsQuery): Promise<ChainEventsResponse> {
    const chainId = chainIdOf(this.config);
    const { page, pageSize, category } = query;
    const q = query.q?.trim() ?? '';
    const take = page * pageSize;
    const hexQ = /^0x[0-9a-f]*$/i.test(q) ? q.toLowerCase() : null;
    const roundQ = /^#?(\d{1,9})$/.exec(q);
    const nameQ = q && !hexQ && !roundQ ? q.toLowerCase() : null;

    const stepsFor = (cat: string | undefined) => {
      const steps = this.opSteps(cat);
      const byName = nameQ
        ? Object.entries(ROUND_STEP_EVENT)
            .filter(([, v]) => v.name.toLowerCase().includes(nameQ))
            .map(([k]) => k)
        : undefined;
      if (steps && byName) return steps.filter((s) => byName.includes(s));
      return steps ?? byName;
    };
    const opSteps = category === 'deposits' || category === 'withdrawals' ? [] : stepsFor(category);
    const opWhere: Prisma.RoundChainOpWhereInput = {
      txHash: hexQ ? { contains: hexQ, mode: 'insensitive' } : { not: null },
      ...(opSteps ? { step: { in: opSteps as never[] } } : {}),
      ...(roundQ ? { round: { number: Number(roundQ[1]) } } : {}),
    };
    const fulfilled =
      (!category || category === 'vrf') && (!nameQ || 'drawfulfilled'.includes(nameQ));
    const vrfWhere: Prisma.RandomnessRequestWhereInput = {
      provider: 'chainlink_vrf_v2_5',
      status: 'fulfilled',
      fulfillTxHash: hexQ ? { contains: hexQ, mode: 'insensitive' } : { not: null },
      ...(roundQ ? { round: { number: Number(roundQ[1]) } } : {}),
    };
    const transfers =
      (!category || category === 'deposits') && !roundQ && (!nameQ || 'transfer'.includes(nameQ));
    const depWhere: Prisma.DepositWhereInput = {
      isDemo: false,
      network: 'arbitrum',
      status: { not: 'rejected' },
      ...(hexQ ? { txHash: { contains: hexQ, mode: 'insensitive' } } : {}),
    };
    const wdOut =
      (!category || category === 'withdrawals') &&
      !roundQ &&
      (!nameQ || 'transfer'.includes(nameQ));
    const wdWhere: Prisma.WithdrawalWhereInput = {
      isDemo: false,
      network: 'arbitrum',
      status: 'confirmed',
      txHash: hexQ ? { contains: hexQ, mode: 'insensitive' } : { not: null },
    };

    const [ops, vrf, deps, wds, nOps, nVrf, nDeps, nWds] = await Promise.all([
      opSteps && opSteps.length === 0
        ? []
        : this.prisma.roundChainOp.findMany({
            where: opWhere,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take,
            include: { round: { select: { number: true, isDemo: true } } },
          }),
      fulfilled
        ? this.prisma.randomnessRequest.findMany({
            where: vrfWhere,
            orderBy: [{ fulfilledAt: 'desc' }, { id: 'desc' }],
            take,
            include: { round: { select: { number: true, isDemo: true } } },
          })
        : [],
      transfers
        ? this.prisma.deposit.findMany({
            where: depWhere,
            orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
            take,
          })
        : [],
      wdOut
        ? this.prisma.withdrawal.findMany({
            where: wdWhere,
            orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
            take,
          })
        : [],
      opSteps && opSteps.length === 0 ? 0 : this.prisma.roundChainOp.count({ where: opWhere }),
      fulfilled ? this.prisma.randomnessRequest.count({ where: vrfWhere }) : 0,
      transfers ? this.prisma.deposit.count({ where: depWhere }) : 0,
      wdOut ? this.prisma.withdrawal.count({ where: wdWhere }) : 0,
    ]);

    const rows: ChainEventRow[][] = [
      ops.map((o) => {
        const ev = ROUND_STEP_EVENT[o.step] ?? { name: o.step, category: 'rounds' as const };
        const st = eventStatus(o.status);
        return {
          id: `round_op:${o.id}`,
          name: ev.name,
          category: ev.category,
          source: 'round_chain_ops' as const,
          summary: `Round #${o.round.number} · ${ROUND_STEP_LABEL[o.step] ?? o.step}${o.error ? ` · ${o.error}` : ''}`,
          roundNumber: o.round.number,
          txHash: o.txHash,
          blockNumber: o.blockNumber?.toString() ?? null,
          at: o.updatedAt.toISOString(),
          status: st,
          statusLabel: EVENT_STATUS_LABEL[st],
          explorerUrl: eventExplorerUrl(chainId, o.txHash),
          isDemo: o.round.isDemo,
        };
      }),
      vrf.map((r) => ({
        id: `randomness:${r.id}`,
        name: 'DrawFulfilled',
        category: 'vrf' as const,
        source: 'randomness_requests' as const,
        summary: `Round #${r.round.number} · request ${r.requestId.length > 14 ? `${r.requestId.slice(0, 8)}…${r.requestId.slice(-4)}` : r.requestId} · ${r.confirmations ?? '?'} confirmations`,
        roundNumber: r.round.number,
        txHash: r.fulfillTxHash,
        blockNumber: r.blockNumber?.toString() ?? null,
        at: (r.fulfilledAt ?? r.updatedAt).toISOString(),
        status: 'confirmed' as const,
        statusLabel: EVENT_STATUS_LABEL.confirmed,
        explorerUrl: eventExplorerUrl(chainId, r.fulfillTxHash),
        isDemo: r.round.isDemo,
      })),
      deps.map((x) => ({
        id: `deposit:${x.id}`,
        name: 'Transfer',
        category: 'deposits' as const,
        source: 'deposits' as const,
        summary: `Test-USDT into a deposit address · ${x.amount.toFixed()} USDT · DP-${x.number}`,
        roundNumber: null,
        txHash: x.txHash,
        blockNumber: x.blockNumber?.toString() ?? null,
        at: x.detectedAt.toISOString(),
        status: x.status === 'credited' ? ('confirmed' as const) : ('pending' as const),
        statusLabel:
          x.status === 'credited'
            ? 'Credited'
            : `Confirming ${x.confirmations}/${x.requiredConfirmations}`,
        explorerUrl: eventExplorerUrl(chainId, x.txHash),
        isDemo: false,
      })),
      wds.map((x) => ({
        id: `withdrawal:${x.id}`,
        name: 'Transfer',
        category: 'withdrawals' as const,
        source: 'withdrawals' as const,
        summary: `Test-USDT out of the hot wallet · ${x.netAmount.toFixed()} USDT · WD-${x.number}`,
        roundNumber: null,
        txHash: x.txHash,
        blockNumber: null,
        at: (x.confirmedAt ?? x.updatedAt).toISOString(),
        status: 'confirmed' as const,
        statusLabel: 'Settled',
        explorerUrl: eventExplorerUrl(chainId, x.txHash),
        isDemo: false,
      })),
    ];
    const merged = mergeByTimeDesc(rows);
    const total = nOps + nVrf + nDeps + nWds;
    const items = merged.slice((page - 1) * pageSize, page * pageSize);

    // category counts (unfiltered by category, filtered by nothing else) for the chips
    const count = (cat: string) =>
      this.prisma.roundChainOp.count({
        where: { txHash: { not: null }, step: { in: (this.opSteps(cat) ?? []) as never[] } },
      });
    const [
      cRounds,
      cVrfOps,
      cSettle,
      cRefund,
      cVrfFulfilled,
      cDeposits,
      cWithdrawals,
      since,
      reorgs,
    ] = await Promise.all([
      count('rounds'),
      count('vrf'),
      count('settlement'),
      count('refunds'),
      this.prisma.randomnessRequest.count({
        where: {
          provider: 'chainlink_vrf_v2_5',
          status: 'fulfilled',
          fulfillTxHash: { not: null },
        },
      }),
      this.prisma.deposit.count({
        where: { isDemo: false, network: 'arbitrum', status: { not: 'rejected' } },
      }),
      this.prisma.withdrawal.count({
        where: { isDemo: false, network: 'arbitrum', status: 'confirmed', txHash: { not: null } },
      }),
      this.state.rpc(),
      this.prisma.deposit.count({
        where: { reorgSeenAtBlock: { not: null }, updatedAt: { gte: new Date(Date.now() - DAY) } },
      }),
    ]);
    const counts = {
      rounds: cRounds,
      vrf: cVrfOps + cVrfFulfilled,
      settlement: cSettle,
      refunds: cRefund,
      deposits: cDeposits,
      withdrawals: cWithdrawals,
      all: cRounds + cVrfOps + cVrfFulfilled + cSettle + cRefund + cDeposits + cWithdrawals,
    };
    return {
      ...paginate(items, total, { page, pageSize }),
      counts,
      indexer: {
        rpc: since,
        reorgs24h: reorgs,
        providers: since.configured ? 1 : 0,
        note: 'Events are the platform’s recorded rows (round steps with their receipts, fulfilled randomness requests, deposit and withdrawal transfers), mirrored from the chain by the watchers — not a separate indexer. Check the raw log on the explorer; nothing here can be edited, hidden or re-ordered.',
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async eventDetail(id: string): Promise<ChainEventDetail> {
    const [source, uuid] = id.split(':');
    if (!source || !uuid) throw notFound('Event');
    const chainId = chainIdOf(this.config);
    const note =
      'Decoded from the platform’s recorded rows (mirrored from the chain). The console shows the record; it cannot change it. Verify the raw log on the explorer.';
    if (source === 'round_op') {
      const o = await this.prisma.roundChainOp.findUnique({
        where: { id: uuid },
        include: { round: true, chainTx: true },
      });
      if (!o) throw notFound('Event');
      const ev = ROUND_STEP_EVENT[o.step] ?? { name: o.step, category: 'rounds' as const };
      const st = eventStatus(o.status);
      const r = o.round;
      const fields: Field[] = [
        { k: 'roundId', v: String(r.onchainRoundId ?? r.number), mono: true },
        { k: 'contract', v: r.contractAddress ?? '—', mono: true },
      ];
      if (o.step === 'open')
        fields.push(
          { k: 'closesAt', v: r.closesAt.toISOString() },
          { k: 'entryPrice', v: `${r.entryPrice.toFixed()} USDT` },
          { k: 'feePerEntry', v: `${r.platformFeePerEntry.toFixed()} USDT` },
          { k: 'minParticipants', v: String(r.minParticipants) },
          { k: 'minPool', v: `${r.minPool.toFixed()} USDT` },
          { k: 'prizeSplitBps', v: r.prizeSplitBps.join(', '), mono: true },
          { k: 'rulesHash', v: r.rulesHash ?? '—', mono: true },
        );
      if (o.step === 'commit')
        fields.push(
          { k: 'entriesMerkleRoot', v: r.entriesMerkleRoot ?? '—', mono: true },
          { k: 'totalEntries', v: String(r.entriesCount) },
          { k: 'totalParticipants', v: String(r.participantsCount) },
          { k: 'poolAmount', v: `${r.poolAmount.toFixed()} USDT` },
          { k: 'platformFees (not in the pool)', v: `${r.platformFees.toFixed()} USDT` },
          { k: 'thresholdsMet', v: r.thresholdsMet === null ? '—' : String(r.thresholdsMet) },
        );
      if (o.step === 'settle')
        fields.push(
          { k: 'payoutsMerkleRoot', v: r.payoutsMerkleRoot ?? '—', mono: true },
          { k: 'totalPaid', v: `${r.poolAmount.toFixed()} USDT` },
        );
      if (o.step === 'cancel') fields.push({ k: 'reason', v: r.cancelReason ?? '—' });
      fields.push(
        { k: 'onchainStatus (last observed)', v: r.onchainStatus ?? '—' },
        { k: 'transaction', v: o.txHash ?? '—', mono: true },
        { k: 'block', v: num(o.blockNumber) },
        { k: 'attempt', v: String(o.attempt) },
      );
      if (o.error) fields.push({ k: 'error', v: o.error });
      return {
        row: {
          id: `round_op:${o.id}`,
          name: ev.name,
          category: ev.category,
          source: 'round_chain_ops',
          summary: `Round #${r.number} · ${ROUND_STEP_LABEL[o.step] ?? o.step}`,
          roundNumber: r.number,
          txHash: o.txHash,
          blockNumber: o.blockNumber?.toString() ?? null,
          at: o.updatedAt.toISOString(),
          status: st,
          statusLabel: EVENT_STATUS_LABEL[st],
          explorerUrl: eventExplorerUrl(chainId, o.txHash),
          isDemo: r.isDemo,
        },
        fields,
        note,
      };
    }
    if (source === 'randomness') {
      const r = await this.prisma.randomnessRequest.findUnique({
        where: { id: uuid },
        include: { round: true },
      });
      if (!r) throw notFound('Event');
      return {
        row: {
          id: `randomness:${r.id}`,
          name: 'DrawFulfilled',
          category: 'vrf',
          source: 'randomness_requests',
          summary: `Round #${r.round.number} · randomness fulfilled`,
          roundNumber: r.round.number,
          txHash: r.fulfillTxHash,
          blockNumber: r.blockNumber?.toString() ?? null,
          at: (r.fulfilledAt ?? r.updatedAt).toISOString(),
          status: 'confirmed',
          statusLabel: EVENT_STATUS_LABEL.confirmed,
          explorerUrl: eventExplorerUrl(chainId, r.fulfillTxHash),
          isDemo: r.round.isDemo,
        },
        fields: [
          { k: 'roundId', v: String(r.round.onchainRoundId ?? r.round.number), mono: true },
          { k: 'requestId', v: r.requestId, mono: true },
          { k: 'randomWord', v: r.randomWord ?? '—', mono: true },
          { k: 'provider', v: r.provider },
          { k: 'requestTx', v: r.requestTxHash ?? '—', mono: true },
          { k: 'fulfilTx', v: r.fulfillTxHash ?? '—', mono: true },
          { k: 'confirmations', v: String(r.confirmations ?? '—') },
          { k: 'requestedAt', v: r.requestedAt.toISOString() },
          { k: 'fulfilledAt', v: r.fulfilledAt?.toISOString() ?? '—' },
        ],
        note: `${note} Winners are derived from this word by anyone; nobody can change it.`,
      };
    }
    if (source === 'deposit') {
      const x = await this.prisma.deposit.findUnique({ where: { id: uuid } });
      if (!x) throw notFound('Event');
      return {
        row: {
          id: `deposit:${x.id}`,
          name: 'Transfer',
          category: 'deposits',
          source: 'deposits',
          summary: `Test-USDT into a deposit address · DP-${x.number}`,
          roundNumber: null,
          txHash: x.txHash,
          blockNumber: x.blockNumber?.toString() ?? null,
          at: x.detectedAt.toISOString(),
          status: x.status === 'credited' ? 'confirmed' : 'pending',
          statusLabel:
            x.status === 'credited'
              ? 'Credited'
              : `Confirming ${x.confirmations}/${x.requiredConfirmations}`,
          explorerUrl: eventExplorerUrl(chainId, x.txHash),
          isDemo: x.isDemo,
        },
        fields: [
          { k: 'from', v: x.fromAddress ?? '—', mono: true },
          { k: 'to', v: x.toAddress, mono: true },
          { k: 'value (raw)', v: x.amountOnchain.toFixed(), mono: true },
          { k: 'token', v: x.tokenAddress ?? '—', mono: true },
          { k: 'transaction', v: x.txHash, mono: true },
          { k: 'logIndex', v: String(x.logIndex) },
          { k: 'block', v: num(x.blockNumber) },
          { k: 'blockHash', v: x.blockHash ?? '—', mono: true },
        ],
        note,
      };
    }
    if (source === 'withdrawal') {
      const x = await this.prisma.withdrawal.findUnique({ where: { id: uuid } });
      if (!x) throw notFound('Event');
      return {
        row: {
          id: `withdrawal:${x.id}`,
          name: 'Transfer',
          category: 'withdrawals',
          source: 'withdrawals',
          summary: `Test-USDT out of the hot wallet · WD-${x.number}`,
          roundNumber: null,
          txHash: x.txHash,
          blockNumber: null,
          at: (x.confirmedAt ?? x.updatedAt).toISOString(),
          status: 'confirmed',
          statusLabel: 'Settled',
          explorerUrl: eventExplorerUrl(chainId, x.txHash),
          isDemo: x.isDemo,
        },
        fields: [
          { k: 'to', v: x.toAddress, mono: true },
          { k: 'value', v: `${x.netAmount.toFixed()} USDT` },
          { k: 'transaction', v: x.txHash ?? '—', mono: true },
          { k: 'confirmedAt', v: x.confirmedAt?.toISOString() ?? '—' },
        ],
        note,
      };
    }
    throw notFound('Event');
  }

  // ── B7 failed transactions ──────────────────────────────────────────────────────────────────

  async failures(
    admin: AuthAdmin,
    query: AdminChainFailuresQuery,
    now = new Date(),
  ): Promise<ChainFailuresResponse> {
    const chainId = chainIdOf(this.config);
    const { page, pageSize, view } = query;
    const q = query.q?.trim().toLowerCase() ?? '';
    const cutoff = new Date(now.getTime() - STUCK_AFTER_MINUTES * 60_000);
    const since30 = new Date(now.getTime() - 30 * DAY);
    const since24 = new Date(now.getTime() - DAY);
    const enabled = this.broadcaster.enabled;

    const [stuck, unsupported, failedOps, sysWithdrawals, sysTxs, retries, retries30] =
      await Promise.all([
        this.prisma.withdrawal.findMany({
          where: {
            isDemo: false,
            network: 'arbitrum',
            OR: [
              { status: 'queued', updatedAt: { lt: cutoff } },
              {
                status: 'broadcast',
                OR: [
                  { broadcastAt: { lt: cutoff } },
                  { broadcastAt: null, updatedAt: { lt: cutoff } },
                ],
              },
            ],
          },
          orderBy: { updatedAt: 'asc' },
          take: 200,
        }),
        this.prisma.deposit.findMany({
          where: { isDemo: false, status: 'rejected' },
          orderBy: { updatedAt: 'asc' },
          take: 100,
        }),
        this.prisma.roundChainOp.findMany({
          where: { status: 'failed', updatedAt: { gte: since30 } },
          orderBy: { updatedAt: 'asc' },
          take: 100,
          include: { round: { select: { number: true, isDemo: true } } },
        }),
        this.prisma.withdrawal.findMany({
          where: { status: 'failed', failedAt: { gte: since30 } },
          orderBy: { failedAt: 'desc' },
          take: 200,
        }),
        this.prisma.chainTransaction.findMany({
          where: {
            purpose: 'round_op',
            status: { in: ['reverted', 'dropped'] },
            updatedAt: { gte: since30 },
          },
          orderBy: { updatedAt: 'desc' },
          take: 100,
        }),
        this.changes.list(admin, { kind: 'broadcast_retry', take: 50, sinceDays: 30 }),
        this.changes.countRetryRequests(30),
      ]);
    const ops = failedOps;
    // A failed step with a later confirmed attempt is resolved.
    const laterOk = await this.prisma.roundChainOp.findMany({
      where: { status: 'confirmed', roundId: { in: ops.map((o) => o.roundId) } },
      select: { roundId: true, step: true, attempt: true },
    });
    const openOps = ops.filter(
      (o) =>
        !laterOk.some(
          (k) => k.roundId === o.roundId && k.step === o.step && k.attempt >= o.attempt,
        ),
    );
    const pendingRetries = await this.prisma.adminApproval.findMany({
      where: {
        action: 'chain.broadcast.retry',
        status: 'pending',
        targetId: { in: stuck.map((w) => w.id) },
      },
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    });

    const open: ChainFailureRow[] = [
      ...stuck.map((w): ChainFailureRow => {
        const sinceAt = (w.status === 'broadcast' ? w.broadcastAt : null) ?? w.updatedAt;
        const elig = retryEligibility(
          { status: w.status, isDemo: w.isDemo, network: w.network, sinceAt },
          now,
          enabled,
        );
        const pend = pendingRetries.find((p) => p.targetId === w.id);
        const pendRow = pend ? this.changes.toRow(pend, admin, now) : null;
        const pendingLive = pendRow && pendRow.status === 'pending' ? pendRow : null;
        return {
          id: `withdrawal:${w.id}`,
          kind: 'withdrawal_stuck',
          ref: `WD-${w.number}`,
          network: 'arbitrum',
          amount: w.netAmount.toFixed(),
          reason:
            w.status === 'queued'
              ? 'Queued but not sent yet — usually hot-wallet liquidity or an unreachable RPC; the broadcaster keeps retrying'
              : 'Sent, but not mined with the required confirmations yet',
          attempts: null,
          since: sinceAt.toISOString(),
          status: 'open',
          statusLabel: pendingLive
            ? 'Retry awaiting 2nd admin'
            : w.status === 'queued'
              ? 'Queued · stuck'
              : 'Broadcast · pending',
          txHash: w.txHash,
          explorerUrl: w.txHash ? explorerTxUrl(chainId, w.txHash) : null,
          isDemo: w.isDemo,
          retry: {
            available: elig.available && !pendingLive,
            unavailableBecause: pendingLive
              ? 'A retry request is already waiting for a second admin.'
              : elig.unavailableBecause,
            pending: pendingLive,
          },
          ledgerNote:
            'The amount stays Locked in the player’s ledger until the transfer confirms (then it settles) or fails (then it returns to Available automatically).',
          links: [{ label: 'Withdrawal review', href: `/admin/finance/withdrawals/${w.id}` }],
        };
      }),
      ...unsupported.map((x): ChainFailureRow => ({
        id: `deposit:${x.id}`,
        kind: 'deposit_unsupported',
        ref: `DP-${x.number}`,
        network: 'arbitrum',
        amount: x.amount.toFixed(),
        reason: 'Transfer was not credited (unsupported token, wrong network or screening hold)',
        attempts: null,
        since: x.updatedAt.toISOString(),
        status: 'open',
        statusLabel: 'Not credited · review',
        txHash: x.txHash,
        explorerUrl: explorerTxUrl(chainId, x.txHash),
        isDemo: false,
        retry: {
          available: false,
          unavailableBecause:
            'An unsupported or screened deposit is never credited by the console. Recovery, if any, is a compliance decision outside this section.',
          pending: null,
        },
        ledgerNote: 'Nothing was credited to any player. The ledger is unchanged.',
        links: [
          { label: 'Deposits (Finance)', href: '/admin/finance/deposits' },
          { label: 'AML alerts', href: '/admin/compliance/aml' },
        ],
      })),
      ...openOps.map((o): ChainFailureRow => ({
        id: `round_op:${o.id}`,
        kind: 'round_op_failed',
        ref: `RO-${o.round.number}-${o.step}`,
        network: 'arbitrum',
        amount: null,
        reason: o.error ?? 'The mirroring step failed',
        attempts: o.attempt,
        since: o.updatedAt.toISOString(),
        status: 'open',
        statusLabel: 'Failed · retried by the round tick',
        txHash: o.txHash,
        explorerUrl: o.txHash ? explorerTxUrl(chainId, o.txHash) : null,
        isDemo: o.round.isDemo,
        retry: {
          available: false,
          unavailableBecause:
            'Round steps are retried automatically by the lifecycle (idempotent). The console cannot force, skip or edit a step.',
          pending: null,
        },
        ledgerNote: 'A mirroring step moves no funds.',
        links: [{ label: 'Historical rounds', href: '/admin/pool/rounds' }],
      })),
    ].sort((a, b) => (a.since < b.since ? -1 : 1));

    const handled: ChainFailureRow[] = [
      ...sysWithdrawals.map((w): ChainFailureRow => ({
        id: `withdrawal:${w.id}`,
        kind: 'withdrawal_failed',
        ref: `WD-${w.number}`,
        network: 'arbitrum',
        amount: w.netAmount.toFixed(),
        reason: w.failureReason ?? 'The transfer failed',
        attempts: null,
        since: (w.failedAt ?? w.updatedAt).toISOString(),
        status: 'system_handled',
        statusLabel: 'Failed · funds returned',
        txHash: w.txHash,
        explorerUrl: w.txHash && !w.isDemo ? explorerTxUrl(chainId, w.txHash) : null,
        isDemo: w.isDemo,
        retry: {
          available: false,
          unavailableBecause: retryEligibility(
            { status: w.status, isDemo: w.isDemo, network: w.network, sinceAt: w.updatedAt },
            now,
            enabled,
          ).unavailableBecause,
          pending: null,
        },
        ledgerNote:
          'The full amount went back to the player’s Available balance through a ledger posting; no network fee was charged. Nobody can return or move it from this console.',
        links: [{ label: 'Withdrawal review', href: `/admin/finance/withdrawals/${w.id}` }],
      })),
      ...sysTxs.map((t): ChainFailureRow => ({
        id: `chain_tx:${t.id}`,
        kind: t.status === 'reverted' ? 'tx_reverted' : 'tx_dropped',
        ref: `TX-${t.txHash.slice(2, 8)}`,
        network: 'arbitrum',
        amount: null,
        reason:
          t.error ??
          (t.status === 'reverted'
            ? 'The transaction reverted on-chain'
            : 'The transaction was dropped (nonce replaced)'),
        attempts: t.broadcastAttempts,
        since: t.updatedAt.toISOString(),
        status: 'system_handled',
        statusLabel: t.status === 'reverted' ? 'Reverted' : 'Dropped',
        txHash: t.txHash,
        explorerUrl: explorerTxUrl(chainId, t.txHash),
        isDemo: false,
        retry: {
          available: false,
          unavailableBecause:
            'Round transactions are re-created by the lifecycle, never replayed by hand.',
          pending: null,
        },
        ledgerNote: 'A round step moves no funds.',
        links: [],
      })),
    ].sort((a, b) => (a.since < b.since ? 1 : -1));

    const filter = (rows: ChainFailureRow[]) =>
      q
        ? rows.filter(
            (r) =>
              r.ref.toLowerCase().includes(q) ||
              (r.txHash ?? '').toLowerCase().includes(q) ||
              r.reason.toLowerCase().includes(q),
          )
        : rows;
    const source =
      view === 'needs_action' ? filter(open) : view === 'system_handled' ? filter(handled) : [];
    const items = source.slice((page - 1) * pageSize, page * pageSize);
    const valueAtRisk = open
      .filter((r) => r.amount)
      .reduce((acc, r) => acc.plus(money(r.amount as string)), money(0));
    const oldest = open[0] ? minutesBetween(new Date(open[0].since), now) : null;
    const handled24h = handled.filter((r) => new Date(r.since) >= since24).length;
    const nRetries = retries.length;
    const retryItems =
      view === 'retry_requests' ? retries.slice((page - 1) * pageSize, page * pageSize) : [];
    return {
      view,
      items,
      retryRequests: retryItems,
      ...pageMeta(view === 'retry_requests' ? nRetries : source.length, page, pageSize),
      counts: {
        needsAction: open.length,
        systemHandled30d: handled.length,
        retryRequests30d: retries30,
      },
      kpis: {
        openCount: open.length,
        systemHandled24h: handled24h,
        valueAtRisk: toUSDTString(valueAtRisk),
        oldestOpenMinutes: oldest,
        slaMinutes: FAILURE_SLA_MINUTES,
      },
      rules: {
        stuckAfterMinutes: STUCK_AFTER_MINUTES,
        retryNote:
          'Approving a retry runs the existing broadcaster ONCE for ONE stuck withdrawal, inside the approver’s own request (nothing is queued for later): same amount, same destination, read from the stored withdrawal — neither can be edited. It needs a written reason, 2FA and a second admin of a different role.',
        returnNote:
          'There is no manual return or payout: when a transfer fails, the ledger returns the full amount to the player’s Available balance automatically.',
      },
      broadcaster: {
        enabled,
        note: enabled
          ? 'The testnet withdrawal broadcaster is on.'
          : 'The testnet withdrawal broadcaster is off in this environment (WITHDRAWAL_BROADCASTER_ENABLED), so no retry can be run here.',
      },
      generatedAt: now.toISOString(),
    };
  }

  // ── B8 gas statistics ───────────────────────────────────────────────────────────────────────

  async gas(query: AdminChainGasQuery, now = new Date()): Promise<ChainGasResponse> {
    const to = now;
    const from = new Date(now.getTime() - query.days * DAY);
    const rows = await this.prisma.chainTransaction.findMany({
      where: { createdAt: { gte: from } },
      select: {
        id: true,
        purpose: true,
        status: true,
        gasUsed: true,
        maxFeePerGas: true,
        minedAt: true,
        createdAt: true,
      },
      take: 5000,
    });
    const ops = rows.length
      ? await this.prisma.roundChainOp.findMany({
          where: { chainTxId: { in: rows.map((r) => r.id) } },
          select: { chainTxId: true, step: true },
        })
      : [];
    const stepOf = new Map(ops.map((o) => [o.chainTxId, o.step]));
    const agg = aggregateGas(
      rows.map((r) => ({ ...r, step: stepOf.get(r.id) ?? null })),
      from,
      to,
    );
    const [draws, withdrawals] = await Promise.all([
      this.prisma.randomnessRequest.count({
        where: { provider: 'chainlink_vrf_v2_5', requestedAt: { gte: from } },
      }),
      this.prisma.withdrawal.findMany({
        where: { status: 'confirmed', confirmedAt: { gte: from } },
        select: { networkFee: true, platformFee: true, isDemo: true },
      }),
    ]);
    const requestStep = agg.steps.find((s) => s.key === 'request_draw');
    const feeValues = withdrawals.map((w) => w.networkFee.toFixed());
    const platformValues = withdrawals.map((w) => w.platformFee.toFixed());
    return {
      generatedAt: now.toISOString(),
      days: query.days,
      from: from.toISOString(),
      to: to.toISOString(),
      nativeSymbol: CHAINS.arbitrum.nativeSymbol,
      totals: {
        txCount: agg.totals.txCount,
        pendingOrUnknown: agg.totals.pendingOrUnknown,
        gasUsedTotal: agg.totals.gasUsedTotal.toString(),
        gasUsedAvg: agg.totals.txCount
          ? (agg.totals.gasUsedTotal / BigInt(agg.totals.txCount)).toString()
          : '0',
        nativeFeeUpperBound: weiToEth(agg.totals.nativeFeeWei),
        reverted: agg.totals.reverted,
      },
      purposes: agg.purposes,
      steps: agg.steps,
      vrf: {
        draws,
        requestGasAvg: requestStep?.gasUsedAvg ?? null,
        callbackGasLimit: this.config.env.VRF_CALLBACK_GAS_LIMIT,
      },
      daily: agg.daily,
      players: {
        withdrawals: withdrawals.length,
        networkFeesCharged: sumUsdt(feeValues),
        avgNetworkFee: averageUsdt(feeValues),
        platformWithdrawalFees: sumUsdt(platformValues),
      },
      network: {
        key: 'arbitrum',
        name: CHAINS.arbitrum.testnet.name,
        typicalNetworkFee: CHAINS.arbitrum.typicalNetworkFee,
      },
      note: 'Gas is read from the receipts the platform recorded for transactions it signed (withdrawals and round mirroring). The price actually paid per gas is not stored, so the native-token cost shown is an UPPER BOUND (gas used × the fee cap that was signed). There is no price feed, so nothing is converted to USDT. Fees charged to players come from the withdrawal ledger.',
      isDemo: withdrawals.some((w) => w.isDemo),
    };
  }
}
