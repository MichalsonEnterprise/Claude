/**
 * GLOBAL POOL — DEMO data for the VIP Club (USR-V1…V4). Runs only with DEMO_MODE=true.
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-vip.ts
 *
 * Idempotent and additive. It writes ONLY DEMO simulation records and never touches the USDT ledger, wallets, pool /
 * fee ledgers or anyone's DEMO credit balance (the seeded claims credit nothing):
 *  - for the DEMO player @nova.k, a status-point history that matches the Figma frames (12,840 points — Gold III, level
 *    14 of 29 — built from the frames' weekly totals, shifted to the seed time), recorded as `demo_seed` point entries;
 *  - the first-time level records and level-up rewards that history crosses, and the weekly rewards it calculates;
 *  - claims for the older rewards (history of the persona, `grant_key` null) — the newest weekly reward and the level-up of
 *    the current level are left claimable so the claim flow can be tried.
 * Everything is labelled DEMO in the UI. Real players are never added here: their points come only from their own
 * settled DEMO bets.
 */
import { PrismaClient } from '@prisma/client';

import {
  VIP_TERMS_VERSION,
  crossedLevels,
  levelByNumber,
  rewardExpiry,
  vipProgress,
  vipWeekStart,
} from '@gp/shared/vip';

import { loadEnvFiles } from '../src/config/load-env';
import { materializePeriodRewards } from '../src/modules/vip/vip-materialize';

const DAY_MS = 86_400_000;

/** Points per week back from the current one (frames: W/c 5 Oct–23 Nov = 980 … 1,286; 3,028 earlier = 12,840 in all). */
export const WEEKLY_POINTS: readonly number[] = [
  1286, 1326, 1180, 1240, 1530, 860, 1410, 980, 1100, 1000, 928,
];
const GAMES = ['orbit-rush', 'pool-dice', 'twenty-one', 'skyline', 'double-side'] as const;
/** Share of a week's points per entry (sums to 100). */
const SPLIT = [40, 25, 20, 15] as const;

export const SEED_TOTAL = WEEKLY_POINTS.reduce((a, b) => a + b, 0);

interface SeedEntry {
  sourceId: string;
  slug: string;
  points: number;
  at: Date;
}

/** The seeded point entries: pure function of the seed time (so a re-run computes the same rows). */
export function seedEntries(now: Date): SeedEntry[] {
  const thisWeek = vipWeekStart(now);
  const out: SeedEntry[] = [];
  WEEKLY_POINTS.forEach((total, k) => {
    const weekStart = new Date(thisWeek.getTime() - k * 7 * DAY_MS);
    let left = total;
    SPLIT.forEach((pct, i) => {
      const points = i === SPLIT.length - 1 ? left : Math.floor((total * pct) / 100);
      left -= points;
      // spread over the week; entries of the running week never lie in the future
      const planned = weekStart.getTime() + (i * 1.5 + 0.7) * DAY_MS + (k * 7 + i * 3) * 3_600_000 % DAY_MS;
      const at = new Date(k === 0 ? Math.min(planned, now.getTime() - (i + 1) * 40 * 60_000) : planned);
      out.push({ sourceId: `seed:nova.k:${k}:${i}`, slug: GAMES[(k + i) % GAMES.length]!, points, at });
    });
  });
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export async function seedVip(
  prisma: PrismaClient,
  options: { now?: Date } = {},
): Promise<{ skipped: boolean; entries: number; levelUps: number; rewards: number; claims: number }> {
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  const now = options.now ?? new Date();
  const user = await prisma.user.findUnique({ where: { privyUserId: 'did:privy:demo-nova-k' } });
  if (!user) return { skipped: true, entries: 0, levelUps: 0, rewards: 0, claims: 0 };
  const existing = await prisma.vipPointEntry.count({ where: { userId: user.id } });
  if (existing > 0) return { skipped: true, entries: 0, levelUps: 0, rewards: 0, claims: 0 };

  const entries = seedEntries(now);
  await prisma.vipPointEntry.createMany({
    data: entries.map((e) => ({
      userId: user.id,
      sourceKind: 'demo_seed',
      sourceId: e.sourceId,
      gameSlug: e.slug,
      wagered: `${e.points}.00`,
      points: e.points,
      termsVersion: VIP_TERMS_VERSION,
      earnedAt: e.at,
    })),
    skipDuplicates: true,
  });

  // first-time level records + their level-up rewards
  const crossings = crossedLevels(
    0,
    1,
    entries.map((e) => ({ at: e.at, points: e.points })),
  );
  for (const c of crossings) {
    const def = levelByNumber(c.level)!;
    await prisma.vipLevelUp.create({
      data: { userId: user.id, level: c.level, tier: def.tier, pointsAtReach: c.pointsAtReach, reachedAt: c.at },
    });
    if (def.reward !== null) {
      await prisma.vipReward.create({
        data: {
          userId: user.id,
          kind: 'level_up',
          periodKey: `level:${c.level}`,
          tier: def.tier,
          level: c.level,
          amount: def.reward,
          availableAt: c.at,
          expiresAt: rewardExpiry(c.at),
          source: 'demo_seed',
          termsVersion: VIP_TERMS_VERSION,
        },
      });
    }
  }
  await materializePeriodRewards(prisma, user.id, now, 'demo_seed');

  // History of the persona: every reward is claimed except the newest weekly one and the current level's level-up.
  const status = SEED_TOTAL;
  const current = vipProgress(status).level;
  const rewards = await prisma.vipReward.findMany({
    where: { userId: user.id },
    orderBy: { availableAt: 'asc' },
  });
  const newestWeekly = [...rewards].reverse().find((r) => r.kind === 'weekly');
  let claims = 0;
  for (const r of rewards) {
    if (r.id === newestWeekly?.id || (r.kind === 'level_up' && r.level === current)) continue;
    await prisma.vipRewardClaim.create({
      data: {
        rewardId: r.id,
        userId: user.id,
        amount: r.amount,
        grantKey: null,
        idempotencyKey: `seed:${r.id}`,
        claimedAt: new Date(Math.min(now.getTime(), r.availableAt.getTime() + 3 * 3_600_000)),
      },
    });
    claims += 1;
  }

  // the `/me` projection mirrors the ledger
  const p = vipProgress(status);
  await prisma.userProfile.updateMany({
    where: { userId: user.id },
    data: { vipPoints: status, vipLevel: p.level, vipTier: p.tier },
  });
  return { skipped: false, entries: entries.length, levelUps: crossings.length, rewards: rewards.length, claims };
}

async function main() {
  loadEnvFiles();
  if (process.env.DEMO_MODE !== 'true') {
    throw new Error('seed-vip only runs with DEMO_MODE=true');
  }
  const prisma = new PrismaClient();
  try {
    const r = await seedVip(prisma);
    console.info(
      r.skipped
        ? 'VIP DEMO data already present (or no @nova.k) — nothing to do.'
        : `VIP DEMO data: ${r.entries} point entries (${SEED_TOTAL.toLocaleString('en-US')} pts), ${r.levelUps} level-ups, ${r.rewards} rewards, ${r.claims} seeded claims`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /seed-vip\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
