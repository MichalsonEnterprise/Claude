/**
 * GLOBAL POOL — DEMO data for the referral programme (USR-R1…R5). Runs only with DEMO_MODE=true.
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-referrals.ts
 *
 * Idempotent and additive. It writes ONLY DEMO simulation records and never touches the USDT ledger, wallets, pool or fee
 * ledgers or anyone's DEMO credit balance:
 *  - @nova.k's referral code NOVAK27;
 *  - ten fictional DEMO personas (reused from the main seed: the winners / feed handles) attributed to @nova.k with sign-up
 *    dates and KYC levels as in the Figma frames, each flagged `is_demo`;
 *  - DEMO invite-link clicks (flagged `is_demo`, once);
 *  - DEMO commission accruals for the settled history rounds. The main seed's history rounds (#1244, #1246, #1247) are
 *    aggregate-only — they have NO fee-ledger rows — so these accruals cannot be derived from the fee ledger: they are
 *    sample rows (`is_demo = true`) sized like the frames (20 % of 0.05 per entry). Every row the live accrual books for
 *    real players is derived from fee-ledger rows of settled rounds instead (the personas' fee rows of the still-open
 *    round #1248 already show as REAL pending commission until it settles);
 *  - a CURRENT-MONTH DEMO accrual (runner#7): three small sample rows dated now (is_demo), so Admin › Affiliates › Commissions
 *    — which defaults to the current UTC month — is not empty on a hosted DEMO. Added once per month (nothing is added while
 *    the month already holds an accrued row), attributed to the newest settled round NUMBER with their own synthetic round id,
 *    and sized like the frames (20 % of 0.05 per entry, rounded down). The fee ledger is not touched;
 *  - one DEMO payout request in the "rejected" state (PO-0351). No payout is ever executed in this build, so the history
 *    never shows a "paid" payout.
 * Everything is labelled DEMO in the UI. A real player's referral rows are only ever created by the product itself.
 */
import { createHash } from 'node:crypto';

import { PrismaClient, type KycLevel } from '@prisma/client';
import { money } from '@gp/shared/money';
import { REFERRAL_PROGRAM, REFERRAL_TERMS_VERSION, commissionFor } from '@gp/shared/referrals';

import { loadEnvFiles } from '../src/config/load-env';

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const T = (iso: string) => new Date(iso);

/** Fictional DEMO invitees of @nova.k (demo-data.md / USR-R3): sign-up, KYC, share channel and entries per settled round. */
export const INVITEES: readonly {
  handle: string;
  signedUp: string;
  kyc: KycLevel;
  channel: 'link' | 'telegram' | 'x' | 'email';
  entriesPerRound: number;
}[] = [
  {
    handle: 'juno88',
    signedUp: '2026-03-04T10:12:00Z',
    kyc: 'level_2',
    channel: 'link',
    entriesPerRound: 380,
  },
  {
    handle: 'pixelfox',
    signedUp: '2026-04-19T16:40:00Z',
    kyc: 'level_2',
    channel: 'telegram',
    entriesPerRound: 280,
  },
  {
    handle: 'tidewalker',
    signedUp: '2026-05-02T08:05:00Z',
    kyc: 'level_2',
    channel: 'link',
    entriesPerRound: 230,
  },
  {
    handle: 'zephyr21',
    signedUp: '2026-06-11T19:22:00Z',
    kyc: 'level_1',
    channel: 'x',
    entriesPerRound: 190,
  },
  {
    handle: 'halcyon',
    signedUp: '2026-07-23T12:00:00Z',
    kyc: 'level_2',
    channel: 'telegram',
    entriesPerRound: 160,
  },
  {
    handle: 'lyra_v',
    signedUp: '2026-08-08T21:15:00Z',
    kyc: 'level_1',
    channel: 'link',
    entriesPerRound: 130,
  },
  {
    handle: 'drift.sol',
    signedUp: '2026-08-30T09:30:00Z',
    kyc: 'level_2',
    channel: 'email',
    entriesPerRound: 100,
  },
  {
    handle: 'northwind',
    signedUp: '2026-09-14T14:48:00Z',
    kyc: 'level_1',
    channel: 'link',
    entriesPerRound: 80,
  },
  {
    handle: 'cobalt.k',
    signedUp: '2026-10-21T11:11:00Z',
    kyc: 'level_1',
    channel: 'link',
    entriesPerRound: 70,
  },
  // Signed up but has not completed KYC: no commission until it does ("Starts after KYC").
  {
    handle: 'sable',
    signedUp: '2026-11-20T17:05:00Z',
    kyc: 'none',
    channel: 'x',
    entriesPerRound: 0,
  },
];

