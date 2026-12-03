import { Injectable } from '@nestjs/common';
import type { GrowthExport } from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { AuditService } from '../audit/audit.service';
import { sha256Hex, toCsv, type CsvValue } from '../admin-ops/csv';
import { AffiliateFraudService } from './affiliate-fraud.service';
import { AffiliatePayoutsService } from './affiliate-payouts.service';
import { AffiliatesReadService } from './affiliates-read.service';
import { MarketingAudienceService, canSeeSelfExclusion } from './marketing-audience.service';
import { maskHandle } from './growth-common';

/** Hard cap of one export (rows). A larger result is CUT at the cap and says so (`truncated`, a last line in the file, the audit row). */
export const EXPORT_ROW_CAP = 2000;
const PAGE = 100;

interface Collected<T> {
  rows: T[];
  total: number;
  truncated: boolean;
}

/**
 * Exports of the Affiliates screens (and the aggregate consent report of Notifications): permission `reports.export` plus
 * `affiliates.read` / `marketing.promotions.read`, a written reason, handles masked to their first character, a HARD row cap
 * with an explicit `truncated` flag, a SHA-256 of the file and a hash-chained audit row. DEMO credits only. The consent report
 * is counts only — never an individual, and the self-exclusion counts only for roles that may read the register.
 *
 * The work is bounded (verify wave 3, security#10): at most EXPORT_ROW_CAP rows are read, in pages of 100, whatever the
 * dataset holds; the file says when it was cut, so a partial file is never mistaken for the complete one.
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

  /** Pages through a list endpoint until the cap; `total` is the real size so the cut is reported, never hidden. */
  private async collect<T>(
    page: (n: number) => Promise<{ items: T[]; total: number }>,
    cap: number,
  ): Promise<Collected<T>> {
    const first = await page(1);
    const rows = [...first.items];
    const pages = Math.ceil(first.total / PAGE);
    for (let n = 2; n <= pages && rows.length < cap; n++) rows.push(...(await page(n)).items);
    return { rows: rows.slice(0, cap), total: first.total, truncated: first.total > cap };
  }

  /** `cap` is the hard row cap (EXPORT_ROW_CAP; a smaller one only in tests). */
  async export(admin: AuthAdmin, input: GrowthExport, meta: RequestMeta, now = new Date(), cap = EXPORT_ROW_CAP) {
    const needs = input.dataset === 'consent' ? 'marketing.promotions.read' : 'affiliates.read';
    for (const p of [needs, 'reports.export'] as const) {
      if (!admin.permissions.includes(p)) {
        throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [p] });
      }
    }
    let header: string[] = [];
    let rows: CsvValue[][] = [];
    let total = 0;
    let truncated = false;
    switch (input.dataset) {
      case 'affiliates': {
        const c = await this.collect((page) => this.read.list({ page, pageSize: PAGE, sort: 'commission' }, now), cap);
        ({ total, truncated } = c);
        // the referral CODE starts with the first letters of the owner's handle (docs/REFERRALS.md): it is NOT exported, so the
        // masked handle stays masked; the public id identifies the affiliate
        header = ['public_id', 'handle', 'status', 'players', 'qualified_30d', 'fee_basis_month_demo_credits', 'commission_month_demo_credits', 'commission_total_demo_credits', 'held_referrals', 'open_cases'];
        rows = c.rows.map((a) => [a.publicId, maskHandle(a.handle, a.publicId), a.status, a.players, a.qualified30, a.feesMonth, a.commissionMonth, a.commissionTotal, a.heldReferrals, a.openCases]);
        break;
      }
      case 'commissions': {
        let month = input.month ?? '';
        const c = await this.collect(async (page) => {
          const res = await this.read.commissions({ ...(input.month ? { month: input.month } : {}), page, pageSize: PAGE }, now);
          month = res.period.month;
          return res;
        }, cap);
        ({ total, truncated } = c);
        header = ['month', 'public_id', 'handle', 'status', 'referrals', 'entries', 'platform_fee_basis_demo_credits', 'commission_demo_credits', 'skipped_rows'];
        rows = c.rows.map((a) => [month, a.publicId, maskHandle(a.handle, a.publicId), a.status, a.referrals, a.entries, a.feeBasis, a.commission, a.skipped]);
        break;
      }
      case 'payouts': {
        const c = await this.collect((page) => this.payouts.list(admin, { page, pageSize: PAGE }, now), cap);
        ({ total, truncated } = c);
        header = ['reference', 'public_id', 'handle', 'amount_demo_credits', 'status', 'requested_at_utc', 'decided_at_utc', 'kyc_at_request'];
        rows = c.rows.map((p) => [p.reference, p.affiliate.publicId, maskHandle(p.affiliate.handle, p.affiliate.publicId), p.amount, p.status, p.requestedAt, p.decidedAt ?? '', p.kycAtRequest]);
        break;
      }
      case 'fraud': {
        const c = await this.collect((page) => this.fraud.list({ page, pageSize: PAGE }, now), cap);
        ({ total, truncated } = c);
        header = ['case', 'rule', 'severity', 'status', 'affiliate', 'invited_player', 'referral_status', 'opened_at_utc', 'decided_at_utc'];
        rows = c.rows.map((f) => [f.ref, f.rule, f.severity, f.status, maskHandle(f.affiliate.handle, f.affiliate.publicId), maskHandle(f.referred.handle, f.referred.publicId), f.referralStatus ?? '', f.openedAt, f.decidedAt ?? '']);
        break;
      }
      case 'consent': {
        const see = canSeeSelfExclusion(admin.permissions);
        const r = await this.audience.consentReport({ seeSelfExclusion: see }, now);
        header = ['metric', 'accounts'];
        rows = [
          ['active_accounts', r.accounts],
          ['marketing_opt_in', r.optedIn],
          ['in_app_marketing_enabled', r.channels.inApp],
          ['email_marketing_enabled', r.channels.email],
          ['push_marketing_enabled', r.channels.push],
          // RG data: only for roles that may read the self-exclusion register
          ...(see
            ? ([
                ['self_excluded_or_cooling_off', r.selfExcludedOrCoolingOff],
                ['self_excluded_but_opted_in', r.selfExcludedButOptedIn],
              ] as CsvValue[][])
            : []),
        ];
        total = rows.length;
        break;
      }
    }
    const shown = rows.length;
    const lines: string[] = [toCsv(header, rows)];
    if (truncated) {
      // the cut is part of the FILE: a partial export can never be mistaken for the complete one
      lines.push(`# TRUNCATED: the first ${shown} of ${total} rows (hard cap ${cap}). Narrow the filter and export again.\r\n`);
    }
    const content = lines.join('');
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
      metadata: {
        dataset: input.dataset,
        month: input.month ?? null,
        rows: shown,
        totalRows: total,
        truncated,
        rowCap: cap,
        sha256: hash,
        currency: 'DEMO',
      },
    });
    return {
      filename: `global-pool-${input.dataset}${input.month ? `-${input.month}` : ''}-${now.toISOString().slice(0, 10)}.csv`,
      contentType: 'text/csv; charset=utf-8',
      rows: shown,
      totalRows: total,
      truncated,
      rowCap: cap,
      sha256: hash,
      auditSeq: entry.seq,
      watermark: `Exported by ${admin.name} on ${now.toISOString()} — DEMO credits, no cash value${truncated ? ` — TRUNCATED to the first ${shown} of ${total} rows` : ''}`,
      content,
    };
  }
}
