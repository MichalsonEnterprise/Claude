import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PROMOTION_PROGRAMMES,
  PROGRAMME_HREF,
  PROGRAMME_LABEL,
  PROGRAMME_TYPE_LABEL,
  programmeKeyTerms,
  type ReferralCampaignContent,
} from '@gp/shared/schemas';
import { REFERRAL_PROGRAM } from '@gp/shared/referrals';

import { notFound } from '../../common/errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { credits, maskHandle, sharePct } from './growth-common';
import { itemRef } from './marketing-model';

type Dtext = { toString(): string } | null;

/** The transactional / security / safer-gambling messages the platform sends on its own. Read-only: none is an admin setting. */
const SYSTEM_TEMPLATES = [
  { key: 'deposit.credited', title: 'Deposit credited', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'deposit.detected', title: 'Deposit detected', category: 'Transactional', channels: 'In-app', rule: 'always_sent' },
  { key: 'withdrawal.under_review', title: 'Withdrawal under review', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'withdrawal.confirmed', title: 'Withdrawal confirmed', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'round.prize_won', title: 'Prize settled', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'round.cancelled', title: 'Round cancelled — refunds owed', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'kyc.approved', title: 'KYC approved', category: 'Transactional', channels: 'In-app · email', rule: 'always_sent' },
  { key: 'security.2fa', title: 'Two-step sign-in changed', category: 'Security', channels: 'In-app · email', rule: 'cannot_disable' },
  { key: 'account.restriction', title: 'Account restriction notice', category: 'Security', channels: 'In-app · email', rule: 'cannot_disable' },
  { key: 'rg.reality_check', title: 'Reality check', category: 'Safer gambling', channels: 'In-app', rule: 'player_sets_interval' },
  { key: 'rg.limit_changed', title: 'Limit change confirmation', category: 'Safer gambling', channels: 'In-app · email', rule: 'cannot_disable' },
] as const;
const RULE_LABEL = {
  always_sent: 'Always sent',
  cannot_disable: 'Cannot be disabled',
  player_sets_interval: 'Player sets interval',
} as const;

/** Read-only insight panels of the Marketing screens: programme terms, system templates, referral-campaign results. */
@Injectable()
export class MarketingInsightsService {
  constructor(private readonly prisma: PrismaService) {}

  programmes() {
    return PROMOTION_PROGRAMMES.map((p) => ({
      programme: p,
      label: PROGRAMME_LABEL[p],
      type: PROGRAMME_TYPE_LABEL[p],
      href: PROGRAMME_HREF[p],
      keyTerms: programmeKeyTerms(p),
    }));
  }

  templates() {
    return {
      system: SYSTEM_TEMPLATES.map((t) => ({ ...t, rule: RULE_LABEL[t.rule], ruleKey: t.rule })),
      note: 'Transactional, security and safer-gambling messages go out regardless of marketing choices and are not editable here. Variables are filled from live data — never typed by hand.',
    };
  }