const CHANNEL_MIX: readonly ('link' | 'telegram' | 'x' | 'email')[] = [
  'link',
  'link',
  'link',
  'link',
  'link',
  'link',
  'telegram',
  'telegram',
  'telegram',
  'telegram',
  'x',
  'x',
  'email',
];

export async function seedReferrals(
  prisma: PrismaClient,
  options: { now?: Date } = {},
): Promise<{
  referrer: string | null;
  code: string | null;
  invitees: number;
  clicks: number;
  commissions: number;
}> {
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  const now = options.now ?? new Date();
  const nova = await prisma.user.findFirst({ where: { handle: 'nova.k', isDemo: true } });
  if (!nova) return { referrer: null, code: null, invitees: 0, clicks: 0, commissions: 0 };

  // 1) @nova.k's code (the frames show NOVAK27)
  const existingCode = await prisma.referralCode.findUnique({ where: { userId: nova.id } });
  const code =
    existingCode ??
    (await prisma.referralCode.create({
      data: { userId: nova.id, code: 'NOVAK27', isDemo: true },
    }));

  // 2) the invitees (existing DEMO personas are reused; created only when absent)
  let attributed = 0;
  for (const [i, p] of INVITEES.entries()) {
    const user =
      (await prisma.user.findFirst({ where: { handle: p.handle, isDemo: true } })) ??
      (await prisma.user.create({
        data: {
          privyUserId: `did:privy:demo-persona-${p.handle}`,
          publicId: `GP-D8${String(i + 1).padStart(4, '0')}`,
          handle: p.handle,
          status: 'active',
          onboardedAt: now,
          isDemo: true,
        },
      }));
    const profile = await prisma.userProfile.findUnique({ where: { userId: user.id } });
    if (!profile) {
      await prisma.userProfile.create({
        data: { userId: user.id, country: 'PT', kycLevel: p.kyc },
      });
    } else if (profile.kycLevel === 'none' && p.kyc !== 'none') {
      await prisma.userProfile.update({ where: { userId: user.id }, data: { kycLevel: p.kyc } });
    }
    const signedUp = T(p.signedUp);
    const qualifiedAt = p.kyc === 'none' ? null : new Date(signedUp.getTime() + 2 * 86_400_000);
    const rows = await prisma.$executeRaw`
      INSERT INTO referrals (id, referrer_user_id, referred_user_id, code, qualified_at, status, source, channel, is_demo, created_at, updated_at)
      VALUES (gen_random_uuid(), ${nova.id}::uuid, ${user.id}::uuid, ${code.code}, ${qualifiedAt}, 'active', 'link', ${p.channel}, true, ${signedUp}, now())
      ON CONFLICT (referred_user_id) DO NOTHING`;
    attributed += rows;
  }

  // 3) DEMO clicks (once): ~190 clicks over the last 90 days, pseudonymous device hashes, flagged DEMO
  let clicks = 0;
  const hasClicks = await prisma.referralClick.count({
    where: { referrerUserId: nova.id, isDemo: true },
  });
  if (hasClicks === 0) {
    const day = 86_400_000;
    for (let i = 0; i < 190; i++) {
      const daysAgo = Math.floor((i * 90) / 190);
      const at = new Date(now.getTime() - daysAgo * day - (i % 17) * 3_600_000);
      const channel = CHANNEL_MIX[i % CHANNEL_MIX.length]!;
      clicks += await prisma.$executeRaw`
        INSERT INTO referral_clicks (id, code, referrer_user_id, channel, device_hash, day_key, is_demo, created_at)
        VALUES (gen_random_uuid(), ${code.code}, ${nova.id}::uuid, ${channel}, ${sha(`demo-click-${i}`)}, ${at.toISOString().slice(0, 10)}, true, ${at})
        ON CONFLICT (code, device_hash, day_key) DO NOTHING`;
    }
  }

  // 4) DEMO accrual history for the settled history rounds (see the header: those rounds have no fee-ledger rows)
  const rounds = await prisma.round.findMany({
    where: { status: 'settled' },
    orderBy: { number: 'desc' },
    take: 3,
    select: { id: true, number: true, settledAt: true, closesAt: true },
  });
  let commissions = 0;
  const feePerEntry = REFERRAL_PROGRAM.platformFeePerEntry;
  for (const round of rounds) {
    const settledAt = round.settledAt ?? round.closesAt;
    for (const p of INVITEES) {
      if (p.entriesPerRound === 0) continue;
      const user = await prisma.user.findFirst({
        where: { handle: p.handle, isDemo: true },
        select: { id: true },
      });
      const referral = user
        ? await prisma.referral.findUnique({
            where: { referredUserId: user.id },
            select: { id: true, referrerUserId: true, qualifiedAt: true },
          })
        : null;
      if (
        !user ||
        !referral ||
        referral.referrerUserId !== nova.id ||
        !referral.qualifiedAt ||
        referral.qualifiedAt > settledAt
      )
        continue;
      const fees = money(feePerEntry).times(p.entriesPerRound).toFixed(2);
      commissions += await prisma.$executeRaw`
        INSERT INTO referral_commissions
          (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count, fee_amount, rate_bps, amount,
           status, skip_reason, round_settled_at, is_demo, created_at)
        VALUES (gen_random_uuid(), ${referral.id}::uuid, ${nova.id}::uuid, ${user.id}::uuid, ${round.id}::uuid, ${round.number},
                ${p.entriesPerRound}, ${fees}::numeric, ${REFERRAL_PROGRAM.rateBps}, ${commissionFor(fees)}::numeric,
                'accrued', null, ${settledAt}, true, ${settledAt})
        ON CONFLICT (referral_id, round_id) DO NOTHING`;
    }
  }

  // 4b) a current-month DEMO accrual so the Commissions screen (default: the current UTC month) is not empty on a hosted DEMO.
  //     Idempotent: nothing is added while the month already holds an accrued row, and the synthetic round id is deterministic.
  const latest = rounds[0];
  if (latest) {
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [held] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM referral_commissions
       WHERE referrer_user_id = ${nova.id}::uuid AND status = 'accrued' AND round_settled_at >= ${monthStart}`;
    if ((held?.n ?? 0) === 0) {
      // within the month, one hour ago (never in the future, never before the first of the month)
      const at = new Date(Math.max(monthStart.getTime(), now.getTime() - 3_600_000));
      const month = now.toISOString().slice(0, 7);
      for (const [handle, entries] of [
        ['juno88', 12],
        ['pixelfox', 8],
        ['tidewalker', 5],
      ] as const) {
        const user = await prisma.user.findFirst({ where: { handle, isDemo: true }, select: { id: true } });
        const referral = user
          ? await prisma.referral.findUnique({
              where: { referredUserId: user.id },
              select: { id: true, referrerUserId: true, qualifiedAt: true, status: true },
            })
          : null;
        if (!user || !referral || referral.referrerUserId !== nova.id || !referral.qualifiedAt || referral.status !== 'active') continue;
        const h = sha(`demo-current-month-accrual:${month}:${handle}`) + sha(`demo-current-month-accrual:${handle}:${month}`);
        const roundId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
        const fees = money(feePerEntry).times(entries).toFixed(2);
        commissions += await prisma.$executeRaw`
          INSERT INTO referral_commissions
            (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count, fee_amount, rate_bps, amount,
             status, skip_reason, round_settled_at, is_demo, created_at)
          VALUES (gen_random_uuid(), ${referral.id}::uuid, ${nova.id}::uuid, ${user.id}::uuid, ${roundId}::uuid, ${latest.number},
                  ${entries}, ${fees}::numeric, ${REFERRAL_PROGRAM.rateBps}, ${commissionFor(fees)}::numeric,
                  'accrued', null, ${at}, true, ${at})
          ON CONFLICT (referral_id, round_id) DO NOTHING`;
      }
    }
  }

  // 5) one DEMO payout request in the rejected state (a payout is only ever a request in this build)
  await prisma.$executeRaw`
    INSERT INTO referral_payout_requests
      (id, reference, user_id, amount, status, kyc_level_at_request, two_factor_method, terms_version, idempotency_key, reason,
       decided_at, is_demo, created_at, updated_at)
    VALUES (gen_random_uuid(), 'PO-0351', ${nova.id}::uuid, 25.00, 'rejected', 'level_1', 'totp', ${REFERRAL_TERMS_VERSION},
            'demo-seed-po-0351', 'KYC Level 2 was still under review at that time. The 25.00 DEMO credits stayed in your available commission — nothing was lost.',
            ${T('2026-11-27T21:42:00Z')}, true, ${T('2026-11-27T21:10:00Z')}, now())
    ON CONFLICT (reference) DO NOTHING`;

  return { referrer: nova.handle, code: code.code, invitees: attributed, clicks, commissions };
}

async function main() {
  loadEnvFiles();
  if (process.env.DEMO_MODE !== 'true') {
    throw new Error('seed-referrals only runs with DEMO_MODE=true');
  }
  const prisma = new PrismaClient();
  try {
    const r = await seedReferrals(prisma);
    console.info(
      r.referrer
        ? `Referral DEMO data for @${r.referrer} (${r.code}): +${r.invitees} invitees, +${r.clicks} clicks, +${r.commissions} accruals`
        : 'Referral DEMO data skipped: the DEMO player @nova.k does not exist yet (run the main seed first).',
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /seed-referrals\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
