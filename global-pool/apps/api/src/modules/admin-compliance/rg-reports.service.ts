import { Injectable } from '@nestjs/common';
import type {
  AdminRgReportQuery,
  RgExportInput,
  RgExportResult,
  RgReportResponse,
} from '@gp/shared/schemas';
import { RG_SMALL_CELL_THRESHOLD } from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { sha256Hex, toCsv } from '../admin-ops/csv';
import { AuditService } from '../audit/audit.service';
import { canExportRg } from './exclusions.service';
import { addToBucket, isBreak, pct, suppressSmallCells, weekBuckets } from './rg-logic';

const DAY = 86_400_000;
const LIMIT_TYPES = [
  { key: 'deposit', label: 'Deposit' },
  { key: 'loss', label: 'Loss' },
  { key: 'participation', label: 'Participation' },
  { key: 'session_time', label: 'Session time' },
] as const;
const BREAK_SERIES = [
  { key: 'cooling_off', label: 'Cooling-off' },
  { key: 'self_exclusion', label: 'Self-exclusion' },
] as const;

/** Indicators a compliance team may expect that this build does not measure — said plainly, never invented. */
export const NOT_MEASURED = [
  { indicator: 'Long or night-time sessions', why: 'Play-time is tracked per player for limits, but no cohort indicator is computed.' },
  { indicator: 'Loss chasing (deposit soon after a loss)', why: 'No detector exists in this build.' },
  { indicator: 'RG interventions and their outcomes', why: 'There is no RG case or outreach workflow in this build, so no intervention is recorded.' },
  { indicator: 'Regulator submissions', why: 'Nothing is filed from this console; use the CSV export and submit through the regulator’s own channel.' },
];

/**
 * ADM-C7 — responsible-gaming reports: aggregated, anonymised indicators computed from what the platform recorded
 * (limits, breaks and exclusions, reality-check answers). Counts only — no player identities anywhere, so the same
 * view and CSV are safe for every role that may read RG. Never used to target players.
 */
@Injectable()
export class RgReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async report(admin: AuthAdmin, query: AdminRgReportQuery, now = new Date()): Promise<RgReportResponse> {
    const days = query.days;
    const from = new Date(now.getTime() - days * DAY);
    const limitKeys = LIMIT_TYPES.map((t) => t.key);
    const limitWeeks = weekBuckets(days, now, limitKeys);
    const breakWeeks = weekBuckets(days, now, BREAK_SERIES.map((b) => b.key));

