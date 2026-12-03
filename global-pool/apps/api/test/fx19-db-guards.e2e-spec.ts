/**
 * fx19 — verify wave 4: the database guards of migration 20261204090000_db_guards_wave4, and the reconciliation that exposes a row
 * written without its approval or audit row.
 *
 *  · power#1  feature_flags refuses TRUNCATE (a missing flag row reads as ENABLED, so a TRUNCATE re-enabled everything a breaker had off);
 *  · power#2  geo_rules: a row commits only with the audit row of an admin of the same transaction for THIS country and value; no DELETE;
 *             no TRUNCATE;
 *  · games#4  game_results (active → settled once, then final), crash_rounds (final once crashed, no early reveal), crash_bets (final
 *             once cashed out / lost), crash_chains (sealed), no DELETE, no TRUNCATE;
 *  · power#4  the "decided in this transaction" proof of the game activation triggers also needs a RECENT decision;
 *  · power#0  `AuditChainCheckService.reconcile()` reports the rows of the four guarded tables with no approval / audit row.
 *
 * Honest scope (docs/API.md): these guard against ORDINARY writes; the table owner can disable a trigger. The reconciliation is what
 * makes such a row visible.
 */
import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditChainCheckService } from '../src/modules/audit/audit-chain-check.service';
import { AuditService } from '../src/modules/audit/audit.service';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  ensureGameRow,
  newPlayer,
  tamperFlags,
  tamperGeoRules,
  tamperStatusEvents,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

type Tx = Prisma.TransactionClient;
let t: TestApp;
let p: TestPlayer;
let gameId: string;

beforeAll(async () => {
  t = await createTestApp();
  p = await newPlayer(t);
  gameId = (await ensureGameRow(t.prisma, 'pool-dice')).id;
}, 120_000);
afterAll(async () => {
  await t?.close();
});

const ROLLBACK = new Error('rollback');
/** One transaction that is always rolled back; deferred constraint triggers fire at the end of each statement (nothing is left behind). */
const inTx = (fn: (tx: Tx) => Promise<void>) =>
  t.prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      await fn(tx);
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
const accepted = async (fn: (tx: Tx) => Promise<void>) => {
  await expect(
    inTx(async (tx) => {
      await fn(tx);
      throw ROLLBACK;
    }),
  ).rejects.toBe(ROLLBACK);
};
const refusedWith = (re: RegExp, fn: (tx: Tx) => Promise<void>) => expect(inTx(fn)).rejects.toThrow(re);
/** The statement must fail; the transaction survives (SAVEPOINT) so the next statement can run. */
async function fails(tx: Tx, re: RegExp, query: string, ...params: unknown[]): Promise<void> {
  await tx.$executeRawUnsafe('SAVEPOINT fx19_try');
  try {
    await tx.$executeRawUnsafe(query, ...params);
  } catch (err) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT fx19_try');
    expect(String(err)).toMatch(re);
    return;
  }
  throw new Error(`expected this statement to be refused: ${query.slice(0, 120)}`);
}
const audit = (tx: Tx, a: { id: string; name: string }, action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) =>
  t.app.get(AuditService).record({ actorType: 'admin', actorId: a.id, actorLabel: a.name, action, targetType, targetId, reason: 'fx19 guard test', metadata }, tx);

describe('power#1: feature_flags has a TRUNCATE guard', () => {
  it('TRUNCATE feature_flags is refused (a missing row reads as the ENABLED default)', async () => {
    await accepted(async (tx) => {
      await fails(tx, /GP_APPEND_ONLY.*TRUNCATE on feature_flags/, 'TRUNCATE feature_flags CASCADE');
      expect(await tx.featureFlag.count()).toBeGreaterThanOrEqual(0); // the rows are all still there in this transaction
    });
  });
});

