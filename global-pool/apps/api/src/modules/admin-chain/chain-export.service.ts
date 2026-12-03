import { Injectable } from '@nestjs/common';
import type { ChainExportInput, ChainExportResult } from '@gp/shared/schemas';
import { CHAIN_EXPORT_ROW_LIMIT } from '@gp/shared/schemas';

import type { AuthAdmin, RequestMeta } from '../../common/request';
import { sha256Hex, toCsv, type CsvValue } from '../admin-ops/csv';
import { AuditService } from '../audit/audit.service';
import { AdminChainActivityService } from './admin-chain-activity.service';
import { AddressBookService } from './address-book.service';

/**
 * Server-side CSV exports of the Blockchain section (fx8, runner#12). The address book and the recorded events used to be
 * generated in the BROWSER (no audit row, no formula guard); they are now produced here exactly like the other wave-3 exports:
 * a written reason, a watermark line, a SHA-256 of the file, the spreadsheet-formula guard of `csvCell`, and ONE hash-chained
 * audit row (`chain.exported`) that records the admin, the dataset, the row count and the checksum.
 *
 * What a file may contain: the PUBLIC configured addresses and their env slot names (no key, no secret, no signer material —
 * `AddressBookService` never holds one), and the recorded event rows as the Events screen shows them (names, status, round
 * numbers, tx hashes, reference numbers). Nothing about a player beyond the DP-/WD- reference the screen already shows.
 */
@Injectable()
export class ChainExportService {
  constructor(
    private readonly book: AddressBookService,
    private readonly activity: AdminChainActivityService,
    private readonly audit: AuditService,
  ) {}

  async export(admin: AuthAdmin, input: ChainExportInput, meta: RequestMeta): Promise<ChainExportResult> {
    const now = new Date();
    let header: string[];
    let rows: CsvValue[][];
    let days: number | null = null;
    if (input.dataset === 'addresses') {
      header = ['key', 'label', 'type', 'config_slot', 'address', 'shares_operator_key', 'description'];
      rows = this.book.all().map(({ def, address }) => [
        def.key,
        def.label,
        def.type,
        // a signer slot is named "POOL_OPERATOR key slot": the name of WHERE the deployment keeps it, never its value
        def.configKey.replace(/\s*\(.*\)$/, '').replace(/_PRIVATE_KEY$/, ' key slot'),
        address ?? '',
        this.book.sharesOperatorKey(def.key),
        def.description,
      ]);
    } else {
      days = input.days ?? 7;
      const since = new Date(now.getTime() - days * 86_400_000);
      header = ['at', 'event', 'category', 'source', 'status', 'round', 'block', 'tx_hash', 'summary', 'demo'];
      rows = [];
      for (let page = 1; page <= 100 && rows.length < CHAIN_EXPORT_ROW_LIMIT; page++) {
        const res = await this.activity.events({ page, pageSize: 100 });
        let reachedOlder = false;
        for (const e of res.items) {
          if (new Date(e.at) < since) {
            reachedOlder = true;
            continue;
          }
          rows.push([
            e.at,
            e.name,
            e.category,
            e.source,
            e.statusLabel,
            e.roundNumber ?? '',
            e.blockNumber ?? '',
            e.txHash ?? '',
            e.summary,
            e.isDemo,
          ]);
        }
        if (reachedOlder || page >= res.totalPages) break;
      }
      rows = rows.slice(0, CHAIN_EXPORT_ROW_LIMIT);
    }
    const watermark = `# GLOBAL POOL · DEMO · blockchain ${input.dataset} · exported ${now.toISOString()} by ${admin.name}`;
    const csv = `${watermark}\r\n${toCsv(header, rows)}`;
    const sha256 = sha256Hex(csv);
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: 'chain.exported',
      targetType: 'chain_export',
      targetId: input.dataset,
      reason: input.reason,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { dataset: input.dataset, rows: rows.length, days, sha256, bytes: Buffer.byteLength(csv) },
    });
    return {
      fileName: `blockchain-${input.dataset}-${now.toISOString().slice(0, 10)}.csv`,
      dataset: input.dataset,
      rows: rows.length,
      bytes: Buffer.byteLength(csv),
      sha256,
      generatedAt: now.toISOString(),
      auditSeq: entry.seq,
      contentType: 'text/csv; charset=utf-8',
      csv,
    };
  }
}