  async referralCampaignStats(id: string, now = new Date()) {
    const item = await this.prisma.marketingItem.findUnique({ where: { id }, include: { versions: true } });
    if (!item || item.kind !== 'referral_campaign') throw notFound('Referral campaign');
    const v =
      item.versions.find((x) => x.version === item.liveVersion) ??
      item.versions.reduce((a, b) => (b.version > a.version ? b : a));
    const c = v.content as unknown as ReferralCampaignContent;
    const from = c.schedule?.startsAt ? new Date(c.schedule.startsAt) : v.createdAt;
    const endsAt = c.schedule?.endsAt ? new Date(c.schedule.endsAt) : null;
    const to = endsAt && endsAt < now ? endsAt : now;
    const ch = c.shareChannel !== 'all' ? Prisma.sql`AND r.channel = ${c.shareChannel}` : Prisma.empty;
    const chClick = c.shareChannel !== 'all' ? Prisma.sql`AND channel = ${c.shareChannel}` : Prisma.empty;
    const win = Prisma.sql`r.created_at >= ${utcTs(from)} AND r.created_at < ${utcTs(to)}`;

    const [clicks, funnel, top] = await Promise.all([
      this.prisma.$queryRaw<{ n: number; referrers: number }[]>(Prisma.sql`
        SELECT count(*)::int AS n, count(DISTINCT referrer_user_id)::int AS referrers FROM referral_clicks
         WHERE created_at >= ${utcTs(from)} AND created_at < ${utcTs(to)} ${chClick}`),
      this.prisma.$queryRaw<{ signups: number; qualified: number; held: number; voided: number; commission: Dtext }[]>(Prisma.sql`
        SELECT count(*)::int AS signups,
               count(*) FILTER (WHERE r.qualified_at IS NOT NULL)::int AS qualified,
               count(*) FILTER (WHERE r.status = 'under_review')::int AS held,
               count(*) FILTER (WHERE r.status = 'void')::int AS voided,
               COALESCE((SELECT sum(cm.amount) FROM referral_commissions cm JOIN referrals r2 ON r2.id = cm.referral_id
                          WHERE cm.status = 'accrued' AND r2.created_at >= ${utcTs(from)} AND r2.created_at < ${utcTs(to)}
                            ${c.shareChannel !== 'all' ? Prisma.sql`AND r2.channel = ${c.shareChannel}` : Prisma.empty}), 0) AS commission
          FROM referrals r WHERE ${win} ${ch}`),
      this.prisma.$queryRaw<{ handle: string | null; public_id: string; signups: number; qualified: number; commission: Dtext }[]>(Prisma.sql`
        SELECT u.handle, u.public_id, count(*)::int AS signups, count(*) FILTER (WHERE r.qualified_at IS NOT NULL)::int AS qualified,
               COALESCE((SELECT sum(cm.amount) FROM referral_commissions cm JOIN referrals r2 ON r2.id = cm.referral_id
                          WHERE cm.status = 'accrued' AND r2.referrer_user_id = r.referrer_user_id
                            AND r2.created_at >= ${utcTs(from)} AND r2.created_at < ${utcTs(to)}), 0) AS commission
          FROM referrals r JOIN users u ON u.id = r.referrer_user_id
         WHERE ${win} ${ch}
         GROUP BY r.referrer_user_id, u.handle, u.public_id ORDER BY qualified DESC, signups DESC, u.public_id LIMIT 6`),
    ]);
    const k = clicks[0]!;
    const f = funnel[0]!;
    const base = Math.max(k.n, f.signups, 1);
    const bar = (n: number) => Math.max(n > 0 ? 1 : 0, Math.round((n * 100) / base));
    return {
      id,
      ref: itemRef(item),
      name: c.name,
      shareChannel: c.shareChannel,
      window: { from: from.toISOString(), to: to.toISOString(), ended: !!endsAt && endsAt <= now, open: !endsAt },
      currency: 'DEMO' as const,
      label: 'DEMO credits · no cash value',
      reward: {
        rule: `The standard programme: ${REFERRAL_PROGRAM.ratePercent}% of the platform fee for ${REFERRAL_PROGRAM.earningMonths} months, in DEMO credits. A campaign adds no extra reward and changes no rate.`,
        minKyc: REFERRAL_PROGRAM.minKycToEarn,
      },
      funnel: [
        { key: 'clicks', label: 'Invite link visits', count: k.n, note: `by ${k.referrers} affiliates`, barPct: bar(k.n) },
        { key: 'signups', label: 'Sign-ups', count: f.signups, note: `${sharePct(f.signups, k.n)}% of visits`, barPct: bar(f.signups) },
        { key: 'qualified', label: 'KYC level 1 verified', count: f.qualified, note: `${sharePct(f.qualified, f.signups)}% of sign-ups`, barPct: bar(f.qualified) },
      ],
      commission: credits(f.commission),
      blocked: { held: f.held, voided: f.voided },
      top: top.map((t) => ({
        handle: t.handle,
        publicId: t.public_id,
        masked: maskHandle(t.handle, t.public_id),
        signups: t.signups,
        qualified: t.qualified,
        commission: credits(t.commission),
      })),
    };
  }
}
