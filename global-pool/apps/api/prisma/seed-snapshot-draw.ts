/**
 * GLOBAL POOL — verifiable draw for the latest settled DEMO history round (P4-J63). Runs only with DEMO_MODE=true.
 *
 *   DEMO_MODE=true pnpm --filter @gp/api exec tsx prisma/seed-snapshot-draw.ts
 *
 * For a DEMO database that was seeded before the main seed did this itself: gives the latest settled history snapshot
 * (#1,247) its entry list, a fixed DEV-mock randomness request and the winners' entry links, so
 * `GET /pool/rounds/1247/verify` recomputes the stored winners (`recomputed.matchesStoredWinners: true`) and the web
 * verifier passes. Idempotent and additive: a round that already has a draw record is left alone. It writes NO ledger
 * posting, transaction, prize claim or balance and never changes a prize amount (it refuses to run if the draw function
 * disagrees with a stored amount). It does not touch apps/api/.dev/*.json. See src/modules/pool/demo-snapshot-draw.ts.
 */
import { PrismaClient } from '@prisma/client';
import { DEMO, formatRoundNumber } from '@gp/shared';

import { loadEnvFiles } from '../src/config/load-env';
import type { PrismaService } from '../src/infra/prisma/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { materialiseSnapshotDraw } from '../src/modules/pool/demo-snapshot-draw';

loadEnvFiles();
const prisma = new PrismaClient();

async function main() {
  if (process.env.DEMO_MODE !== 'true') {
    console.info('DEMO_MODE is not "true" — skipping.');
    return;
  }
  if (process.env.REAL_MONEY_ENABLED === 'true')
    throw new Error('Refusing to seed DEMO data with REAL_MONEY_ENABLED=true');
  const latest = DEMO.previousRounds.find((r) => r.status === 'settled');
  if (!latest) throw new Error('No settled DEMO history round in @gp/shared');
  const audit = new AuditService(prisma as unknown as PrismaService);
  const res = await prisma.$transaction(
    (tx) => materialiseSnapshotDraw(tx, { roundNumber: latest.number, audit }),
    { timeout: 300_000, maxWait: 30_000 },
  );
  console.info(`Snapshot draw ${formatRoundNumber(latest.number)}: ${JSON.stringify(res)}`);
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