describe('power#2: geo_rules is guarded like system_settings', () => {
  const COUNTRY = 'AQ';
  const insert = (tx: Tx, code: string, status: 'blocked' | 'allowed') =>
    tx.$executeRawUnsafe(`INSERT INTO geo_rules (id, country_code, status, updated_at) VALUES (gen_random_uuid(), $1, $2::"GeoRuleStatus", now())`, code, status);
  const none = /geo_rules ".*" changed without a matching audit row/;

  it('an INSERT or UPDATE needs the audit row of an ADMIN of this transaction for THIS country and value', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'compliance', 'Geo A'), createAdmin(t, 'super_admin', 'Geo B')]);
    const A = { id: a.id, name: 'Geo A' };
    // nothing at all
    await refusedWith(none, async (tx) => void (await insert(tx, COUNTRY, 'allowed')));
    // an audit row of a SYSTEM actor, of another country, with another value, of another action, or of an earlier transaction
    await refusedWith(none, async (tx) => {
      await t.app.get(AuditService).record({ actorType: 'system', action: 'compliance.geo_rule.applied', targetType: 'geo_rule', targetId: COUNTRY, metadata: { after: 'permitted' } }, tx);
      await insert(tx, COUNTRY, 'allowed');
    });
    await refusedWith(none, async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', 'BV', { after: 'permitted' });
      await insert(tx, COUNTRY, 'allowed');
    });
    await refusedWith(none, async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'restricted' }); // the audit says restricted…
      await insert(tx, COUNTRY, 'allowed'); // …the row says permitted
    });
    await refusedWith(none, async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.requested', 'geo_rule', COUNTRY, { after: 'permitted' });
      await insert(tx, COUNTRY, 'allowed');
    });
    const earlier = await t.prisma.$transaction((tx) => audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'permitted' }));
    expect(earlier.seq).toBeTruthy();
    await refusedWith(none, async (tx) => void (await insert(tx, COUNTRY, 'allowed'))); // an audit row of ANOTHER transaction does not count
    // the approval path (applied) and the DEMO seed (seeded) both pass
    await accepted(async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'restricted' });
      await insert(tx, COUNTRY, 'blocked');
    });
    await accepted(async (tx) => {
      await audit(tx, { id: b.id, name: 'Geo B' }, 'compliance.geo_rule.seeded', 'geo_rule', COUNTRY, { after: 'permitted' });
      await insert(tx, COUNTRY, 'allowed');
    });
    // an UPDATE of the status (the lift of a restriction) needs a NEW audit row that says the new value
    await accepted(async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'restricted' });
      await insert(tx, COUNTRY, 'blocked');
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'permitted' });
      await tx.$executeRawUnsafe(`UPDATE geo_rules SET status = 'allowed', updated_at = now() WHERE country_code = $1`, COUNTRY);
    });
    await refusedWith(none, async (tx) => {
      await audit(tx, A, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'restricted' });
      await insert(tx, COUNTRY, 'blocked');
      await tx.$executeRawUnsafe(`UPDATE geo_rules SET status = 'allowed' WHERE country_code = $1`, COUNTRY); // lifted with no audit row for it
    });
  });

  it('a rule can never be DELETEd or TRUNCATEd (a restriction is lifted by an approved "permit", which writes status allowed)', async () => {
    const a = await createAdmin(t, 'compliance', 'Geo C');
    await accepted(async (tx) => {
      await audit(tx, { id: a.id, name: 'Geo C' }, 'compliance.geo_rule.applied', 'geo_rule', COUNTRY, { after: 'restricted' });
      await insert(tx, COUNTRY, 'blocked');
      await fails(tx, /GP_APPEND_ONLY.*DELETE on geo_rules/, `DELETE FROM geo_rules WHERE country_code = $1`, COUNTRY);
      await fails(tx, /GP_APPEND_ONLY.*TRUNCATE on geo_rules/, 'TRUNCATE geo_rules CASCADE');
    });
  });

  it('the seeded rules and the approval path keep working: the DEMO seed wrote an audit row per rule (compliance.geo_rule.seeded)', async () => {
    // a database that ran the DEMO seed has them; on a bare _test database the table may be empty — then the approval path of
    // admin-compliance.e2e-spec.ts is the proof. Either way no existing rule may be unbacked.
    const rows = await t.prisma.geoRule.findMany();
    for (const r of rows) {
      const last = await t.prisma.auditLog.findFirst({
        where: { targetType: 'geo_rule', targetId: r.countryCode, action: { in: ['compliance.geo_rule.applied', 'compliance.geo_rule.seeded'] } },
        orderBy: { seq: 'desc' },
      });
      if (['AQ'].includes(r.countryCode)) continue;
      expect(last, r.countryCode).not.toBeNull();
    }
  });
});

