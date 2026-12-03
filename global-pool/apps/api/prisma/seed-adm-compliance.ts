/**
 * GLOBAL POOL — DEMO data for the admin Compliance screens ADM-C4 (sanctions screening), ADM-C6 (self-exclusion and
 * cooling-off) and ADM-C7 (RG limits). Runs only with DEMO_MODE=true:
 *
 *   pnpm --filter @gp/api exec tsx prisma/seed-adm-compliance.ts
 *
 * Idempotent and additive: a few breaks / exclusions and limits for DEMO crowd players and two sanctions screenings of
 * the DEMO list (marker `demo-adm-compliance-v1` in the idempotency key). It never touches the ledger, balances, deposits,
 * withdrawals, rounds or the audit log, and it writes no audit rows — nothing here pretends a player or an admin did
 * something that is not in the audit chain; these rows only give reviewers something to look at in DEMO.
 */
import { PrismaClient } from '@prisma/client';

import { loadEnvFiles } from '../src/config/load-env';

loadEnvFiles();
const prisma = new PrismaClient();
const MARKER = 'demo-adm-compliance-v1';
const HOUR = 3_600_000;

const EXCLUSIONS: { handle: string; duration: string; startedHoursAgo: number; lengthHours: number | null; reopenRequestedHoursAgo?: number }[] = [
  { handle: 'player_0301', duration: '24h', startedHoursAgo: 6, lengthHours: 24 },
  { handle: 'player_0302', duration: '7d', startedHoursAgo: 48, lengthHours: 7 * 24 },
  { handle: 'player_0303', duration: '30d', startedHoursAgo: 10 * 24, lengthHours: 30 * 24 },
  { handle: 'player_0304', duration: '6m', startedHoursAgo: 178 * 24, lengthHours: 182 * 24 },
  { handle: 'player_0305', duration: '1y', startedHoursAgo: 120 * 24, lengthHours: 365 * 24 },
  { handle: 'player_0306', duration: '5y', startedHoursAgo: 400 * 24, lengthHours: 5 * 365 * 24 },
  { handle: 'player_0307', duration: 'permanent', startedHoursAgo: 90 * 24, lengthHours: null },
  // a 1-year exclusion that ended; the player asked to come back (24 h cool-down running)
  { handle: 'player_0308', duration: '1y', startedHoursAgo: 366 * 24, lengthHours: 365 * 24, reopenRequestedHoursAgo: 5 },
];

const LIMITS: { handle: string; type: 'deposit' | 'loss' | 'participation'; period: 'day' | 'week' | 'month'; amount: string }[] = [];
for (let i = 310; i < 330; i += 1) {
  const handle = `player_0${i}`;
  LIMITS.push({ handle, type: 'deposit', period: 'week', amount: i % 2 ? '250.00' : '500.00' });
  if (i % 3 === 0) LIMITS.push({ handle, type: 'loss', period: 'month', amount: '300.00' });
}

async function main() {
  // the DEMO seeds never run against a real-money configuration (same guard as seed.ts / seed-referrals.ts; fx12, security#13)
  if (process.env.REAL_MONEY_ENABLED === 'true') {
    throw new Error('Refusing to seed: REAL_MONEY_ENABLED=true');
  }
  if (process.env.DEMO_MODE !== 'true') throw new Error('seed-adm-compliance runs only with DEMO_MODE=true');
  const now = Date.now();
  let ex = 0;
  let lim = 0;
  for (const e of EXCLUSIONS) {
    const user = await prisma.user.findFirst({ where: { handle: e.handle, isDemo: true }, select: { id: true } });
    if (!user) continue;
    if (await prisma.rgSelfExclusion.findFirst({ where: { userId: user.id } })) continue;
    const startsAt = new Date(now - e.startedHoursAgo * HOUR);
    await prisma.rgSelfExclusion.create({
      data: {
        userId: user.id,
        duration: e.duration,
        startsAt,
        endsAt: e.lengthHours === null ? null : new Date(startsAt.getTime() + e.lengthHours * HOUR),
        reopenRequestedAt: e.reopenRequestedHoursAgo ? new Date(now - e.reopenRequestedHoursAgo * HOUR) : null,
      },
    });
    ex += 1;
  }
  for (const l of LIMITS) {
    const user = await prisma.user.findFirst({ where: { handle: l.handle, isDemo: true }, select: { id: true } });
    if (!user) continue;
    const had = await prisma.rgLimit.findUnique({ where: { userId_type_period: { userId: user.id, type: l.type, period: l.period } } });
    if (had) continue;
    await prisma.rgLimit.create({ data: { userId: user.id, type: l.type, period: l.period, amount: l.amount, isDemo: true } });
    lim += 1;
  }
  const admin = await prisma.adminUser.findFirst({ where: { email: { startsWith: 'k.osei' } }, select: { id: true, name: true } });
  let scr = 0;
  if (admin) {
    for (const s of [
      { key: `${MARKER}-1`, type: 'name', value: 'Ines Velasco', entry: 'VELASCO DEMO, Ines', basis: 'Name only — 2 of 3 name parts match', score: 67, outcome: 'potential_match', status: 'needs_review' },
      { key: `${MARKER}-2`, type: 'name', value: 'Nova Kestrel Orbit', entry: null, basis: null, score: null, outcome: 'no_match_in_list', status: 'no_match' },
    ] as const) {
      if (await prisma.sanctionsScreening.findUnique({ where: { idempotencyKey: s.key } })) continue;
      await prisma.sanctionsScreening.create({
        data: {
          subjectType: s.type,
          subjectValue: s.value,
          provider: 'demo_list',
          providerLive: false,
          listName: 'GP DEMO list (fictional)',
          listVersion: 'demo-2026-11',
          matchedEntry: s.entry,
          basis: s.basis,
          score: s.score,
          outcome: s.outcome,
          status: s.status,
          requestedByAdminId: admin.id,
          requestedByName: admin.name,
          idempotencyKey: s.key,
          isDemo: true,
        },
      });
      scr += 1;
    }
  }
  console.info(`seed-adm-compliance: +${ex} breaks / exclusions, +${lim} limits, +${scr} sanctions screenings (DEMO, non-ledger)`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
