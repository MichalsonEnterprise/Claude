import { describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../../infra/prisma/prisma.service';
import {
  CHAIN_CHECK_ACTION,
  CHAIN_VERIFY_COOLDOWN_MS,
  CHAIN_VERIFY_FAILED_COOLDOWN_MS,
  AuditChainCheckService,
  canRunChainCheck,
} from './audit-chain-check.service';
import type { AuditService } from './audit.service';

describe('fx14 (verify3 power#1): who may RUN an audit-chain check', () => {
  it('needs audit.read AND system.read (S5 rule); audit.read alone (Finance, Compliance) only reads the last result', () => {
    expect(canRunChainCheck({ permissions: ['audit.read', 'system.read'] })).toBe(true);
    expect(canRunChainCheck({ permissions: ['audit.read'] })).toBe(false);
    expect(canRunChainCheck({ permissions: ['system.read'] })).toBe(false);
    expect(canRunChainCheck({ permissions: [] })).toBe(false);
  });
});

/** The gate with a stubbed audit log: the last recorded run is `lastRow`; `verify` is the O(N) primitive (a spy), `record` appends. */
function gate(lastRow: { createdAt: Date; ok: boolean; checked?: number } | null) {
  const record = vi.fn(() => Promise.resolve({ id: 'a', seq: '99', hash: 'h' }));
  const verify = vi.fn(() => Promise.resolve({ ok: true, checked: 12, headHash: 'f'.repeat(64), firstBrokenSeq: null, problem: null }));
  const prisma = {
    auditLog: {
      findFirst: vi.fn(() =>
        Promise.resolve(
          lastRow && {
            createdAt: lastRow.createdAt,
            actorLabel: 'S. Earlier',
            action: CHAIN_CHECK_ACTION,
            metadata: { ok: lastRow.ok, checked: lastRow.checked ?? 10, headHash: 'x', firstBrokenSeq: lastRow.ok ? null : '3', problem: lastRow.ok ? null : 'row content does not match its hash' },
          },
        ),
      ),
      findUnique: vi.fn(() => Promise.resolve({ createdAt: new Date() })),
    },
    // the reconciliation of the guarded config tables (verify5 power#0) reads with raw SQL: nothing found here
    $queryRaw: vi.fn(() => Promise.resolve([])),
  } as unknown as PrismaService;
  const service = new AuditChainCheckService(prisma, { record, verify } as unknown as AuditService);
  return { service, record, verify };
}
const me = { id: 'admin-1', name: 'S. Runner' };
const meta = { ip: '127.0.0.1', userAgent: 'vitest', requestId: 'r' };

describe('fx14 (verify3 runner#7): a result that found a break is not shown for the full 5 minutes', () => {
  const at = new Date('2026-12-02T10:00:00Z');
  it('an intact result is cached for 5 minutes; a failed one for 30 seconds only (and says when the next run is allowed)', async () => {
    const intact = gate({ createdAt: at, ok: true });
    const cached = await intact.service.check(me, meta, new Date(at.getTime() + 60_000));
    expect(cached).toMatchObject({ cached: true, ok: true });
    expect(new Date(cached.nextRunAt!).getTime() - at.getTime()).toBe(CHAIN_VERIFY_COOLDOWN_MS);
    expect(intact.verify).not.toHaveBeenCalled();

    const failed = gate({ createdAt: at, ok: false });
    const soon = await failed.service.check(me, meta, new Date(at.getTime() + 10_000));
    expect(soon).toMatchObject({ cached: true, ok: false, firstBrokenSeq: '3' });
    expect(new Date(soon.nextRunAt!).getTime() - at.getTime()).toBe(CHAIN_VERIFY_FAILED_COOLDOWN_MS);
    expect(failed.verify).not.toHaveBeenCalled();
    // after 31 s the SAME failed result is stale: a real run happens (and writes one audit row)
    const later = await failed.service.check(me, meta, new Date(at.getTime() + 31_000));
    expect(later).toMatchObject({ cached: false, ok: true, state: 'checked' });
    expect(failed.verify).toHaveBeenCalledTimes(1);
    expect(failed.record).toHaveBeenCalledTimes(1);
  });

  it('a run that finds a break schedules its next run 30 s later, not 5 minutes', async () => {
    const g = gate(null);
    g.verify.mockResolvedValueOnce({ ok: false, checked: 12, headHash: 'e'.repeat(64), firstBrokenSeq: '3', problem: 'row content does not match its hash' } as never);
    const res = await g.service.check(me, meta, new Date('2026-12-02T10:00:00Z'));
    expect(res).toMatchObject({ ok: false, cached: false });
    expect(new Date(res.nextRunAt!).getTime() - new Date(res.computedAt!).getTime()).toBe(CHAIN_VERIFY_FAILED_COOLDOWN_MS);
  });
});

describe('fx14 (verify3 power#1): the read-only answer never recomputes and never writes', () => {
  it('returns the last result flagged cached, or an honest "never checked" — verify and record are never called', async () => {
    const withRow = gate({ createdAt: new Date('2026-12-02T10:00:00Z'), ok: true, checked: 42 });
    const seen = await withRow.service.lastReadOnly(new Date('2026-12-02T10:01:00Z'));
    expect(seen).toMatchObject({ cached: true, ok: true, checked: 42, state: 'checked' });
    const none = gate(null);
    expect(await none.service.lastReadOnly()).toMatchObject({ ok: false, checked: 0, cached: true, state: 'never_checked' });
    for (const g of [withRow, none]) {
      expect(g.verify).not.toHaveBeenCalled();
      expect(g.record).not.toHaveBeenCalled();
    }
  });
});
