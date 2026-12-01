import { Injectable } from '@nestjs/common';
import { GAME_EXPORT_ROW_LIMIT, type GameExport } from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { AuditService } from '../audit/audit.service';
import { maskHandle, sha256Hex, toCsv, type CsvValue } from '../admin-ops/csv';
import { CatalogueService } from './catalogue.service';
import { HistoryService } from './history.service';
import { PfService } from './pf.service';
import { StatsService } from './stats.service';

/**
 * Exports of the Games section (history, statistics, provably fair logs): permission `reports.export` + a written reason,
 * player handles masked, a row limit, a SHA-256 of the file and a hash-chained audit row that records the admin, the
 * dataset, the filters and the time (the page promises "every export is logged"). Only data the pages already show:
 * commitments and REVEALED seeds, never an active server seed.
 */
@Injectable()
export class GameExportsService {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly history: HistoryService,
    private readonly stats: StatsService,
    private readonly pf: PfService,
    private readonly audit: AuditService,
  ) {}

  async export(admin: AuthAdmin, input: GameExport, meta: RequestMeta, now = new Date()) {
    if (!admin.permissions.includes('reports.export')) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: ['reports.export'],
      });
    }
    let header: string[] = [];
    let rows: CsvValue[][] = [];
    let format: 'csv' | 'json' = 'csv';
    let json: unknown = null;
    switch (input.dataset) {
      case 'catalogue': {
        const res = await this.catalogue.list(admin, { page: 1, pageSize: 100 });
        header = [
          'game',
          'category',
          'provider',
          'engine_rules',
          'status',
          'config_version',
          'min_bet_demo_credits',
          'max_bet_demo_credits',
          'table_max_demo_credits',
          'house_edge',
          'players_24h',
        ];
        rows = res.items.map((i) => [
          i.slug,
          i.categoryLabel,
          i.provider,
          i.engine,
          i.state,
          i.config?.version ?? '',
          i.limits?.minBet ?? '',
          i.limits?.maxBet ?? '',
          i.limits?.tableMax ?? '',
          i.houseEdge.display,
          i.players24h ?? '',
        ]);
        break;
      }
      case 'history': {
        const pageSize = 100;
        const all: Awaited<ReturnType<HistoryService['page']>>['items'] = [];
        for (let page = 1; page <= GAME_EXPORT_ROW_LIMIT / pageSize; page++) {
          const res = await this.history.page({
            page,
            pageSize,
            ...(input.game ? { game: input.game } : {}),
            ...(input.from ? { from: input.from } : {}),
            ...(input.to ? { to: input.to } : {}),
          });
          all.push(...res.items);
          if (page >= res.totalPages) break;
        }
        if (all.length >= GAME_EXPORT_ROW_LIMIT) {
          throw new AppError(
            'BAD_REQUEST',
            `Too many rows — the limit is ${GAME_EXPORT_ROW_LIMIT.toLocaleString('en-US')}. Narrow the filters.`,
            { reason: 'export_too_large' },
          );
        }
        header = [
          'time_utc',
          'bet_ref',
          'game',
          'player',
          'stake_demo_credits',
          'result',
          'payout_demo_credits',
          'net_demo_credits',
          'status',
          'commitment_sha256',
        ];
        rows = all.map((r) => [
          r.at,
          r.ref,
          r.game.slug,
          maskHandle(r.player.handle),
          r.stake,
          r.result.text,
          r.payout ?? '',
          r.net ?? '',
          r.status,
          r.proof.hash ?? '',
        ]);
        break;
      }
      case 'statistics': {
        const s = await this.stats.csv(input.period ?? '30d');
        header = s.header;
        rows = s.rows;
        break;
      }
      case 'pf_logs': {
        format = 'json';
        const events: Awaited<ReturnType<PfService['logs']>>['items'] = [];
        for (let page = 1; page <= 50; page++) {
          const res = await this.pf.logs(
            {
              page,
              pageSize: 100,
              ...(input.game ? { game: input.game } : {}),
            },
            { maskHandles: true },
          );
          events.push(...res.items);
          if (page >= res.totalPages) break;
        }
        json = {
          generatedAt: now.toISOString(),
          note: 'Commitments and revealed seeds only; player handles are masked.',
          events,
        };
        break;
      }
    }
    const content = format === 'csv' ? toCsv(header, rows) : JSON.stringify(json, null, 2);
    const rowCount = format === 'csv' ? rows.length : (json as { events: unknown[] }).events.length;
    const watermark = `# GLOBAL POOL · DEMO · games ${input.dataset} · exported ${now.toISOString()} by ${admin.name}`;
    const file = format === 'csv' ? `${watermark}\r\n${content}` : content;
    const sha256 = sha256Hex(file);
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: 'games.exported',
      targetType: 'games_export',
      targetId: input.dataset,
      reason: input.reason,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: {
        dataset: input.dataset,
        filters: {
          game: input.game ?? null,
          from: input.from ?? null,
          to: input.to ?? null,
          period: input.period ?? null,
        },
        rows: rowCount,
        sha256,
        format,
      },
    });
    return {
      dataset: input.dataset,
      format,
      filename: `games-${input.dataset}-${now.toISOString().slice(0, 10)}.${format}`,
      rows: rowCount,
      sha256,
      content: file,
      auditSeq: entry.seq,
      generatedAt: now.toISOString(),
    };
  }
}