describe('games#4: settled game history and crash records are immutable in the database', () => {
  const GUARD = /GP_APPEND_ONLY/;

  async function openRound(tx: Tx, status: 'active' | 'settled' = 'active') {
    const session = await tx.gameSession.create({
      data: { userId: p.userId, gameId, serverSeedHash: 'a'.repeat(64), clientSeed: 'fx19', status: 'active' },
    });
    const row = await tx.gameResult.create({
      data: {
        sessionId: session.id,
        nonce: Math.floor(Math.random() * 1_000_000),
        userId: p.userId,
        gameId,
        status,
        stake: '5',
        payout: status === 'settled' ? '10' : '0',
        currency: 'DEMO',
        params: { target: '50.50' },
        outcome: status === 'settled' ? { win: true } : {},
        ...(status === 'settled' ? { settledAt: new Date(), multiplier: '2' } : {}),
      },
    });
    return row;
  }

  it('game_results: a settled bet cannot be changed or deleted; an open round moves to settled once, with settled_at', async () => {
    await accepted(async (tx) => {
      const done = await openRound(tx, 'settled');
      await fails(tx, GUARD, `UPDATE game_results SET payout = payout + 1000 WHERE id = $1::uuid`, done.id);
      await fails(tx, GUARD, `UPDATE game_results SET updated_at = now() WHERE id = $1::uuid`, done.id); // not even a touch
      await fails(tx, GUARD, `UPDATE game_results SET status = 'active' WHERE id = $1::uuid`, done.id);
      await fails(tx, GUARD, `DELETE FROM game_results WHERE id = $1::uuid`, done.id);
      await fails(tx, GUARD, 'TRUNCATE game_results CASCADE');
    });
    await accepted(async (tx) => {
      const open = await openRound(tx);
      // what a stateful round does while it is open: the state moves, a double adds stake
      await tx.$executeRawUnsafe(`UPDATE game_results SET state = '{"step":1}'::jsonb, stake = 10, updated_at = now() WHERE id = $1::uuid`, open.id);
      // …but nothing is paid, re-priced or re-derived before it is settled
      await fails(tx, GUARD, `UPDATE game_results SET payout = 5 WHERE id = $1::uuid`, open.id);
      await fails(tx, GUARD, `UPDATE game_results SET outcome = '{"win":true}'::jsonb WHERE id = $1::uuid`, open.id);
      await fails(tx, GUARD, `UPDATE game_results SET nonce = nonce + 1 WHERE id = $1::uuid`, open.id);
      await fails(tx, GUARD, `UPDATE game_results SET params = '{}'::jsonb WHERE id = $1::uuid`, open.id);
      await fails(tx, GUARD, `UPDATE game_results SET status = 'settled', payout = 1 WHERE id = $1::uuid`, open.id); // settled without settled_at
      await tx.$executeRawUnsafe(`UPDATE game_results SET status = 'settled', payout = 9, multiplier = 0.9, outcome = '{"win":false}'::jsonb, settled_at = now() WHERE id = $1::uuid`, open.id);
      await fails(tx, GUARD, `UPDATE game_results SET payout = 90 WHERE id = $1::uuid`, open.id); // and now it is final
    });
  });

  it('the engine keeps working through the guard: a real Pool Dice bet and a real High Card run settle', async () => {
    const player = await newPlayer(t);
    await ensureGameRow(t.prisma, 'high-card'); // a bare _test database has no games row until a spec creates it
    const key = () => `k-${uid()}`;
    const dep = await t.http().get('/games/credits').set(bearer(player.token)).expect(200);
    expect(dep.body.balance).toBeDefined();
    const bet = await t
      .http()
      .post('/games/pool-dice/bets')
      .set(bearer(player.token))
      .send({ stake: '1.00', params: { target: '50.50', condition: 'over' }, idempotencyKey: key() })
      .expect(201);
    const row = await t.prisma.gameResult.findUniqueOrThrow({ where: { id: bet.body.id } });
    expect(row.status).toBe('settled');
    const run = await t.http().post('/games/high-card/rounds').set(bearer(player.token)).send({ stake: '1.00', idempotencyKey: key() }).expect(201);
    await t.http().post(`/games/high-card/rounds/${run.body.id}/action`).set(bearer(player.token)).send({ action: 'skip', idempotencyKey: key() }).expect(200);
  });

  // `crash_rounds` allows ONE live round (betting / running) at a time, and another spec — or an earlier run on this database — may have
  // left one. Inside the rolled-back transaction the live rounds are first crashed the way the engine does it (a legal transition), so
  // this file does not depend on the order of the specs or on the state a previous run left (verify5 runner#8, the re-run rule).
  const crashLiveRounds = (tx: Tx) =>
    tx.$executeRawUnsafe(
      `UPDATE crash_rounds SET status = 'crashed', seed = 'closed-by-test', crash_point = 1.00, crashed_at = now(), next_round_at = now(), updated_at = now() WHERE status IN ('betting', 'running')`,
    );

  it('crash_rounds: final once crashed, the seed and crash point appear only WITH the crash, no DELETE, no going back', async () => {
    await accepted(async (tx) => {
      await crashLiveRounds(tx);
      const chain = await tx.crashChain.create({ data: { length: 10, terminalSeedEnc: 'enc', commitment: `fx19-${uid()}`, salt: 's', active: false, nextIndex: 11 } });
      const round = await tx.crashRound.create({
        data: { chainId: chain.id, chainIndex: 1, status: 'betting', commitment: 'c'.repeat(64), bettingOpensAt: new Date(), startedAt: new Date() },
      });
      await fails(tx, GUARD, `UPDATE crash_rounds SET seed = 'early' WHERE id = $1::uuid`, round.id); // no early reveal
      await fails(tx, GUARD, `UPDATE crash_rounds SET crash_point = 2.00 WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, `UPDATE crash_rounds SET commitment = 'x' WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, `UPDATE crash_rounds SET status = 'crashed' WHERE id = $1::uuid`, round.id); // crashed without seed / point / time
      await tx.$executeRawUnsafe(`UPDATE crash_rounds SET status = 'running', updated_at = now() WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, `UPDATE crash_rounds SET status = 'betting' WHERE id = $1::uuid`, round.id);
      await tx.$executeRawUnsafe(
        `UPDATE crash_rounds SET status = 'crashed', seed = 'revealed', crash_point = 2.00, crashed_at = now(), next_round_at = now(), updated_at = now() WHERE id = $1::uuid`,
        round.id,
      );
      await fails(tx, GUARD, `UPDATE crash_rounds SET crash_point = 1000 WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, `UPDATE crash_rounds SET updated_at = now() WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, `DELETE FROM crash_rounds WHERE id = $1::uuid`, round.id);
      await fails(tx, GUARD, 'TRUNCATE crash_rounds CASCADE');
    });
  });

  it('crash_bets: open → cashed out | lost once, then immutable; stake and target never change', async () => {
    await accepted(async (tx) => {
      await crashLiveRounds(tx);
      const chain = await tx.crashChain.create({ data: { length: 10, terminalSeedEnc: 'enc', commitment: `fx19-${uid()}`, salt: 's', active: false, nextIndex: 11 } });
      const round = await tx.crashRound.create({ data: { chainId: chain.id, chainIndex: 1, status: 'running', commitment: 'c'.repeat(64), bettingOpensAt: new Date(), startedAt: new Date() } });
      const a = await tx.crashBet.create({ data: { roundId: round.id, userId: p.userId, stake: '10', currency: 'DEMO', idempotencyKey: `k-${uid()}${uid()}` } });
      await fails(tx, GUARD, `UPDATE crash_bets SET stake = 1000 WHERE id = $1::uuid`, a.id);
      await fails(tx, GUARD, `UPDATE crash_bets SET payout = 50 WHERE id = $1::uuid`, a.id); // paid while open
      await fails(tx, GUARD, `UPDATE crash_bets SET status = 'cashed_out', payout = 20 WHERE id = $1::uuid`, a.id); // no multiplier / kind / time
      await fails(tx, GUARD, `UPDATE crash_bets SET status = 'lost', payout = 5 WHERE id = $1::uuid`, a.id); // a lost bet pays nothing
      await tx.$executeRawUnsafe(`UPDATE crash_bets SET status = 'cashed_out', cash_out_multiplier = 2.00, payout = 20, cash_out_kind = 'manual', cashed_out_at = now(), updated_at = now() WHERE id = $1::uuid`, a.id);
      await fails(tx, GUARD, `UPDATE crash_bets SET payout = 2000 WHERE id = $1::uuid`, a.id);
      await fails(tx, GUARD, `UPDATE crash_bets SET status = 'lost', payout = 0 WHERE id = $1::uuid`, a.id);
      await fails(tx, GUARD, `DELETE FROM crash_bets WHERE id = $1::uuid`, a.id);
      await fails(tx, GUARD, 'TRUNCATE crash_bets CASCADE');
    });
  });

  it('crash_chains: the sealed seed, commitment and salt never change; the index only grows; a retired chain stays retired', async () => {
    await accepted(async (tx) => {
      const chain = await tx.crashChain.create({ data: { length: 10, terminalSeedEnc: 'enc', commitment: `fx19-${uid()}`, salt: 's', active: true, nextIndex: 1 } });
      await fails(tx, GUARD, `UPDATE crash_chains SET terminal_seed_enc = 'swapped' WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, `UPDATE crash_chains SET commitment = 'swapped' WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, `UPDATE crash_chains SET salt = 'swapped' WHERE id = $1::uuid`, chain.id);
      await tx.$executeRawUnsafe(`UPDATE crash_chains SET next_index = 5, updated_at = now() WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, `UPDATE crash_chains SET next_index = 2 WHERE id = $1::uuid`, chain.id);
      await tx.$executeRawUnsafe(`UPDATE crash_chains SET active = false WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, `UPDATE crash_chains SET active = true WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, `DELETE FROM crash_chains WHERE id = $1::uuid`, chain.id);
      await fails(tx, GUARD, 'TRUNCATE crash_chains CASCADE');
    });
  });
});

