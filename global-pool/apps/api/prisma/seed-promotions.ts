/**
 * GLOBAL POOL — DEMO data for the promotions (PROMO-01…05). Runs only with DEMO_MODE=true.
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-promotions.ts
 *
 * Idempotent and additive. It writes ONLY DEMO simulation records and never touches the USDT ledger, wallets,
 * pool / fee ledgers or anyone's DEMO credit balance:
 *  - the tournament window of the current UTC week (copied from the published terms in @gp/shared/promotions);
 *  - 19 fictional DEMO personas (isDemo) who opted in to the public boards (the community opt-in, by handle), with Orbit
 *    Rush bets in the current week.
 *    The bets sit in real, VERIFIABLE hash-chain rounds (a separate, inactive chain: seeds revealed, crash points from
 *    `crash.crashPointOf`, cash-outs consistent with them), so the leaderboard is computed by the very same ranking
 *    code as for real players — `GET /games/orbit-rush/rounds/:n/verify` passes for those rounds.
 * Everything is labelled DEMO in the UI. Real players are never added here; a player appears on the leaderboard only
 * after their own bets and only if they opted in to the public boards.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { crash } from '@gp/shared/fair';
import { money, roundDown } from '@gp/shared/money';
import { PROMO_TERMS_VERSION, TOURNAMENT, tournamentWindow } from '@gp/shared/promotions';

import { encryptSecret } from '../src/common/crypto';
import { loadEnvFiles } from '../src/config/load-env';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Fictional DEMO handles (demo-data.md) and the points each one has this week (1 point per 1.00 wagered). */
export const PERSONAS: readonly { handle: string; points: number }[] = [
  { handle: 'orbit_77', points: 9210 },
  { handle: 'mira.sol', points: 8180 },
  { handle: 'kestrel', points: 7405 },
  { handle: 'lumen.eth', points: 6120 },
  { handle: 'atlas_q', points: 5930 },
  { handle: 'juno88', points: 4415 },
  { handle: 'sable', points: 3860 },
  { handle: 'pixelfox', points: 3240 },
  { handle: 'tidewalker', points: 3075 },
  { handle: 'quasar_9', points: 2560 },
  { handle: 'velvet.io', points: 2230 },
  { handle: 'ember_ray', points: 1815 },
  { handle: 'northwind', points: 1410 },
  { handle: 'cobalt.k', points: 1120 },
  { handle: 'zephyr21', points: 980 },
  { handle: 'halcyon', points: 845 },
  { handle: 'rook.eth', points: 720 },
  { handle: 'lyra_v', points: 610 },
  { handle: 'drift.sol', points: 505 },
];

/** Rounds the personas bet in (one bet per persona per round). */
const ROUNDS = 10;
const CHAIN_LENGTH = 64;
const AUTO_CASH_OUT = '2.00';

