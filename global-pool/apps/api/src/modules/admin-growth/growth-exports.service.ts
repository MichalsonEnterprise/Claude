import { Injectable } from '@nestjs/common';
import type { GrowthExport } from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { AuditService } from '../audit/audit.service';
import { sha256Hex, toCsv, type CsvValue } from '../admin-ops/csv';
import { AffiliateFraudService } from './affiliate-fraud.service';
import { AffiliatePayoutsService } from './affiliate-payouts.service';
import { AffiliatesReadService } from './affiliates-read.service';
import { MarketingAudienceService } from './marketing-audience.service';
import { maskHandle } from './growth-common';

const LIMIT = 5000;

/**
 * Exports of the Affiliates screens (and the aggregate consent report of Notifications): permission `reports.export` plus
 * `affiliates.read` / `marketing.promotions.read`, a written reason, handles masked, a row limit, a SHA-256 of the file and a
 * hash-chained audit row. DEMO credits only. The consent report is counts only — never an individual.
 */
@Injectable()
export class GrowthExportsService {
  constructor(
    private readonly read: AffiliatesReadService,
    private readonly payouts: AffiliatePayoutsService,
    private readonly fraud: AffiliateFraudService,
    private readonly audience: MarketingAudienceService,
    private readonly audit: AuditService,
  ) {}

  async export(admin: AuthAdmin, input: GrowthExport, meta: RequestMeta, now = new Date()) {
    const needs = input.dataset === 'consent' ? 'marketing.promotions.read' : 'affiliates.read';
    for (const p of [needs, 'reports.export'] as const) {
      if (!admin.permissions.includes(p)) {
        throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [p] });
      }
    }
    let header: string[] = [];
    let rows: CsvValue[][] = [];
    switch (input.dataset) {
      case 'affiliates': {
        const res = await this.read.list({ page: 1, pageSize: 100, sort: 'commission' }, now);
        const all = [...res.items];
        for (let page = 2; page <= Math.ceil(res.total / 100) && all.length < LIMIT; page++) {
          all.push(...(await this.read.list({ page, pageSize: 100, sort: 'commission' }, now)).items);
        }
        header = ['public_id', 'handle', 'code', 'status', 'players', 'qualified_30d', 'fee_basis_month_demo_credits', 'commission_month_demo_credits', 'commission_total_demo_credits', 'held_referrals', 'open_cases'];
        rows = all.map((a) => [a.publicId, maskHandle(a.handle, a.publicId), a.code, a.status, a.players, a.qualified30, a.feesMonth, a.commissionMonth, a.commissionTotal, a.heldReferrals, a.openCases]);
        break;
      }
      case 'commissions': {
        const res = await this.read.commissions({ ...(input.month ? { month: input.month } : {}), page: 1, pageSize: 100 }, now);
        const all = [...res.items];
        for (let page = 2; page <= Math.ceil(res.total / 100) && all.length < LIMIT; page++) {
          all.push(...(await this.read.commissions({ ...(input.month ? { month: input.month } : {}), page, pageSize: 100 }, now)).items);
        }
        header = ['month', 'public_id', 'handle', 'status', 'referrals', 'entries', 'platform_fee_basis_demo_credits', 'commission_demo_credits', 'skipped_rows'];
        rows = all.map((a) => [res.period.month, a.publicId, maskHandle(a.handle, a.publicId), a.status, a.referrals, a.entries, a.feeBasis, a.commission, a.skipped]);
        break;
      }
      case 'payouts': {
        const res = await this.payouts.list(admin, { page: 1, pageSize: 100 }, now);
        const all = [...res.items];
        for (let page = 2; page <= Math.ceil(res.total / 100) && all.length < LIMIT; page++) {
          all.push(...(await this.payouts.list(admin, { page, pageSize: 100 }, now)).items);
        }
        header = ['reference', 'public_id', 'handle', 'amount_demo_credits', 'status', 'requested_at_utc', 'decided_at_utc', 'kyc_at_request'];
        rows = all.map((p) => [p.reference, p.affiliate.publicId, maskHandle(p.affiliate.handle, p.affiliate.publicId), p.amount, p.status, p.requestedAt, p.decidedAt ?? '', p.kycAtRequest]);
        break;
      }
      case 'fraud': {
        const res = await this.fraud.list({ page: 1, pageSize: 100 }, now);
        const all = [...res.items];
        for (let page = 2; page <= Math.ceil(res.total / 100) && all.length < LIMIT; page++) {
          all.push(...(await this.fraud.list({ page, pageSize: 100 }, now)).items);
        }
        header = ['case', 'rule', 'severity', 'status', 'affiliate', 'invited_player', 'referral_status', 'opened_at_utc', 'decided_at_utc'];
        rows = all.map((c) => [c.ref, c.rule, c.severity, c.status, maskHandle(c.affiliate.handle, c.affiliate.publicId), maskHandle(c.referred.handle, c.referred.publicId), c.referralStatus ?? '', c.openedAt, c.decidedAt ?? '']);
        break;
      }
      case 'consent': {
        const r = await this.audience.consentReport(now);
        header = ['metric', 'accounts'];
        rows = [
          ['active_accounts', r.accounts],
          ['marketing_opt_in', r.optedIn],
          ['in_app_marketing_enabled', r.channels.inApp],
          ['email_marketing_enabled', r.channels.email],
          ['push_marketing_enabled', r.channels.push],
          ['self_excluded_or_cooling_off', r.selfExcludedOrCoolingOff],
          ['self_excluded_but_opted_in', r.selfExcludedButOptedIn],
        ];
        break;
      }
    }
    if (rows.length >= LIMIT) {
      throw new AppError('BAD_REQUEST', `Too many rows — the limit is ${LIMIT}. Narrow the filters.`, { reason: 'export_too_large' });
    }
    const content = toCsv(header, rows);
    const hash = sha256Hex(content);
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: 'growth.export',
      targetType: 'report',
      targetId: input.dataset,
      reason: input.reason,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { dataset: input.dataset, month: input.month ?? null, rows: rows.length, sha256: hash, currency: 'DEMO' },
    });
    return {
      filename: `global-pool-${input.dataset}${input.month ? `-${input.month}` : ''}-${now.toISOString().slice(0, 10)}.csv`,
      contentType: 'text/csv; charset=utf-8',
      rows: rows.length,
      sha256: hash,
      auditSeq: entry.seq,
      watermark: `Exported by ${admin.name} on ${now.toISOString()} — DEMO credits, no cash value`,
      content,
    };
  }
}