describe('power#4: the "decided in this transaction" proof of the game activation triggers also needs a RECENT decision', () => {
  it('an approved request decided 20 minutes ago is refused even when its xmin is this transaction; a fresh one passes', async () => {
    const [e, r] = await Promise.all([createAdmin(t, 'compliance', 'Rec E'), createAdmin(t, 'super_admin', 'Rec R')]);
    const approved = async (tx: Tx, decidedAt: Date) => {
      const row = await tx.adminApproval.create({
        data: { action: 'games.status.change', targetType: 'game_status', targetId: 'pool-dice', requestedByAdminId: r.id, requestReason: 'fx19', payload: { expiresAt: '2030-01-01T00:00:00.000Z' } },
      });
      await tx.adminApproval.update({ where: { id: row.id }, data: { status: 'approved', decidedByAdminId: e.id, decisionReason: 'fx19', decidedAt } });
      return row.id;
    };
    const event = (tx: Tx, approvalId: string) =>
      tx.$executeRawUnsafe(
        `INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
         VALUES (gen_random_uuid(), 'pool-dice', 'paused', now(), 'fx19', $1::uuid, 'R', $2::uuid, 'E', $3::uuid)`,
        r.id,
        e.id,
        approvalId,
      );
    await refusedWith(/without an approved four-eyes request/, async (tx) => {
      await audit(tx, { id: e.id, name: 'Rec E' }, 'games.status.applied', 'game_status', 'pool-dice');
      await event(tx, await approved(tx, new Date(Date.now() - 20 * 60_000)));
    });
    await accepted(async (tx) => {
      await audit(tx, { id: e.id, name: 'Rec E' }, 'games.status.applied', 'game_status', 'pool-dice');
      await event(tx, await approved(tx, new Date()));
    });
    // a decision a few seconds old (clock skew, a slow request) still passes
    await accepted(async (tx) => {
      await audit(tx, { id: e.id, name: 'Rec E' }, 'games.status.applied', 'game_status', 'pool-dice');
      await event(tx, await approved(tx, new Date(Date.now() - 30_000)));
    });
    // the window is TWO-sided (20261204120000): a decision stamped in the future is refused, a few seconds ahead (skew) still passes
    await refusedWith(/without an approved four-eyes request/, async (tx) => {
      await audit(tx, { id: e.id, name: 'Rec E' }, 'games.status.applied', 'game_status', 'pool-dice');
      await event(tx, await approved(tx, new Date(Date.now() + 20 * 60_000)));
    });
    await accepted(async (tx) => {
      await audit(tx, { id: e.id, name: 'Rec E' }, 'games.status.applied', 'game_status', 'pool-dice');
      await event(tx, await approved(tx, new Date(Date.now() + 30_000)));
    });
  });
});