    const [players, withLimit, pendingChange, stock, limitEvents, breakRows, answers] = await Promise.all([
      this.prisma.user.count({ where: { status: 'active', onboardedAt: { not: null } } }),
      this.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(*)::bigint AS n FROM (
          SELECT user_id FROM responsible_gaming_limits WHERE amount IS NOT NULL OR minutes IS NOT NULL
          UNION
          SELECT user_id FROM responsible_gaming_settings WHERE session_limit_minutes IS NOT NULL
        ) u`,
      this.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(DISTINCT user_id)::bigint AS n FROM responsible_gaming_limits
        WHERE pending_effective_at IS NOT NULL OR pending_removal = true`,
      this.prisma.$queryRaw<{ type: string; n: bigint }[]>`
        SELECT type::text AS type, COUNT(DISTINCT user_id)::bigint AS n FROM responsible_gaming_limits
        WHERE amount IS NOT NULL OR minutes IS NOT NULL GROUP BY type`,
      // new or lowered limits (applied at once); increases wait 24 h and are not counted here
      this.prisma.$queryRaw<{ at: Date; type: string | null }[]>`
        SELECT created_at AS at, metadata ->> 'type' AS type FROM audit_logs
        WHERE action = 'user.rg.limit_updated' AND created_at >= ${from}
          AND COALESCE(metadata ->> 'applied', 'immediately') = 'immediately'`,
      this.prisma.rgSelfExclusion.findMany({
        where: { createdAt: { gte: from } },
        select: { createdAt: true, duration: true },
      }),
      this.prisma.$queryRaw<{ action: string | null; n: bigint }[]>`
        SELECT metadata ->> 'action' AS action, COUNT(*)::bigint AS n FROM audit_logs
        WHERE action = 'user.rg.reality_check' AND created_at >= ${from} GROUP BY 1`,
    ]);
    const sessionLimitPlayers = await this.prisma.rgSettings.count({
      where: { sessionLimitMinutes: { not: null } },
    });
    let limitsTotal = 0;
    for (const e of limitEvents) {
      const key = e.type && (limitKeys as readonly string[]).includes(e.type) ? e.type : null;
      if (!key) continue;
      addToBucket(limitWeeks, e.at, key, 1);
      limitsTotal += 1;
    }
    let breaksTotal = 0;
    let cooling = 0;
    let selfExcl = 0;
    for (const b of breakRows) {
      const key = isBreak(b.duration) ? 'cooling_off' : 'self_exclusion';
      addToBucket(breakWeeks, b.createdAt, key, 1);
      breaksTotal += 1;
      if (key === 'cooling_off') cooling += 1;
      else selfExcl += 1;
    }
    const ans = (k: string) => Number(answers.find((a) => a.action === k)?.n ?? 0);
    const answerTotal = answers.reduce((s, a) => s + Number(a.n), 0);
    const withLimitCount = Number(withLimit[0]?.n ?? 0);
    const stockOf = (t: string) => Number(stock.find((s) => s.type === t)?.n ?? 0);
    const exact: RgReportResponse = {
      generatedAt: now.toISOString(),
      period: { from: from.toISOString(), to: now.toISOString(), days },
      kpis: {
        playersWithLimit: { count: withLimitCount, of: players, pct: pct(withLimitCount, players) },
        playersWithPendingChange: Number(pendingChange[0]?.n ?? 0),
        breaksStarted: { coolingOff: cooling, selfExclusion: selfExcl },
        realityCheckAnswers: {
          continue: ans('continue'),
          history: ans('history'),
          break: ans('break'),
          total: answerTotal,
        },
      },
      limitsSet: {
        series: LIMIT_TYPES.map((t) => ({ key: t.key, label: t.label })),
        weeks: limitWeeks,
        total: limitsTotal,
      },
      breaks: { series: BREAK_SERIES.map((b) => ({ key: b.key, label: b.label })), weeks: breakWeeks, total: breaksTotal },
      limitStock: [
        ...LIMIT_TYPES.filter((t) => t.key !== 'session_time').map((t) => ({
          type: t.key,
          label: t.label,
          players: stockOf(t.key),
        })),
        { type: 'session_time', label: 'Session time', players: stockOf('session_time') + sessionLimitPlayers },
      ],
      notMeasured: NOT_MEASURED,
      note: 'Counts only, from what the platform recorded in the period. The weekly limit counts exclude increases (they wait 24 h). Figures are never used to target players with marketing.',
      controls: { canExport: canExportRg(admin) },
      suppression: { applied: false, threshold: RG_SMALL_CELL_THRESHOLD, maskedCells: 0 },
    };
    // a count of 1 to 4 identifies a player: readers without `aml.read` (Support holds rg.read only) get those cells masked (fx12)
    return admin.permissions.includes('aml.read') ? exact : suppressSmallCells(exact);
  }

  /** Aggregates-only CSV (no identities). Reason required, watermarked, SHA-256, audited. */
  async export(admin: AuthAdmin, input: RgExportInput, meta: RequestMeta, now = new Date()): Promise<RgExportResult> {
    if (!canExportRg(admin))
      throw new AppError('FORBIDDEN', 'Regulator exports need rg.read and audit.read', {
        missingPermissions: ['rg.read', 'audit.read'].filter((p) => !admin.permissions.includes(p)),
      });
    const r = await this.report(admin, { days: input.days ?? 30 }, now);
    const header = ['section', 'period_or_item', 'key', 'value'];
    // a masked small cell is printed as "<5" (never as an empty cell or a zero)
    const cell = (v: number | null): string | number => (v === null ? `<${r.suppression.threshold}` : v);
    const data: (string | number | null)[][] = [
      ['kpi', `${r.period.days}d`, 'players_with_a_limit', cell(r.kpis.playersWithLimit.count)],
      ['kpi', `${r.period.days}d`, 'active_players', r.kpis.playersWithLimit.of],
      ['kpi', `${r.period.days}d`, 'players_with_a_limit_pct', r.kpis.playersWithLimit.count === null ? `<${r.suppression.threshold}` : r.kpis.playersWithLimit.pct],
      ['kpi', `${r.period.days}d`, 'players_with_pending_limit_change', cell(r.kpis.playersWithPendingChange)],
      ['kpi', `${r.period.days}d`, 'reality_check_continue', cell(r.kpis.realityCheckAnswers.continue)],
      ['kpi', `${r.period.days}d`, 'reality_check_history', cell(r.kpis.realityCheckAnswers.history)],
      ['kpi', `${r.period.days}d`, 'reality_check_break', cell(r.kpis.realityCheckAnswers.break)],
      ...r.limitsSet.weeks.flatMap((w) => Object.entries(w.values).map(([k, v]) => ['limits_set', w.weekStart, k, cell(v)] as (string | number)[])),
      ...r.breaks.weeks.flatMap((w) => Object.entries(w.values).map(([k, v]) => ['breaks_started', w.weekStart, k, cell(v)] as (string | number)[])),
      ...r.limitStock.map((s) => ['limit_stock', 'now', s.type, cell(s.players)] as (string | number)[]),
    ];
    const watermark = `# GLOBAL POOL (DEMO / testnet) · responsible-gaming report · ${r.period.days} days to ${now.toISOString()} · exported by ${admin.name} · aggregates only, no player identities${r.suppression.applied ? ` · cells below ${r.suppression.threshold} are masked ("<${r.suppression.threshold}")` : ''}`;
    const csv = `${watermark}\r\n${toCsv(header, data)}`;
    const sha256 = sha256Hex(csv);
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: 'compliance.rg_exported',
      targetType: 'report',
      targetId: 'rg_report',
      reason: input.reason,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { dataset: 'rg_report', days: r.period.days, rows: data.length, includePersonalData: false, sha256, smallCellsMasked: r.suppression.maskedCells },
    });
    return {
      fileName: `globalpool-rg-report-${r.period.days}d-${now.toISOString().slice(0, 10)}.csv`,
      dataset: 'rg_report',
      rows: data.length,
      bytes: Buffer.byteLength(csv, 'utf8'),
      sha256,
      includePersonalData: false,
      generatedAt: now.toISOString(),
      auditSeq: entry.seq,
      contentType: 'text/csv; charset=utf-8',
      csv,
    };
  }
}
