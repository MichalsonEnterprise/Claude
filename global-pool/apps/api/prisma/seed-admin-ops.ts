/**
 * GLOBAL POOL — DEMO data for the admin back-office: compliance cases (ADM-C1 KYC queue, ADM-C2 AML alerts) and three
 * Arbitrum Sepolia DEMO deposits for the Blockchain console (ADM-B4 transfers). Runs only with DEMO_MODE=true:
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-admin-ops.ts
 *
 * Idempotent and additive (provider ref / rule marker / tx hash derived from `demo-admin-ops-v1`). The KYC cases and AML alerts
 * never touch the ledger, balances, deposits, withdrawals or rounds — they only give reviewers something to decide in DEMO.
 * The three deposits are DEMO SIMULATIONS (`is_demo = true`, no token address, no block, no sender — nothing happened on a chain):
 * each is booked through the SAME ledger lines the other DEMO deposits use (`depositDetectedLines` / `depositCreditedLines`,
 * balanced, validated by `normalizePosting`, one posting per step with a unique event key), so the ledger stays balanced and
 * reconcilable. Every row is is_demo = true. Blockchain B5 (recorded contract events and token transfers) lists only real
 * on-chain facts, so a DEMO deployment without a chain correctly keeps showing it empty.
 */
import { createHash, randomUUID } from 'node:crypto';

import {
  PrismaClient,
  type AmlRiskLevel,
  type KycLevel,
  type KycStatus,
  type Prisma,
} from '@prisma/client';

import { loadEnvFiles } from '../src/config/load-env';
import type { PrismaService } from '../src/infra/prisma/prisma.service';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import {
  depositCreditedLines,
  depositDetectedLines,
  normalizePosting,
  type PostingLineInput,
} from '../src/modules/ledger/posting';

loadEnvFiles();
const prisma = new PrismaClient();
const ledger = new LedgerService(prisma as unknown as PrismaService);
const MARKER = 'demo-admin-ops-v1';

interface DemoDeposit {
  handle: string;
  amount: string;
  /** Hours before the seed run the transfer was "detected". */
  hoursAgo: number;
  confirmations: number;
}
const ARBITRUM_REQUIRED_CONFIRMATIONS = 20;
const ARBITRUM_DEPOSITS: DemoDeposit[] = [
  { handle: 'player_0012', amount: '500.00', hoursAgo: 52, confirmations: 20 },
  { handle: 'player_0027', amount: '1250.00', hoursAgo: 8, confirmations: 20 },
  { handle: 'player_0041', amount: '300.00', hoursAgo: 1, confirmations: 9 },
];

const hex = (seed: string, bytes: number) =>
  createHash('sha256')
    .update(seed)
    .digest('hex')
    .slice(0, bytes * 2);

/** One balanced posting (validated like LedgerService.post) with its own creation time — the same shape seed.ts bulkPost writes. */
async function postDemo(
  tx: Prisma.TransactionClient,
  p: {
    kind: 'deposit_detected' | 'deposit_credited';
    description: string;
    reference: string;
    eventKey: string;
    transactionId: string;
    createdAt: Date;
    lines: PostingLineInput[];
  },
) {
  const lines = normalizePosting(p.lines);
  const accounts = await ledger.ensureAccounts(
    tx,
    lines.map((l) => l.account),
  );
  const id = randomUUID();
  await tx.ledgerPosting.create({
    data: {
      id,
      kind: p.kind,
      description: p.description,
      reference: p.reference,
      eventKey: p.eventKey,
      transactionId: p.transactionId,
      isDemo: true,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
    },
  });
  await tx.ledgerEntry.createMany({
    data: lines.map((l) => ({
      postingId: id,
      accountId: accounts.get(l.code)!,
      amount: l.amount,
      userId: l.userId,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
    })),
  });
}

async function seedArbitrumDeposits(now: number): Promise<number> {
  let created = 0;
  for (const d of ARBITRUM_DEPOSITS) {
    const user = await prisma.user.findFirst({ where: { handle: d.handle, isDemo: true } });
    if (!user) continue;
    const txHash = `0x${hex(`${MARKER}:arbitrum-deposit:${d.handle}`, 32)}`;
    const exists = await prisma.deposit.findFirst({ where: { network: 'arbitrum', txHash } });
    if (exists) continue;
    const credited = d.confirmations >= ARBITRUM_REQUIRED_CONFIRMATIONS;
    const at = new Date(now - d.hoursAgo * 3_600_000);
    await prisma.$transaction(async (tx) => {
      const dep = await tx.deposit.create({
        data: {
          userId: user.id,
          network: 'arbitrum',
          txHash,
          logIndex: 0,
          toAddress: `0x${hex(`${MARKER}:deposit-address:${d.handle}`, 20)}`,
          amount: d.amount,
          amountOnchain: d.amount,
          confirmations: d.confirmations,
          requiredConfirmations: ARBITRUM_REQUIRED_CONFIRMATIONS,
          status: credited ? 'credited' : 'confirming',
          detectedAt: at,
          creditedAt: credited ? at : null,
          isDemo: true,
          createdAt: at,
        },
      });
      const reference = `DP-${dep.number}`;
      const record = await tx.transaction.create({
        data: {
          userId: user.id,
          type: 'deposit',
          status: credited ? 'completed' : 'confirming',
          reference,
          amount: d.amount,
          platformFee: '0.00',
          netAmount: d.amount,
          direction: 'in',
          network: 'arbitrum',
          txHash,
          description: 'Deposit · Arbitrum Sepolia (DEMO simulation — no on-chain transfer)',
          depositId: dep.id,
          createdAt: at,
          completedAt: credited ? at : null,
          isDemo: true,
          metadata: {
            marker: MARKER,
            statusDetail: credited
              ? 'Credited (DEMO simulation)'
              : `${d.confirmations} / ${ARBITRUM_REQUIRED_CONFIRMATIONS} confirmations (DEMO simulation)`,
          },
        },
      });
      await postDemo(tx, {
        kind: 'deposit_detected',
        description: `${reference} detected (DEMO)`,
        reference,
        eventKey: `deposit:${dep.id}:detected`,
        transactionId: record.id,
        createdAt: at,
        lines: depositDetectedLines(user.id, 'arbitrum', d.amount),
      });
      if (credited) {
        await postDemo(tx, {
          kind: 'deposit_credited',
          description: `${reference} credited (DEMO)`,
          reference,
          eventKey: `deposit:${dep.id}:credited`,
          transactionId: record.id,
          createdAt: at,
          lines: depositCreditedLines(user.id, d.amount),
        });
      }
    });
    created++;
  }
  return created;
}