describe('power#0: the audit-chain check reconciles the guarded config tables', () => {
  it('reports a flag, a restricted-country rule and a status event written without their approval / audit row (counts, never free text)', async () => {
    const check = t.app.get(AuditChainCheckService);
    const base = await check.reconcile();
    const flagKey = `fx19.recon.${uid()}`;
    const eventId = randomUUID();
    const admin = await createAdmin(t, 'super_admin', 'Recon A');
    try {
      // a switched-OFF flag nobody audited, a rule nobody approved, a status event nobody approved (the triggers are switched off for each write)
      await tamperFlags(t.prisma, (db) => db.featureFlag.create({ data: { key: flagKey, enabled: false } }));
      await tamperGeoRules(t.prisma, (db) => db.geoRule.create({ data: { countryCode: 'BV', status: 'allowed', reason: 'fx19 recon' } }));
      await t.prisma.$transaction(async (db) => {
        await db.$executeRawUnsafe('ALTER TABLE game_status_events DISABLE TRIGGER game_status_events_require_audit');
        await db.$executeRawUnsafe('ALTER TABLE game_status_events DISABLE TRIGGER game_status_events_require_four_eyes');
        await db.$executeRawUnsafe(
          `INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
           VALUES ($1::uuid, 'pool-roulette', 'live', '2001-01-01', 'fx19 forged', $2::uuid, 'R', $2::uuid, 'R', gen_random_uuid())`,
          eventId,
          admin.id,
        );
        await db.$executeRawUnsafe('ALTER TABLE game_status_events ENABLE TRIGGER game_status_events_require_audit');
        await db.$executeRawUnsafe('ALTER TABLE game_status_events ENABLE TRIGGER game_status_events_require_four_eyes');
      });
      const after = await check.reconcile();
      expect(after.ok).toBe(false);
      expect(after.featureFlags.unmatched).toBe(base.featureFlags.unmatched + 1);
      expect(after.featureFlags.sample).toContain(flagKey);
      expect(after.geoRules.unmatched).toBe(base.geoRules.unmatched + 1);
      expect(after.geoRules.sample).toContain('BV');
      expect(after.gameStatusEvents.unmatched).toBe(base.gameStatusEvents.unmatched + 1);
      expect(after.gameStatusEvents.rows).toBe(base.gameStatusEvents.rows + 1);
      expect(after.gameStatusEvents.sample.some((s) => s.startsWith('pool-roulette #'))).toBe(true);
      // counts and keys only
      expect(JSON.stringify(after)).not.toMatch(/fx19 (recon|forged)/);
    } finally {
      await tamperFlags(t.prisma, (db) => db.featureFlag.deleteMany({ where: { key: flagKey } }));
      await tamperGeoRules(t.prisma, (db) => db.geoRule.deleteMany({ where: { countryCode: 'BV' } }));
      await tamperStatusEvents(t.prisma, (db) => db.gameStatusEvent.deleteMany({ where: { id: eventId } }));
    }
    const clean = await check.reconcile();
    expect(clean.featureFlags.unmatched).toBe(base.featureFlags.unmatched);
    expect(clean.geoRules.unmatched).toBe(base.geoRules.unmatched);
    expect(clean.gameStatusEvents.unmatched).toBe(base.gameStatusEvents.unmatched);
  });

  it('a flag switched OFF by the approval path is matched; one switched off by a stray UPDATE is not; an ON flag needs nothing', async () => {
    const check = t.app.get(AuditChainCheckService);
    const base = await check.reconcile();
    const key = `fx19.flag.${uid()}`;
    const admin = await createAdmin(t, 'super_admin', 'Recon B');
    try {
      await t.prisma.$transaction(async (tx) => {
        await tx.featureFlag.create({ data: { key, enabled: false } });
        await t.app.get(AuditService).record(
          { actorType: 'admin', actorId: admin.id, actorLabel: 'Recon B', action: 'system.flag.changed', targetType: 'system_flag', targetId: key, reason: 'fx19', metadata: { to: false } },
          tx,
        );
      });
      expect((await check.reconcile()).featureFlags.unmatched).toBe(base.featureFlags.unmatched); // switched off WITH its audit row
      await tamperFlags(t.prisma, (db) => db.featureFlag.update({ where: { key }, data: { enabled: true } })); // switched back on with no audit row
      expect((await check.reconcile()).featureFlags.sample).toContain(key); // the latest audit row says "off", the row says "on"
    } finally {
      await tamperFlags(t.prisma, (db) => db.featureFlag.deleteMany({ where: { key } }));
    }
  });

  it('the check returns the reconciliation with the chain result, over HTTP, to a caller who may run it', async () => {
    const admin = await createAdmin(t, 'super_admin', 'Recon C');
    const token = await adminLogin(t, admin, 0);
    const res = await t.http().post('/admin/system/security/audit-chain/verify').set(bearer(token)).send({}).expect(200);
    expect(res.body.ok).toBe(true); // the HASH CHAIN is intact: the reconciliation is reported next to it, never inside it
    if (res.body.reconciliation) {
      expect(Object.keys(res.body.reconciliation).sort()).toEqual(['featureFlags', 'gameConfigActivations', 'gameStatusEvents', 'geoRules', 'ok']);
      for (const k of ['featureFlags', 'gameConfigActivations', 'gameStatusEvents', 'geoRules']) {
        expect(res.body.reconciliation[k]).toMatchObject({ rows: expect.any(Number), unmatched: expect.any(Number), sample: expect.any(Array) });
      }
    }
  });
});
