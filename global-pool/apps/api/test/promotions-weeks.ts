/**
 * Test helper: picks `n` consecutive tournament weeks (Mondays, UTC) that are really FREE — no tournament window AND no
 * Orbit Rush round at all. Tournament windows are unique and the e2e database is never reset, so a leftover (even from a run
 * that failed half-way, after it inserted bets but before its window existed) would otherwise rank in a later run's week.
 */
import type { PrismaClient } from '@prisma/client';

const DAY = 86_400_000;
const taken = new Set<number>();

export async function pickFreeWeeks(
  prisma: PrismaClient,
  n = 1,
  range: { from: number; weeks: number } = { from: Date.UTC(1990, 0, 1), weeks: 1400 },
): Promise<number> {
  for (;;) {
    const raw = range.from + Math.floor(Math.random() * range.weeks) * 7 * DAY;
    const monday = raw - ((new Date(raw).getUTCDay() + 6) % 7) * DAY;
    const span = Array.from({ length: n }, (_, i) => monday + i * 7 * DAY);
    if (span.some((m) => taken.has(m))) continue;
    // a margin of one week on both sides: the neighbours' bets (e.g. "before the window") must not exist either
    const from = new Date(monday - 7 * DAY);
    const to = new Date(monday + (n + 1) * 7 * DAY);
    const windows = await prisma.promoTournament.count({
      where: { startsAt: { gte: from, lt: to } },
    });
    const rounds = await prisma.crashRound.count({ where: { crashedAt: { gte: from, lt: to } } });
    if (windows === 0 && rounds === 0) {
      span.forEach((m) => taken.add(m));
      return monday;
    }
  }
}
