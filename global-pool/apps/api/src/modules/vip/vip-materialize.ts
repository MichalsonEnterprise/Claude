import { Prisma } from '@prisma/client';
import {
  VIP_REWARDS,
  VIP_TERMS_VERSION,
  monthPeriod,
  monthlyRewardAmount,
  rewardExpiry,
  tierForPoints,
  weekPeriod,
  weeklyRewardAmount,
} from '@gp/shared/vip';

import { utcTs } from '../../infra/prisma/utc';

/** The slice of a Prisma client / transaction this file needs (so the DEMO seed can use it without Nest). */
type Db = Prisma.TransactionClient;

interface PeriodRow {
  key: string;
  points: number;
  status: number;
}

/**
 * Turns every CALCULATED weekly (Mon 10:00 UTC after the week) and monthly (1st, 10:00 UTC after the month) period of a
 * player into its reward row — a pure function of the immutable point ledger and the published rates: the tier is the
 * tier of the player's rolling 365-day status points at the END of the period, the amount is `points × rate ÷ 1,000`
 * rounded down. Idempotent (`(user, kind, period)` is unique, so a second run — or a parallel one — inserts nothing).
 * It only CREATES rewards; claiming is a separate, idempotent, eligibility-checked step. Returns how many were created.
 */
export async function materializePeriodRewards(
  db: Db,
  userId: string,
  now: Date,
  source: 'earned' | 'demo_seed' = 'earned',
): Promise<{ weekly: number; monthly: number }> {
  const weeks = await db.$queryRaw<PeriodRow[]>(Prisma.sql`
    WITH weeks AS (
      SELECT date_trunc('week', e.earned_at) AS wk, sum(e.points)::int AS pts
      FROM vip_point_entries e
      WHERE e.user_id = ${userId}::uuid AND e.points > 0
      GROUP BY 1
    )
    SELECT to_char(w.wk, 'YYYY-MM-DD') AS key, w.pts AS points,
           (SELECT COALESCE(sum(x.points), 0)::int FROM vip_point_entries x
             WHERE x.user_id = ${userId}::uuid
               AND x.earned_at > (w.wk + interval '7 days') - interval '365 days'
               AND x.earned_at < (w.wk + interval '7 days')) AS status
    FROM weeks w
    WHERE (w.wk + interval '7 days' + make_interval(hours => ${VIP_REWARDS.weeklyCalcHourUtc}::int)) <= ${utcTs(now)}
      AND NOT EXISTS (SELECT 1 FROM vip_rewards r
                       WHERE r.user_id = ${userId}::uuid AND r.kind = 'weekly'
                         AND r.period_key = to_char(w.wk, 'YYYY-MM-DD'))
    ORDER BY w.wk`);

  const months = await db.$queryRaw<PeriodRow[]>(Prisma.sql`
    WITH months AS (
      SELECT date_trunc('month', e.earned_at) AS mo, sum(e.points)::int AS pts
      FROM vip_point_entries e
      WHERE e.user_id = ${userId}::uuid AND e.points > 0
      GROUP BY 1
    )
    SELECT to_char(m.mo, 'YYYY-MM') AS key, m.pts AS points,
           (SELECT COALESCE(sum(x.points), 0)::int FROM vip_point_entries x
             WHERE x.user_id = ${userId}::uuid
               AND x.earned_at > (m.mo + interval '1 month') - interval '365 days'
               AND x.earned_at < (m.mo + interval '1 month')) AS status
    FROM months m
    WHERE (m.mo + interval '1 month' + make_interval(hours => ${VIP_REWARDS.monthlyCalcHourUtc}::int)) <= ${utcTs(now)}
      AND NOT EXISTS (SELECT 1 FROM vip_rewards r
                       WHERE r.user_id = ${userId}::uuid AND r.kind = 'monthly'
                         AND r.period_key = to_char(m.mo, 'YYYY-MM'))
    ORDER BY m.mo`);

  const data: Prisma.VipRewardCreateManyInput[] = [];
  for (const w of weeks) {
    const tier = tierForPoints(w.status);
    const amount = weeklyRewardAmount(w.points, tier);
    if (!amount) continue;
    const availableAt = weekPeriod(w.key).calculatedAt;
    data.push({
      userId,
      kind: 'weekly',
      periodKey: w.key,
      tier,
      basisPoints: w.points,
      amount,
      availableAt,
      expiresAt: rewardExpiry(availableAt),
      source,
      termsVersion: VIP_TERMS_VERSION,
    });
  }
  for (const m of months) {
    const tier = tierForPoints(m.status);
    const amount = monthlyRewardAmount(m.points, tier);
    if (!amount) continue;
    const availableAt = monthPeriod(m.key).calculatedAt;
    data.push({
      userId,
      kind: 'monthly',
      periodKey: m.key,
      tier,
      basisPoints: m.points,
      amount,
      availableAt,
      expiresAt: rewardExpiry(availableAt),
      source,
      termsVersion: VIP_TERMS_VERSION,
    });
  }
  if (data.length === 0) return { weekly: 0, monthly: 0 };
  const res = await db.vipReward.createMany({ data, skipDuplicates: true });
  const weekly = data.filter((d) => d.kind === 'weekly').length;
  return { weekly: Math.min(weekly, res.count), monthly: Math.max(0, res.count - weekly) };
}