interface KycCase {
  handle: string;
  level: Exclude<KycLevel, 'none'>;
  status: KycStatus;
  hoursAgo: number;
}
interface AmlCase {
  handle: string;
  risk: AmlRiskLevel;
  rule: string;
  reason: string;
  hoursAgo: number;
}

const KYC: KycCase[] = [
  { handle: 'player_0012', level: 'level_2', status: 'pending', hoursAgo: 47 },
  { handle: 'player_0027', level: 'level_3', status: 'in_review', hoursAgo: 46 },
  { handle: 'player_0041', level: 'level_2', status: 'pending', hoursAgo: 44 },
  { handle: 'player_0058', level: 'level_3', status: 'pending', hoursAgo: 39 },
  { handle: 'player_0063', level: 'level_2', status: 'in_review', hoursAgo: 34 },
  { handle: 'player_0077', level: 'level_2', status: 'pending', hoursAgo: 25 },
  { handle: 'player_0081', level: 'level_2', status: 'in_review', hoursAgo: 21 },
  { handle: 'player_0094', level: 'level_2', status: 'pending', hoursAgo: 20 },
  { handle: 'player_0105', level: 'level_2', status: 'pending', hoursAgo: 18 },
  { handle: 'player_0118', level: 'level_1', status: 'pending', hoursAgo: 6 },
];

const AML: AmlCase[] = [
  {
    handle: 'player_0203',
    risk: 'high',
    rule: 'sanctions_proximity',
    reason: 'Destination one hop from a sanctioned cluster (DEMO analytics)',
    hoursAgo: 30,
  },
  {
    handle: 'player_0218',
    risk: 'high',
    rule: 'mixer_exposure',
    reason: 'Destination two transfers away from a mixer-linked cluster (DEMO analytics)',
    hoursAgo: 22,
  },
  {
    handle: 'player_0227',
    risk: 'high',
    rule: 'rapid_in_out',
    reason: '96 % of a deposit withdrawn within 3 h with little play',
    hoursAgo: 18,
  },
  {
    handle: 'player_0236',
    risk: 'medium',
    rule: 'structuring',
    reason: '6 deposits just under 1,000.00 in 24 h',
    hoursAgo: 14,
  },
  {
    handle: 'player_0245',
    risk: 'medium',
    rule: 'shared_device',
    reason: 'Same device fingerprint as 3 other accounts',
    hoursAgo: 9,
  },
  {
    handle: 'player_0254',
    risk: 'low',
    rule: 'velocity',
    reason: '14 withdrawal requests in 24 h',
    hoursAgo: 4,
  },
];

async function main() {
  // the DEMO seeds never run against a real-money configuration (same guard as seed.ts / seed-referrals.ts; fx12, security#13)
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  if (process.env.DEMO_MODE !== 'true') throw new Error('DEMO_MODE=true is required');
  const now = Date.now();
  let kyc = 0;
  let aml = 0;
  for (const c of KYC) {
    const user = await prisma.user.findFirst({ where: { handle: c.handle, isDemo: true } });
    if (!user) continue;
    const ref = `${MARKER}:${c.handle}:${c.level}`;
    const exists = await prisma.kycRecord.findFirst({ where: { providerRef: ref } });
    if (exists) continue;
    const at = new Date(now - c.hoursAgo * 3_600_000);
    await prisma.kycRecord.create({
      data: {
        userId: user.id,
        level: c.level,
        status: c.status,
        provider: 'mock',
        providerRef: ref,
        submittedAt: at,
        createdAt: at,
        isDemo: true,
      },
    });
    kyc++;
  }
  for (const a of AML) {
    const user = await prisma.user.findFirst({ where: { handle: a.handle, isDemo: true } });
    if (!user) continue;
    const exists = await prisma.amlAlert.findFirst({
      where: { userId: user.id, rule: a.rule, details: { path: ['marker'], equals: MARKER } },
    });
    if (exists) continue;
    const at = new Date(now - a.hoursAgo * 3_600_000);
    await prisma.amlAlert.create({
      data: {
        userId: user.id,
        riskLevel: a.risk,
        rule: a.rule,
        status: 'open',
        details: {
          marker: MARKER,
          provider: 'mock',
          decision: 'review',
          reason: a.reason,
          checks: 6,
        },
        createdAt: at,
        isDemo: true,
      },
    });
    aml++;
  }
  const deposits = await seedArbitrumDeposits(now);
  console.info(
    `seed-admin-ops: +${kyc} KYC cases, +${aml} AML alerts (DEMO, non-ledger), +${deposits} Arbitrum Sepolia DEMO deposits (balanced ledger postings)`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
