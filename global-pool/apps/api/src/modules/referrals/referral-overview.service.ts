import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import {
  ACTIVE_WINDOW_DAYS,
  REFERRAL_CHANNEL_LABEL,
  REFERRAL_CHANNELS,
  REFERRAL_PROGRAM,
  changePercent,
  dayKey,
  lastDays,
  ratioPercent,
  statsWindow,
  sumAmounts,
  type KycLevelKey,
  type OverviewView,
  type ReferralChannel,
  type StatKpi,
  type StatsRange,
  type StatsView,
} from '@gp/shared/referrals';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { TotpService } from '../security/totp.service';
import { ReferralAccrualService } from './referral-accrual.service';
import { ReferralAttributionService } from './referral-attribution.service';
import { ReferralCodesService } from './referral-codes.service';
import { ReferralEligibilityService } from './referral-eligibility.service';
import { ReferralLedgerService } from './referral-ledger.service';
import { amountOf, baseView, buildRequirements } from './referrals-common';

const DAY_MS = 86_400_000;

/** Overview (USR-R1) and statistics (USR-R2). Every number comes from rows; nothing is estimated. */
@Injectable()
export class ReferralOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: ReferralCodesService,
    private readonly attribution: ReferralAttributionService,
    private readonly accrual: ReferralAccrualService,
    private readonly ledger: ReferralLedgerService,
    private readonly eligibility: ReferralEligibilityService,
    private readonly totp: TotpService,
  ) {}

  async kycLevel(userId: string): Promise<KycLevelKey> {
    const p = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { kycLevel: true },
    });
    return p?.kycLevel ?? 'none';
  }

  async overview(user: AuthUser, req?: GpRequest, now = new Date()): Promise<OverviewView> {
    await this.accrual.accrue(user.id);
    const [code, attribution, eligibility, summary, kyc, twoFactor, open] = await Promise.all([
      this.codes.ensure(user.id),
      this.attribution.mine(user.id),
      this.eligibility.forUser(user, req),
      this.ledger.summary(user.id),
      this.kycLevel(user.id),
      this.totp.status({ userId: user.id }),
      this.prisma.referralPayoutRequest.count({
        where: { userId: user.id, status: { in: ['requested', 'approved'] } },
      }),
    ]);
    const since30 = new Date(now.getTime() - 30 * DAY_MS);
    const [clicks, clicks30, signUps, signUps30, verified, activeRows] = await Promise.all([
      this.prisma.referralClick.count({ where: { referrerUserId: user.id } }),
      this.prisma.referralClick.count({
        where: { referrerUserId: user.id, createdAt: { gte: since30 } },
      }),
      this.prisma.referral.count({ where: { referrerUserId: user.id, status: { not: 'void' } } }),
      this.prisma.referral.count({
        where: { referrerUserId: user.id, status: { not: 'void' }, createdAt: { gte: since30 } },
      }),
      this.prisma.referral.count({
        where: { referrerUserId: user.id, status: { not: 'void' }, qualifiedAt: { not: null } },
      }),
      this.activePlayers(user.id, now),
    ]);
    const requirements = buildRequirements({
      available: summary.available,
      kyc,
      twoFactorEnabled: twoFactor.enabled,
      openRequest: open > 0,
      eligibility,
    });
    return {
      ...baseView(now, eligibility),
      code,
      attribution,
      kpis: {
        clicks: { total: clicks, last30: clicks30 },
        signUps: {
          total: signUps,
          last30: signUps30,
          ofClicksPercent: ratioPercent(signUps, clicks),
        },
        verified: { total: verified, unverified: Math.max(0, signUps - verified) },
        active: { total: activeRows.active },
      },
      earnings: summary,
      payout: {
        canRequest: requirements.every((r) => r.met),
        requirements,
        rules: {
          minimum: REFERRAL_PROGRAM.minimumPayout,
          fee: REFERRAL_PROGRAM.payoutFee,
          kycLevel: REFERRAL_PROGRAM.minKycToPayout,
          currentKyc: kyc,
          twoFactorEnabled: twoFactor.enabled,
          stepUpPurpose: 'referral_payout',
        },
      },
    };
  }

  /** Invitees that made a qualifying entry in the last 30 days (active) and the verified ones (qualified). */
  async activePlayers(
    referrerUserId: string,
    now: Date,
  ): Promise<{ active: number; verified: number }> {
    const since = new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY_MS);
    const rows = await this.prisma.$queryRaw<{ active: number; verified: number }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM fee_ledger f JOIN rounds rd ON rd.id = f.round_id
                WHERE f.user_id = r.referred_user_id AND f.kind = 'platform_entry_fee' AND f.created_at >= ${utcTs(since)}
                  AND f.created_at >= r.qualified_at AND f.created_at < r.created_at + interval '12 months'
                  AND rd.status::text <> 'cancelled'))::int AS active,
             count(*)::int AS verified
        FROM referrals r
       WHERE r.referrer_user_id = ${referrerUserId}::uuid AND r.status = 'active' AND r.qualified_at IS NOT NULL`);
    return { active: rows[0]?.active ?? 0, verified: rows[0]?.verified ?? 0 };
  }

  // ── statistics ────────────────────────────────────────────────────────────────────────────────

  private async cohort(referrerUserId: string, from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<
      { sign_ups: number; verified: number; first_entry: number }[]
    >(Prisma.sql`
      SELECT count(*)::int AS sign_ups,
             count(*) FILTER (WHERE r.qualified_at IS NOT NULL)::int AS verified,
             count(*) FILTER (WHERE r.qualified_at IS NOT NULL AND EXISTS (
               SELECT 1 FROM fee_ledger f JOIN rounds rd ON rd.id = f.round_id
                WHERE f.user_id = r.referred_user_id AND f.kind = 'platform_entry_fee'
                  AND f.created_at >= r.qualified_at AND f.created_at < r.created_at + interval '12 months'
                  AND rd.status::text <> 'cancelled'))::int AS first_entry
        FROM referrals r
       WHERE r.referrer_user_id = ${referrerUserId}::uuid AND r.status <> 'void'
         AND r.created_at >= ${utcTs(from)} AND r.created_at < ${utcTs(to)}`);
    const r = rows[0];
    return {
      signUps: r?.sign_ups ?? 0,
      verified: r?.verified ?? 0,
      firstEntry: r?.first_entry ?? 0,
    };
  }

  async stats(
    user: AuthUser,
    range: StatsRange,
    req?: GpRequest,
    now = new Date(),
  ): Promise<StatsView> {
    await this.accrual.accrue(user.id);
    const w = statsWindow(range, now);
    const [eligibility, clicksNow, clicksPrev, cohortNow, cohortPrev] = await Promise.all([
      this.eligibility.forUser(user, req),
      this.prisma.referralClick.count({
        where: { referrerUserId: user.id, createdAt: { gte: w.from, lt: w.to } },
      }),
      this.prisma.referralClick.count({
        where: { referrerUserId: user.id, createdAt: { gte: w.previousFrom, lt: w.previousTo } },
      }),
      this.cohort(user.id, w.from, w.to),
      this.cohort(user.id, w.previousFrom, w.previousTo),
    ]);
    const earnedSum = async (from: Date, to: Date) => {
      const a = await this.prisma.referralCommission.aggregate({
        where: {
          referrerUserId: user.id,
          status: 'accrued',
          roundSettledAt: { gte: from, lt: to },
        },
        _sum: { amount: true },
      });
      return a._sum.amount?.toFixed() ?? '0';
    };
    const [earnedNow, earnedPrev] = await Promise.all([
      earnedSum(w.from, w.to),
      earnedSum(w.previousFrom, w.previousTo),
    ]);
    const kpi = (value: number | string, previous: number | string): StatKpi => ({
      value: typeof value === 'number' ? String(value) : amountOf(value),
      previous: typeof previous === 'number' ? String(previous) : amountOf(previous),
      changePercent: changePercent(value, previous),
    });

    // per-day earnings (UTC day of the round's settlement) + pending (commission of rounds still open, by draw day)
    const days = lastDays(now, w.days);
    const daily = new Map(
      days.map((d) => [d, { amount: [] as string[], pending: [] as string[] }]),
    );
    const accrued = await this.prisma.referralCommission.findMany({
      where: {
        referrerUserId: user.id,
        status: 'accrued',
        roundSettledAt: { gte: w.from, lt: w.to },
      },
      select: { roundSettledAt: true, amount: true },
    });
    for (const a of accrued) daily.get(dayKey(a.roundSettledAt))?.amount.push(a.amount.toFixed());
    const [pendingRows, cancelledRows] = await Promise.all([
      this.ledger.pendingRows(user.id),
      this.ledger.feeRows(user.id, ['cancelled']),
    ]);
    for (const p of pendingRows) {
      // Shown on the day the round closes (draws); a round that closes later today / in the future sits on today.
      const at = p.closesAt > now || p.closesAt < w.from ? now : p.closesAt;
      daily.get(dayKey(at))?.pending.push(p.commission);
    }
    const notes: StatsView['notes'] = [];
    const seenCancelled = new Set<number>();
    for (const c of cancelledRows) {
      const at = c.cancelledAt ?? c.closesAt;
      if (at >= w.from && at < w.to && !seenCancelled.has(c.roundNumber)) {
        seenCancelled.add(c.roundNumber);
        notes.push({
          date: dayKey(at),
          kind: 'cancelled',
          text: `Round #${c.roundNumber} was cancelled — fees refunded, so no commission`,
        });
      }
    }
    const pendingTotal = sumAmounts(pendingRows.map((p) => p.commission));
    if (money(pendingTotal).gt(0)) {
      const next = [...new Set(pendingRows.map((p) => p.roundNumber))].sort((a, b) => b - a);
      notes.push({
        date: dayKey(now),
        kind: 'pending',
        text: `${amountOf(pendingTotal)} pending until round${next.length > 1 ? 's' : ''} ${next.map((n) => `#${n}`).join(', ')} settle${next.length > 1 ? '' : 's'}`,
      });
    }

    // channels
    const clickRows = await this.prisma.referralClick.groupBy({
      by: ['channel'],
      where: { referrerUserId: user.id, createdAt: { gte: w.from, lt: w.to } },
      _count: { _all: true },
    });
    const signUpRows = await this.prisma.referral.groupBy({
      by: ['channel'],
      where: {
        referrerUserId: user.id,
        status: { not: 'void' },
        createdAt: { gte: w.from, lt: w.to },
      },
      _count: { _all: true },
    });
    const channels = REFERRAL_CHANNELS.map((channel: ReferralChannel) => {
      const clicks = clickRows.find((r) => r.channel === channel)?._count._all ?? 0;
      const signUps = signUpRows.find((r) => r.channel === channel)?._count._all ?? 0;
      return {
        channel,
        label: REFERRAL_CHANNEL_LABEL[channel],
        clicks,
        signUps,
        conversionPercent: ratioPercent(signUps, clicks),
      };
    }).filter((c) => c.clicks > 0 || c.signUps > 0);
    const active = await this.activePlayers(user.id, now);

    return {
      ...baseView(now, eligibility),
      range,
      from: w.from.toISOString(),
      to: w.to.toISOString(),
      previousFrom: w.previousFrom.toISOString(),
      previousTo: w.previousTo.toISOString(),
      kpis: {
        clicks: kpi(clicksNow, clicksPrev),
        signUps: kpi(cohortNow.signUps, cohortPrev.signUps),
        verified: kpi(cohortNow.verified, cohortPrev.verified),
        earned: kpi(earnedNow, earnedPrev),
      },
      signUpsOfClicksPercent: ratioPercent(cohortNow.signUps, clicksNow),
      verifiedOfSignUpsPercent: ratioPercent(cohortNow.verified, cohortNow.signUps),
      pendingTotal: amountOf(pendingTotal),
      funnel: [
        {
          key: 'clicks',
          label: 'Link clicks',
          value: clicksNow,
          note: 'Unique devices, once per day',
        },
        {
          key: 'signUps',
          label: 'Sign-ups',
          value: cohortNow.signUps,
          note: `${ratioPercent(cohortNow.signUps, clicksNow) ?? '—'}${ratioPercent(cohortNow.signUps, clicksNow) ? '%' : ''} of clicks`,
        },
        {
          key: 'verified',
          label: 'KYC verified',
          value: cohortNow.verified,
          note: `${ratioPercent(cohortNow.verified, cohortNow.signUps) ?? '—'}${ratioPercent(cohortNow.verified, cohortNow.signUps) ? '%' : ''} of sign-ups`,
        },
        {
          key: 'firstEntry',
          label: 'First qualifying entry',
          value: cohortNow.firstEntry,
          note: `${ratioPercent(cohortNow.firstEntry, cohortNow.verified) ?? '—'}${ratioPercent(cohortNow.firstEntry, cohortNow.verified) ? '%' : ''} of verified`,
        },
      ],
      daily: days.map((date) => {
        const d = daily.get(date)!;
        return {
          date,
          amount: amountOf(sumAmounts(d.amount)),
          pending: amountOf(sumAmounts(d.pending)),
        };
      }),
      dailyTotal: amountOf(earnedNow),
      notes,
      channels,
      active: { count: active.active, verified: active.verified },
    };
  }
}
