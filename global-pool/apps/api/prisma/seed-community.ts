/**
 * GLOBAL POOL — DEMO data for the community boards (PUB-05 Winners Hall, PUB-06 Leaderboard). Runs only with
 * DEMO_MODE=true.
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-community.ts
 *
 * Idempotent and additive. It writes ONLY the opt-in rows of the fictional DEMO players (`users.is_demo`) — the DEMO
 * seed players opt in to the public boards so the hosted demo shows data (every figure is labelled DEMO in the UI).
 * It creates no wins, no bets and no results: the boards read the settled rounds and settled DEMO bets the other
 * seeds and the engine wrote. Existing rows are never overwritten (`update: {}`), so a player who switched the boards
 * off stays off after a re-run. Real players are never opted in here: for them the setting is off until they switch it
 * on themselves in Account → Notification preferences.
 *
 * @nova.k (the signed-in DEMO player) appears under a MASKED name (n****k) to show the default style; the fictional
 * personas appear under their chosen handle, like the frames.
 */
import { PrismaClient } from '@prisma/client';

import { loadEnvFiles } from '../src/config/load-env';

/** The DEMO player shown masked. */
export const MASKED_DEMO_HANDLES: readonly string[] = ['nova.k'];

export async function seedCommunity(prisma: PrismaClient): Promise<{ optedIn: number }> {
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  // The fictional DEMO personas: players named by a settled Global Pool prize snapshot or with settled game bets (the
  // ~3,400 anonymous "crowd" players of the pool seed have neither, so they are not opted in).
  const winnerHandles = (
    await prisma.winner.findMany({
      where: { isDemo: true, handleSnapshot: { not: null } },
      select: { handleSnapshot: true },
      distinct: ['handleSnapshot'],
    })
  ).map((w) => w.handleSnapshot!);
  const users = await prisma.user.findMany({
    where: {
      isDemo: true,
      status: 'active',
      handle: { not: null },
      OR: [
        { handle: { in: winnerHandles } },
        { crashBets: { some: {} } },
        { gameSessions: { some: { results: { some: {} } } } },
      ],
    },
    select: { id: true, handle: true },
  });
  let optedIn = 0;
  for (const u of users) {
    const before = await prisma.communityPreference.findUnique({ where: { userId: u.id } });
    if (before) continue;
    await prisma.communityPreference.create({
      data: {
        userId: u.id,
        showOnPublicBoards: true,
        nameStyle: MASKED_DEMO_HANDLES.includes(u.handle ?? '') ? 'masked' : 'handle',
      },
    });
    optedIn += 1;
  }
  return { optedIn };
}

async function main() {
  loadEnvFiles();
  if (process.env.DEMO_MODE !== 'true') {
    throw new Error('seed-community only runs with DEMO_MODE=true');
  }
  const prisma = new PrismaClient();
  try {
    const r = await seedCommunity(prisma);
    console.info(`Community DEMO data: ${r.optedIn} DEMO players opted in to the public boards`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /seed-community\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