export async function seedPromotions(
  prisma: PrismaClient,
  options: { now?: Date } = {},
): Promise<{ window: string; personas: number; rounds: number; bets: number }> {
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  const now = options.now ?? new Date();
  const { startsAt, endsAt } = tournamentWindow(now);

  // 1) the tournament window (the API creates it on demand too)
  await prisma.$executeRaw`
    INSERT INTO promo_tournaments (id, slug, game_slug, title, starts_at, ends_at, prize_pool, tiers, top_paid, terms_version, status, created_at)
    VALUES (gen_random_uuid(), ${TOURNAMENT.slug}, ${TOURNAMENT.gameSlug}, ${TOURNAMENT.title}, ${startsAt}, ${endsAt},
            ${TOURNAMENT.prizePool}::numeric, ${JSON.stringify(TOURNAMENT.prizeTiers)}::jsonb, ${TOURNAMENT.topPaid},
            ${PROMO_TERMS_VERSION}, 'scheduled', now())
    ON CONFLICT (slug, starts_at) DO NOTHING`;

  // 2) the personas (fictional DEMO players who opted in to the public boards)
  const personaIds = new Map<string, string>();
  for (const [i, p] of PERSONAS.entries()) {
    // The main DEMO seed already creates these fictional handles (winners / feeds): reuse them, create only if absent.
    const user =
      (await prisma.user.findFirst({ where: { handle: p.handle, isDemo: true } })) ??
      (await prisma.user.create({
        data: {
          privyUserId: `did:privy:demo-persona-${p.handle}`,
          publicId: `GP-D9${String(i + 1).padStart(4, '0')}`,
          handle: p.handle,
          status: 'active',
          onboardedAt: now,
          isDemo: true,
        },
      }));
    // The tournament board names a player only through the ONE community opt-in ("Show me on public boards"); the
    // fictional personas opt in by their chosen handle, like seed-community does. Never overwritten (`update: {}`).
    await prisma.communityPreference.upsert({
      where: { userId: user.id },
      create: { userId: user.id, showOnPublicBoards: true, nameStyle: 'handle' },
      update: {},
    });
    personaIds.set(p.handle, user.id);
  }

  // 3) a verifiable, inactive chain with the week's rounds (skipped when this week's chain exists)
  const weekKey = startsAt.toISOString().slice(0, 10);
  const terminal = sha256(`demo-promotions-chain:${weekKey}`);
  const salt = sha256(`demo-promotions-salt:${weekKey}`).slice(0, 32);
  const commitment = crash.crashCommitment(crash.chainSeedAt(terminal, CHAIN_LENGTH, 1));
  const existing = await prisma.crashChain.findUnique({ where: { commitment } });
  if (existing) return { window: weekKey, personas: PERSONAS.length, rounds: 0, bets: 0 };

  const key = Buffer.from(process.env.TOTP_ENCRYPTION_KEY ?? '', 'base64');
  const chain = await prisma.crashChain.create({
    data: {
      length: CHAIN_LENGTH,
      terminalSeedEnc: encryptSecret(terminal, key),
      commitment,
      salt,
      nextIndex: ROUNDS + 1,
      active: false,
    },
  });
  const elapsed = Math.max(60_000, now.getTime() - startsAt.getTime() - 30_000);
  let bets = 0;
  for (let k = 0; k < ROUNDS; k++) {
    const index = k + 1;
    const seed = crash.chainSeedAt(terminal, CHAIN_LENGTH, index);
    const crashPoint = crash.crashPointOf(seed, salt).crashPoint;
    // Crashes at least 2 s after the round starts, always before `now` and inside the current week.
    const crashedAt = new Date(startsAt.getTime() + Math.floor((elapsed * (k + 1)) / (ROUNDS + 1)));
    const startedAt = new Date(crashedAt.getTime() - 5_000);
    const round = await prisma.crashRound.create({
      data: {
        chainId: chain.id,
        chainIndex: index,
        status: 'crashed',
        commitment: crash.crashCommitment(seed),
        seed,
        crashPoint,
        bettingOpensAt: new Date(startedAt.getTime() - crash.CRASH_RULES.bettingMs),
        startedAt,
        crashedAt,
        nextRoundAt: new Date(crashedAt.getTime() + crash.CRASH_RULES.crashedPauseMs),
      },
    });
    const bonus: Prisma.CrashBetCreateManyInput[] = [];
    for (const p of PERSONAS) {
      const stake = roundDown(
        money(p.points)
          .plus(ROUNDS - 1)
          .div(ROUNDS),
        2,
      );
      // per-round stakes sum to ≥ the persona's points and < points + 1 per round: floor(Σ) = points
      const exact = k === ROUNDS - 1 ? money(p.points).minus(stake.times(ROUNDS - 1)) : stake;
      const cashed = money(crashPoint).gte(AUTO_CASH_OUT);
      bonus.push({
        roundId: round.id,
        userId: personaIds.get(p.handle)!,
        stake: exact.toFixed(2),
        autoCashOut: AUTO_CASH_OUT,
        status: cashed ? 'cashed_out' : 'lost',
        cashOutMultiplier: cashed ? AUTO_CASH_OUT : null,
        payout: cashed ? roundDown(exact.times(AUTO_CASH_OUT), 6).toFixed() : '0',
        cashOutKind: cashed ? 'auto' : null,
        cashedOutAt: cashed
          ? new Date(startedAt.getTime() + crash.timeToReachMs(AUTO_CASH_OUT))
          : null,
        currency: 'DEMO',
        idempotencyKey: `seed-promo-${weekKey}-${index}-${p.handle}`,
        createdAt: new Date(startedAt.getTime() - 4_000),
      });
    }
    await prisma.crashBet.createMany({ data: bonus });
    bets += bonus.length;
  }
  return { window: weekKey, personas: PERSONAS.length, rounds: ROUNDS, bets };
}

async function main() {
  loadEnvFiles();
  if (process.env.DEMO_MODE !== 'true') {
    throw new Error('seed-promotions only runs with DEMO_MODE=true');
  }
  const prisma = new PrismaClient();
  try {
    const r = await seedPromotions(prisma);
    console.info(
      r.rounds
        ? `Promotions DEMO data: window ${r.window}, ${r.personas} personas, ${r.rounds} rounds, ${r.bets} bets`
        : `Promotions DEMO data already present for the week of ${r.window} — nothing to do.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /seed-promotions\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
