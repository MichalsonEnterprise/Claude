/**
 * Append-only enforcement in the DATABASE (verify2 money#3, migration 20261202090000_append_only_guards).
 *
 * The docs call these tables append-only; the earlier migrations only blocked UPDATE on some of them. Proves, against real
 * rows: every append-only table rejects UPDATE, DELETE and TRUNCATE (GP_APPEND_ONLY); promo_bonus_grants terms are
 * immutable and its status only moves one way (active → completed | forfeited | expired) with an exact release;
 * promo_tournaments.settled_at is set once, with the settle; referral_codes are never changed, deleted or re-issued
 * (a code can be disabled once); and the only TRUNCATE opt-in is the pre-existing `gp.allow_truncate` session setting —
 * DELETE has no bypass at all. The state transitions the services perform keep working.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import { AuditService } from '../src/modules/audit/audit.service';
import { createAdmin, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let p: TestPlayer;

beforeAll(async () => {
  t = await createTestApp();
  p = await newPlayer(t);
});
afterAll(async () => {
  await t.close();
});

const REJECTED =
  /GP_APPEND_ONLY|cannot be deleted|immutable|set once|final|not allowed|cannot be changed|cannot be edited|reopened|can never/;
const sql = (q: string, ...params: unknown[]) => t.prisma.$executeRawUnsafe(q, ...params);
const rejects = (q: string, ...params: unknown[]) =>
  expect(sql(q, ...params)).rejects.toThrow(REJECTED);
const count = async (table: string, id: string) =>
  Number(
    (
      await t.prisma.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*)::bigint AS n FROM ${table} WHERE id = $1::uuid`,
        id,
      )
    )[0]!.n,
  );

/** One real row of each append-only table (and a no-op UPDATE of it that the trigger must still refuse). */
async function seedAppendOnlyRows() {
  const now = new Date();
  const k = uid();
  const claim = await t.prisma.promoClaim.create({
    data: {
      userId: p.userId,
      kind: 'daily_reward',
      claimKey: `guard:${k}`,
      amount: '5',
      periodKey: '2026-12-01',
      idempotencyKey: `guard-${k}`,
    },
  });
  const point = await t.prisma.vipPointEntry.create({
    data: {
      userId: p.userId,
      sourceKind: 'guard',
      sourceId: `guard-${k}`,
      gameSlug: 'pool-dice',
      wagered: '10',
      points: 1,
      termsVersion: 'guard',
      earnedAt: now,
    },
  });
  const levelUp = await t.prisma.vipLevelUp.create({
    data: {
      userId: p.userId,
      level: 1000 + Math.floor(Math.random() * 1_000_000),
      tier: 'bronze',
      pointsAtReach: 1,
      reachedAt: now,
    },
  });
  const reward = await t.prisma.vipReward.create({
    data: {
      userId: p.userId,
      kind: 'guard',
      periodKey: k,
      tier: 'bronze',
      amount: '1',
      availableAt: now,
      termsVersion: 'guard',
    },
  });
  const rewardClaim = await t.prisma.vipRewardClaim.create({
    data: { rewardId: reward.id, userId: p.userId, amount: '1', idempotencyKey: `guard-${k}` },
  });
  const account = await t.prisma.demoCreditAccount.upsert({
    where: { userId: p.userId },
    create: { userId: p.userId },
    update: {},
  });
  const credit = await t.prisma.demoCreditEntry.create({
    data: { accountId: account.id, userId: p.userId, kind: 'grant', amount: '1', balanceAfter: '1001' },
  });
  return [
    { table: 'promo_claims', id: claim.id, touch: 'SET details = details' },
    { table: 'vip_point_entries', id: point.id, touch: 'SET points = points' },
    { table: 'vip_level_ups', id: levelUp.id, touch: 'SET level = level' },
    { table: 'vip_rewards', id: reward.id, touch: 'SET amount = amount' },
    { table: 'vip_reward_claims', id: rewardClaim.id, touch: 'SET amount = amount' },
    { table: 'demo_credit_entries', id: credit.id, touch: 'SET amount = amount' },
  ];
}

describe('append-only tables reject UPDATE, DELETE and TRUNCATE', () => {
  it('promo_claims, vip_*, demo_credit_entries: every mutation is refused and the row survives', async () => {
    const rows = await seedAppendOnlyRows();
    for (const r of rows) {
      await rejects(`UPDATE ${r.table} ${r.touch} WHERE id = $1::uuid`, r.id);
      await rejects(`DELETE FROM ${r.table} WHERE id = $1::uuid`, r.id);
      await rejects(`TRUNCATE ${r.table} CASCADE`);
      expect(await count(r.table, r.id), r.table).toBe(1);
    }
  });

  it('deleting a player never cascades into them (an erasure anonymises the users row instead)', async () => {
    // a player whose only children are the CASCADE ones: without the guard this DELETE would succeed and wipe the rows
    const lone = await newPlayer(t);
    const k = uid();
    await t.prisma.vipPointEntry.create({
      data: {
        userId: lone.userId,
        sourceKind: 'guard',
        sourceId: `cascade-${k}`,
        gameSlug: 'pool-dice',
        wagered: '10',
        points: 1,
        termsVersion: 'guard',
        earnedAt: new Date(),
      },
    });
    await expect(sql('DELETE FROM users WHERE id = $1::uuid', lone.userId)).rejects.toThrow(/GP_APPEND_ONLY/);
    expect(await t.prisma.user.count({ where: { id: lone.userId } })).toBe(1);
    expect(await t.prisma.vipPointEntry.count({ where: { userId: lone.userId } })).toBe(1);
  });

  it('TRUNCATE is refused on every guarded table, with or without rows', async () => {
    for (const table of [
      'promo_tournaments',
      'promo_tournament_results',
      'promo_bonus_grants',
      'referrals',
      'referral_codes',
      'referral_fraud_flags',
      'referral_payout_requests',
      'referral_commissions',
      'referral_clicks',
    ]) {
      await rejects(`TRUNCATE ${table} CASCADE`);
    }
  });

  it('the only opt-in is the pre-existing gp.allow_truncate session setting; DELETE has no bypass', async () => {
    const code = `GRD${uid().toUpperCase()}`.slice(0, 12);
    const owner = await newPlayer(t);
    const row = await t.prisma.referralCode.create({ data: { userId: owner.userId, code } });
    const ROLLBACK = new Error('rollback');
    // with the setting, TRUNCATE passes the trigger (the same switch the ledger test resets use) — rolled back here
    await expect(
      t.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`);
        await tx.$executeRawUnsafe(`SET LOCAL gp.allow_truncate = 'on'`);
        await tx.$executeRawUnsafe('TRUNCATE referral_codes');
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
    expect(await count('referral_codes', row.id)).toBe(1);
    // …but the setting never lets a row be deleted
    await expect(
      t.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL gp.allow_truncate = 'on'`);
        await tx.$executeRawUnsafe('DELETE FROM referral_codes WHERE id = $1::uuid', row.id);
      }),
    ).rejects.toThrow(REJECTED);
    expect(await count('referral_codes', row.id)).toBe(1);
  });
});

describe('promo_bonus_grants: immutable terms, one-way status, exact release', () => {
  async function grant(status = 'active') {
    const owner = await newPlayer(t);
    const now = new Date();
    return t.prisma.promoBonusGrant.create({
      data: {
        userId: owner.userId,
        offerKey: `welcome-${uid()}`,
        termsVersion: 'guard',
        consentText: 'I accept',
        consentAt: now,
        bonusAmount: '100',
        wageringRequired: '1000',
        maxBet: '5',
        status,
        creditedAt: now,
        expiresAt: new Date(now.getTime() + 86_400_000),
        idempotencyKey: `guard-${uid()}`,
      },
    });
  }

  it('the terms a player accepted can never change, whatever the status', async () => {
    const g = await grant();
    for (const set of [
      'bonus_amount = 1000',
      'wagering_required = 1',
      'max_bet = 5000',
      `consent_text = 'edited'`,
      `terms_version = 'other'`,
      `expires_at = expires_at + interval '30 days'`,
      `offer_key = 'other'`,
    ]) {
      await rejects(`UPDATE promo_bonus_grants SET ${set} WHERE id = $1::uuid`, g.id);
    }
    await rejects('DELETE FROM promo_bonus_grants WHERE id = $1::uuid', g.id);
    expect(await count('promo_bonus_grants', g.id)).toBe(1);
  });

  it('an active grant can only be closed: completed releases exactly the bonus, forfeited / expired release nothing', async () => {
    const bad = await grant();
    // not a published state, no closing time, a partial / excess release, a release on forfeit
    await rejects(`UPDATE promo_bonus_grants SET status = 'reopened', closed_at = now() WHERE id = $1::uuid`, bad.id);
    await rejects(`UPDATE promo_bonus_grants SET status = 'completed', released_amount = 100 WHERE id = $1::uuid`, bad.id);
    await rejects(
      `UPDATE promo_bonus_grants SET status = 'completed', closed_at = now(), released_amount = 99 WHERE id = $1::uuid`,
      bad.id,
    );
    await rejects(
      `UPDATE promo_bonus_grants SET status = 'completed', closed_at = now(), released_amount = 1000 WHERE id = $1::uuid`,
      bad.id,
    );
    await rejects(
      `UPDATE promo_bonus_grants SET status = 'forfeited', closed_at = now(), released_amount = 100 WHERE id = $1::uuid`,
      bad.id,
    );
    await rejects(`UPDATE promo_bonus_grants SET released_amount = 100 WHERE id = $1::uuid`, bad.id);
    await rejects(`UPDATE promo_bonus_grants SET closed_at = now() WHERE id = $1::uuid`, bad.id);
    expect((await t.prisma.promoBonusGrant.findUniqueOrThrow({ where: { id: bad.id } })).status).toBe('active');

    // the three legitimate closes the welcome service performs
    const done = await grant();
    await t.prisma.promoBonusGrant.update({
      where: { id: done.id },
      data: { status: 'completed', closedAt: new Date(), wageredAtClose: '1000', releasedAmount: '100' },
    });
    const forfeited = await grant();
    await t.prisma.promoBonusGrant.update({
      where: { id: forfeited.id },
      data: { status: 'forfeited', closedAt: new Date(), wageredAtClose: '40' },
    });
    const expired = await grant();
    await t.prisma.promoBonusGrant.update({
      where: { id: expired.id },
      data: { status: 'expired', closedAt: expired.expiresAt, wageredAtClose: '40' },
    });
    expect(
      (await t.prisma.promoBonusGrant.findMany({ where: { id: { in: [done.id, forfeited.id, expired.id] } } }))
        .map((g) => g.status)
        .sort(),
    ).toEqual(['completed', 'expired', 'forfeited']);
  });

  it('a closed grant is final: it cannot be reopened, re-released or have its closing data edited', async () => {
    for (const status of ['completed', 'forfeited', 'expired']) {
      const g = await grant();
      await t.prisma.promoBonusGrant.update({
        where: { id: g.id },
        data: {
          status,
          closedAt: new Date(),
          wageredAtClose: '1',
          ...(status === 'completed' ? { releasedAmount: '100' } : {}),
        },
      });
      await rejects(`UPDATE promo_bonus_grants SET status = 'active' WHERE id = $1::uuid`, g.id);
      await rejects(`UPDATE promo_bonus_grants SET released_amount = 50 WHERE id = $1::uuid`, g.id);
      await rejects(`UPDATE promo_bonus_grants SET wagered_at_close = 0 WHERE id = $1::uuid`, g.id);
      await rejects(`UPDATE promo_bonus_grants SET closed_at = now() + interval '1 day' WHERE id = $1::uuid`, g.id);
    }
  });
});

describe('promo_tournaments.settled_at and referral_codes', () => {
  async function tournament() {
    const start = new Date(Date.UTC(2090, 0, 1) + Math.floor(Math.random() * 1e9));
    return t.prisma.promoTournament.create({
      data: {
        slug: `guard-${uid()}`,
        gameSlug: 'orbit-rush',
        title: 'guard',
        startsAt: start,
        endsAt: new Date(start.getTime() + 7 * 86_400_000),
        prizePool: '100',
        tiers: [],
        topPaid: 1,
        termsVersion: 'guard',
      },
    });
  }

  it('settled_at cannot be set without settling, is set once with the settle, and never changes afterwards', async () => {
    const tour = await tournament();
    await rejects(`UPDATE promo_tournaments SET settled_at = now() WHERE id = $1::uuid`, tour.id);
    // the compare-and-set the settle job performs
    const claimed = await t.prisma.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE promo_tournaments SET status = 'settled', settled_at = now() WHERE id = $1::uuid AND status = 'scheduled' RETURNING id::text AS id`,
      tour.id,
    );
    expect(claimed).toHaveLength(1);
    await rejects(`UPDATE promo_tournaments SET settled_at = settled_at + interval '1 day' WHERE id = $1::uuid`, tour.id);
    await rejects(`UPDATE promo_tournaments SET settled_at = NULL WHERE id = $1::uuid`, tour.id);
    await rejects(`UPDATE promo_tournaments SET status = 'scheduled' WHERE id = $1::uuid`, tour.id);
    await rejects(`DELETE FROM promo_tournaments WHERE id = $1::uuid`, tour.id);
    // a second settle is a no-op (the status compare-and-set matches nothing)
    const again = await t.prisma.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE promo_tournaments SET status = 'settled', settled_at = now() WHERE id = $1::uuid AND status = 'scheduled' RETURNING id::text AS id`,
      tour.id,
    );
    expect(again).toHaveLength(0);
  });

  it('money#8: payouts_completed_at is set once, for a settled tournament, and never cleared or moved (migration 20261202110000)', async () => {
    const tour = await tournament();
    // not on a tournament that has not settled
    await rejects(`UPDATE promo_tournaments SET payouts_completed_at = now() WHERE id = $1::uuid`, tour.id);
    await t.prisma.$queryRawUnsafe(
      `UPDATE promo_tournaments SET status = 'settled', settled_at = now() WHERE id = $1::uuid AND status = 'scheduled' RETURNING id::text AS id`,
      tour.id,
    );
    // an unrelated update of a settled tournament (no change to the marker) still works
    await sql(`UPDATE promo_tournaments SET title = title WHERE id = $1::uuid`, tour.id);
    // the compare-and-set the distribution performs (tournament.service markDistributed): NULL -> now, exactly once
    const marked = await t.prisma.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE promo_tournaments SET payouts_completed_at = now() WHERE id = $1::uuid AND status = 'settled' AND payouts_completed_at IS NULL RETURNING id::text AS id`,
      tour.id,
    );
    expect(marked).toHaveLength(1);
    await rejects(`UPDATE promo_tournaments SET payouts_completed_at = NULL WHERE id = $1::uuid`, tour.id);
    await rejects(
      `UPDATE promo_tournaments SET payouts_completed_at = payouts_completed_at + interval '1 day' WHERE id = $1::uuid`,
      tour.id,
    );
    await rejects(`UPDATE promo_tournaments SET payouts_completed_at = now() WHERE id = $1::uuid`, tour.id);
    // a second distribution marks nothing (the IS NULL compare-and-set matches no row)
    const again = await t.prisma.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE promo_tournaments SET payouts_completed_at = now() WHERE id = $1::uuid AND status = 'settled' AND payouts_completed_at IS NULL RETURNING id::text AS id`,
      tour.id,
    );
    expect(again).toHaveLength(0);
    // the earlier rules of the guard are untouched
    await rejects(`UPDATE promo_tournaments SET settled_at = NULL WHERE id = $1::uuid`, tour.id);
    await rejects(`UPDATE promo_tournaments SET status = 'scheduled' WHERE id = $1::uuid`, tour.id);
    await rejects(`UPDATE promo_tournaments SET prize_pool = 1 WHERE id = $1::uuid`, tour.id);
    await rejects(`DELETE FROM promo_tournaments WHERE id = $1::uuid`, tour.id);
  });

  it('a referral code is never changed, deleted or re-issued; it can be disabled once and stays disabled', async () => {
    const owner = await newPlayer(t);
    const other = await newPlayer(t);
    const code = `GRC${uid().toUpperCase()}`.slice(0, 12);
    const row = await t.prisma.referralCode.create({ data: { userId: owner.userId, code } });
    await rejects(`UPDATE referral_codes SET code = 'X${uid()}' WHERE id = $1::uuid`, row.id);
    await rejects(`UPDATE referral_codes SET user_id = $2::uuid WHERE id = $1::uuid`, row.id, other.userId);
    await rejects(`UPDATE referral_codes SET is_demo = NOT is_demo WHERE id = $1::uuid`, row.id);
    await rejects('DELETE FROM referral_codes WHERE id = $1::uuid', row.id);
    await sql(`UPDATE referral_codes SET disabled_at = now() WHERE id = $1::uuid`, row.id);
    await rejects(`UPDATE referral_codes SET disabled_at = NULL WHERE id = $1::uuid`, row.id);
    await rejects(`UPDATE referral_codes SET disabled_at = now() + interval '1 day' WHERE id = $1::uuid`, row.id);
    expect(await count('referral_codes', row.id)).toBe(1);
  });

  it('the payout-request guard keeps its published transitions (requested → approved) and refuses the rest', async () => {
    const owner = await newPlayer(t);
    const req = await t.prisma.referralPayoutRequest.create({
      data: {
        reference: `PO-G${uid()}`,
        userId: owner.userId,
        amount: '10',
        kycLevelAtRequest: 'basic',
        twoFactorMethod: 'totp',
        termsVersion: 'guard',
        idempotencyKey: `guard-${uid()}`,
        isDemo: true,
      },
    });
    await rejects(`UPDATE referral_payout_requests SET amount = 1000 WHERE id = $1::uuid`, req.id);
    await rejects(`UPDATE referral_payout_requests SET status = 'paid' WHERE id = $1::uuid`, req.id);
    await rejects('DELETE FROM referral_payout_requests WHERE id = $1::uuid', req.id);
    await sql(`UPDATE referral_payout_requests SET status = 'approved' WHERE id = $1::uuid`, req.id);
    await rejects(`UPDATE referral_payout_requests SET status = 'requested' WHERE id = $1::uuid`, req.id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
// fx8 (wave-3 verification, power#4 / power#12 / runner#13): migration 20261203140000_admin_append_only_hardening
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
type Tx = Prisma.TransactionClient;

/** Run `fn` inside ONE transaction that is always rolled back (nothing is left behind in the shared test database). */
async function scratch(fn: (tx: Tx) => Promise<void>) {
  const ROLLBACK = new Error('rollback');
  await expect(
    t.prisma.$transaction(
      async (tx) => {
        await fn(tx);
        throw ROLLBACK;
      },
      { timeout: 60_000, maxWait: 30_000 },
    ),
  ).rejects.toBe(ROLLBACK);
}
/** The statement must fail; the transaction survives (SAVEPOINT) so the next statement can run. Returns the error text. */
async function fails(tx: Tx, query: string, ...params: unknown[]): Promise<string> {
  await tx.$executeRawUnsafe('SAVEPOINT fx8_try');
  try {
    await tx.$executeRawUnsafe(query, ...params);
  } catch (err) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT fx8_try');
    return String(err);
  }
  throw new Error(`expected this statement to be refused: ${query.slice(0, 120)}`);
}

describe('wave-3 record tables: TRUNCATE and DELETE are refused (power#4 / power#12)', () => {
  it('TRUNCATE is refused on system_settings, platform_incidents, sanctions_screenings, marketing_versions / items, affiliate states and fraud cases', async () => {
    for (const table of [
      'system_settings',
      'platform_incidents',
      'sanctions_screenings',
      'marketing_versions',
      'marketing_items',
      'affiliate_admin_states',
      'affiliate_fraud_cases',
      // already guarded by their own migrations — still guarded
      'game_config_versions',
      'game_config_activations',
      'game_status_events',
      'aml_case_notes',
    ])
      await rejects(`TRUNCATE ${table} CASCADE`);
  });

  it('a sanctions screening is a record: never deleted, identity and result frozen, a decision written once', async () => {
    await scratch(async (tx) => {
      const id = randomUUID();
      const admin = randomUUID();
      await tx.$executeRawUnsafe(
        `INSERT INTO sanctions_screenings (id, subject_type, subject_value, provider, outcome, status, requested_by_admin_id, requested_by_name, idempotency_key, updated_at)
         VALUES ($1::uuid, 'name', 'Test Subject', 'demo_list', 'potential_match', 'needs_review', $2::uuid, 'Req', $3, now())`,
        id,
        admin,
        `fx8-${uid()}`,
      );
      expect(await fails(tx, `DELETE FROM sanctions_screenings WHERE id = $1::uuid`, id)).toMatch(REJECTED);
      expect(await fails(tx, `UPDATE sanctions_screenings SET subject_value = 'Other' WHERE id = $1::uuid`, id)).toMatch(/identity and result/);
      expect(await fails(tx, `UPDATE sanctions_screenings SET outcome = 'no_match_in_list' WHERE id = $1::uuid`, id)).toMatch(/identity and result/);
      expect(await fails(tx, `UPDATE sanctions_screenings SET status = 'no_match' WHERE id = $1::uuid`, id)).toMatch(/not allowed/);
      // the decision the services write (status + decision columns) still works, exactly once
      await tx.$executeRawUnsafe(
        `UPDATE sanctions_screenings SET status = 'dismissed', decision_reason = 'False positive', decided_by_admin_id = $2::uuid, decided_at = now() WHERE id = $1::uuid`,
        id,
        randomUUID(),
      );
      expect(await fails(tx, `UPDATE sanctions_screenings SET decision_reason = 'Edited later' WHERE id = $1::uuid`, id)).toMatch(/final/);
      expect(await fails(tx, `UPDATE sanctions_screenings SET status = 'confirmed' WHERE id = $1::uuid`, id)).toMatch(/final/);
    });
  });

  it('a marketing version decision is frozen once the version leaves in_review (the author-cannot-approve rule holds afterwards too)', async () => {
    await scratch(async (tx) => {
      const itemId = randomUUID();
      const author = randomUUID();
      const reviewer = randomUUID();
      await tx.$executeRawUnsafe(
        `INSERT INTO marketing_items (id, kind, number, created_by_admin_id, created_by_name, updated_at) VALUES ($1::uuid, 'banner', $2, $3::uuid, 'Author', now())`,
        itemId,
        900_000_000 + Math.floor(Math.random() * 90_000_000),
        author,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO marketing_versions (id, item_id, version, content, change_note, author_admin_id, author_name)
         VALUES ($3::uuid, $1::uuid, 1, '{}'::jsonb, 'first', $2::uuid, 'Author')`,
        itemId,
        author,
        randomUUID(),
      );
      const versionId = (await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM marketing_versions WHERE item_id = $1::uuid`, itemId))[0]!.id;
      await tx.$executeRawUnsafe(`UPDATE marketing_versions SET status = 'in_review', submitted_at = now(), submit_note = 'ready' WHERE id = $1::uuid`, versionId);
      // approving as the author is refused (the existing rule) …
      expect(await fails(tx, `UPDATE marketing_versions SET status = 'approved', decided_by_admin_id = $2::uuid, decided_by_name = 'Author', decided_at = now() WHERE id = $1::uuid`, versionId, author)).toMatch(/author cannot approve/);
      // … a different reviewer may, with the decision columns written in the same step
      await tx.$executeRawUnsafe(
        `UPDATE marketing_versions SET status = 'approved', decided_by_admin_id = $2::uuid, decided_by_name = 'Reviewer', decided_at = now(), decision_reason = 'Checklist complete', checklist = '{"a":true}'::jsonb, findings = '[]'::jsonb WHERE id = $1::uuid`,
        versionId,
        reviewer,
      );
      // … and afterwards NOTHING about the decision can be rewritten (it used to be: decided_by could be set to the author)
      expect(await fails(tx, `UPDATE marketing_versions SET decided_by_admin_id = $2::uuid WHERE id = $1::uuid`, versionId, author)).toMatch(/decision of a marketing version is final/);
      expect(await fails(tx, `UPDATE marketing_versions SET decision_reason = 'rewritten' WHERE id = $1::uuid`, versionId)).toMatch(/final/);
      expect(await fails(tx, `UPDATE marketing_versions SET checklist = '{"a":false}'::jsonb WHERE id = $1::uuid`, versionId)).toMatch(/final/);
      expect(await fails(tx, `UPDATE marketing_versions SET findings = '[1]'::jsonb WHERE id = $1::uuid`, versionId)).toMatch(/final/);
      expect(await fails(tx, `UPDATE marketing_versions SET content = '{"x":1}'::jsonb WHERE id = $1::uuid`, versionId)).toMatch(/immutable/);
      expect(await fails(tx, `DELETE FROM marketing_versions WHERE id = $1::uuid`, versionId)).toMatch(/cannot be deleted/);
      // the one transition that follows an approval still works
      await tx.$executeRawUnsafe(`UPDATE marketing_versions SET status = 'superseded' WHERE id = $1::uuid`, versionId);
    });
  });
});

describe('the deferred "audit row required" triggers also check WHO (forged-actor audit rows are refused)', () => {
  /**
   * The trigger looks for an audit row with `xmin = txid_current()`, so every case runs in its OWN transaction (a SAVEPOINT would give
   * later rows a sub-transaction id). `SET CONSTRAINTS ALL IMMEDIATE` makes the deferred trigger fire at the end of each statement
   * instead of COMMIT, so a refused case aborts its transaction and an accepted one is rolled back by the helper.
   */
  const inTx = (fn: (tx: Tx) => Promise<void>) =>
    t.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
        await fn(tx);
      },
      { timeout: 60_000, maxWait: 30_000 },
    );
  const refused = (fn: (tx: Tx) => Promise<void>) =>
    expect(inTx(fn)).rejects.toThrow(/without a matching audit row/);
  const accepted = async (fn: (tx: Tx) => Promise<void>) => {
    const ROLLBACK = new Error('rollback');
    await expect(
      inTx(async (tx) => {
        await fn(tx);
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  };
  const audit = (tx: Tx, a: { id: string; name: string }, action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) =>
    t.app.get(AuditService).record(
      { actorType: 'admin', actorId: a.id, actorLabel: a.name, action, targetType, targetId, reason: 'fx8 guard test', metadata },
      tx,
    );

  it('system_settings: no audit row, an audit row of ANOTHER admin, or of a non-admin is refused; the same admin passes', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'super_admin', 'Guard A'), createAdmin(t, 'super_admin', 'Guard B')]);
    const A = { id: a.id, name: 'Guard A' };
    const B = { id: b.id, name: 'Guard B' };
    const key = `fx8.guard.${uid()}`;
    const insert = (tx: Tx, by: string, k = key) =>
      tx.$executeRawUnsafe(
        `INSERT INTO system_settings (id, key, value, version, updated_by, updated_at) VALUES (gen_random_uuid(), $1, '{}'::jsonb, 1, $2, now())`,
        k,
        by,
      );
    // 1. a raw write with no audit row at all
    await refused(async (tx) => void (await insert(tx, A.id)));
    // 2. an audit row exists, but for ANOTHER actor (the forgery the old trigger accepted)
    await refused(async (tx) => {
      await audit(tx, B, 'system.setting.updated', 'system_setting', key, { version: 1 });
      await insert(tx, A.id);
    });
    // 3. an audit row whose actor is not an admin at all
    await refused(async (tx) => {
      const ghost = { id: randomUUID(), name: 'Ghost' };
      await audit(tx, ghost, 'system.setting.updated', 'system_setting', key, { version: 1 });
      await insert(tx, ghost.id);
    });
    // 4. the legitimate path: the audit row of the SAME admin (and version) in the same transaction
    await accepted(async (tx) => {
      await audit(tx, A, 'system.setting.updated', 'system_setting', key, { version: 1 });
      await insert(tx, A.id);
    });
    // 5. an UPDATE needs its own audit row naming the new version and the SAME actor
    await refused(async (tx) => {
      await audit(tx, A, 'system.setting.updated', 'system_setting', key, { version: 1 });
      await insert(tx, A.id);
      await audit(tx, B, 'system.setting.updated', 'system_setting', key, { version: 2 });
      await tx.$executeRawUnsafe(`UPDATE system_settings SET version = 2, updated_by = $2 WHERE key = $1`, key, A.id);
    });
    await accepted(async (tx) => {
      await audit(tx, A, 'system.setting.updated', 'system_setting', key, { version: 1 });
      await insert(tx, A.id);
      await audit(tx, B, 'system.setting.updated', 'system_setting', key, { version: 2 });
      await tx.$executeRawUnsafe(`UPDATE system_settings SET version = 2, updated_by = $2 WHERE key = $1`, key, B.id);
    });
  });

  it('platform_incidents: an insert must be audited by its creator', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'super_admin', 'Guard C'), createAdmin(t, 'super_admin', 'Guard D')]);
    const id = randomUUID();
    const insert = (tx: Tx, by: string) =>
      tx.$executeRawUnsafe(
        `INSERT INTO platform_incidents (id, title, summary, status, impact, components, updates, started_at, created_by, updated_at)
         VALUES ($1::uuid, 'T', 'S', 'investigating', 'minor', ARRAY['web'], '[]'::jsonb, now(), $2, now())`,
        id,
        by,
      );
    await refused(async (tx) => {
      await audit(tx, { id: b.id, name: 'Guard D' }, 'platform.incident.created', 'platform_incident', id);
      await insert(tx, a.id); // created_by = C, audit by D
    });
    await accepted(async (tx) => {
      await audit(tx, { id: b.id, name: 'Guard D' }, 'platform.incident.created', 'platform_incident', id);
      await insert(tx, b.id); // created_by = D, audit by D
    });
  });

  it('game_config_activations and game_status_events cannot be written without their audit row (runner#13) — with a real approved request behind each', async () => {
    const a = await createAdmin(t, 'compliance', 'Guard E');
    const b = await createAdmin(t, 'compliance', 'Guard F');
    const r = await createAdmin(t, 'super_admin', 'Guard R');
    const E = { id: a.id, name: 'Guard E' };
    const F = { id: b.id, name: 'Guard F' };
    const R = { id: r.id, name: 'Guard R' };
    /** A four-eyes request of R decided (approved) by E, in THIS transaction — exactly what the approval path does. */
    const approved = async (tx: Tx, action: string, targetType: string, slug: string) => {
      const row = await tx.adminApproval.create({
        data: { action, targetType, targetId: slug, requestedByAdminId: R.id, requestReason: 'fx16 guard test', payload: { expiresAt: '2030-01-01T00:00:00.000Z' } },
      });
      await tx.adminApproval.update({
        where: { id: row.id },
        data: { status: 'approved', decidedByAdminId: E.id, decisionReason: 'fx16 guard test', decidedAt: new Date() },
      });
      return row.id;
    };
    const statusEvent = (tx: Tx, approvalId: string) =>
      tx.$executeRawUnsafe(
        `INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
         VALUES (gen_random_uuid(), 'pool-dice', 'paused', now(), 'fx8', $1::uuid, 'R', $2::uuid, 'Guard E', $3::uuid)`,
        R.id,
        E.id,
        approvalId,
      );
    const version = async (tx: Tx, approvalId: string, slug = 'pool-dice') =>
      tx.gameConfigVersion.create({
        data: { gameSlug: slug, version: 900_000 + Math.floor(Math.random() * 90_000), baseVersion: 0, settings: {}, changes: [], reason: 'fx16', requestedByAdminId: R.id, requestedByName: R.name, approvalId },
      });
    const activation = (tx: Tx, v: { id: string; gameSlug: string; version: number }) =>
      tx.$executeRawUnsafe(
        `INSERT INTO game_config_activations (id, version_id, game_slug, version, effective_from, approved_by_admin_id, approved_by_name, decision_reason)
         VALUES (gen_random_uuid(), $1::uuid, $2, $3, now(), $4::uuid, 'Guard E', 'fx8')`,
        v.id,
        v.gameSlug,
        v.version,
        E.id,
      );
    const none = /without a matching audit row/;
    const fourEyes = /without an approved four-eyes request/;
    const refusedWith = (re: RegExp, fn: (tx: Tx) => Promise<void>) => expect(inTx(fn)).rejects.toThrow(re);

    // ── the audit requirement (runner#13) is unchanged ──
    await refusedWith(none, async (tx) => void (await statusEvent(tx, await approved(tx, 'games.status.change', 'game_status', 'pool-dice')))); // no audit row at all
    await refusedWith(none, async (tx) => {
      await audit(tx, F, 'games.status.applied', 'game_status', 'pool-dice'); // approved by E, audited as F
      await statusEvent(tx, await approved(tx, 'games.status.change', 'game_status', 'pool-dice'));
    });
    await refusedWith(none, async (tx) => {
      const v = await version(tx, await approved(tx, 'games.config.change', 'game_config', 'pool-dice'));
      await activation(tx, v);
    });

    // ── power#2: four-eyes in the database ──
    // (1) an approval id that does not exist (the verifier forged 55 events like this, with one audit row)
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      await statusEvent(tx, randomUUID());
    });
    // (2) an approval that is still PENDING
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      const pending = await tx.adminApproval.create({ data: { action: 'games.status.change', targetType: 'game_status', targetId: 'pool-dice', requestedByAdminId: R.id, requestReason: 'fx16', payload: {} } });
      await statusEvent(tx, pending.id);
    });
    // (3) the approval was decided by someone OTHER than the admin the event names
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, F, 'games.status.applied', 'game_status', 'pool-dice');
      const id = await approved(tx, 'games.status.change', 'game_status', 'pool-dice'); // decided by E
      await tx.$executeRawUnsafe(`INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
         VALUES (gen_random_uuid(), 'pool-dice', 'paused', now(), 'fx16', $1::uuid, 'R', $2::uuid, 'Guard F', $3::uuid)`, R.id, F.id, id);
    });
    // (4) an approval for ANOTHER game, or for a configuration change, or of another action
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      await statusEvent(tx, await approved(tx, 'games.status.change', 'game_status', 'skyline'));
    });
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      await statusEvent(tx, await approved(tx, 'games.config.change', 'game_config', 'pool-dice'));
    });
    // (5) an event whose recorded requester is not the requester of the approval
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      const id = await approved(tx, 'games.status.change', 'game_status', 'pool-dice');
      await tx.$executeRawUnsafe(`INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
         VALUES (gen_random_uuid(), 'pool-dice', 'paused', now(), 'fx16', $1::uuid, 'F', $2::uuid, 'Guard E', $3::uuid)`, F.id, E.id, id);
    });
    // the legitimate path: an approved request of R decided by E, the audit row of E, all in one transaction
    await accepted(async (tx) => {
      await audit(tx, E, 'games.status.applied', 'game_status', 'pool-dice');
      await statusEvent(tx, await approved(tx, 'games.status.change', 'game_status', 'pool-dice'));
    });

    // configuration activations: the version must belong to THIS approval
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.config.applied', 'game_config', 'pool-dice');
      await activation(tx, { id: randomUUID(), gameSlug: 'pool-dice', version: 123_456 }); // a version that does not exist
    });
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.config.applied', 'game_config', 'pool-dice');
      const pending = await tx.adminApproval.create({ data: { action: 'games.config.change', targetType: 'game_config', targetId: 'pool-dice', requestedByAdminId: R.id, requestReason: 'fx16', payload: {} } });
      await activation(tx, await version(tx, pending.id)); // its request was never approved
    });
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.config.applied', 'game_config', 'pool-dice');
      const v = await version(tx, await approved(tx, 'games.config.change', 'game_config', 'pool-dice'));
      await activation(tx, { ...v, version: v.version + 1 }); // the version number is not the one that was approved
    });
    await refusedWith(fourEyes, async (tx) => {
      await audit(tx, E, 'games.config.applied', 'game_config', 'skyline');
      const v = await version(tx, await approved(tx, 'games.config.change', 'game_config', 'pool-dice'));
      await activation(tx, { ...v, gameSlug: 'skyline' }); // a version of another game
    });
    await accepted(async (tx) => {
      await audit(tx, E, 'games.config.applied', 'game_config', 'pool-dice');
      const v = await version(tx, await approved(tx, 'games.config.change', 'game_config', 'pool-dice'));
      await activation(tx, v);
    });
  });

  it('a stray INSERT with a forged audit row and an invented approval id is refused AT COMMIT (the constraint triggers are deferred)', async () => {
    const [e] = await Promise.all([createAdmin(t, 'compliance', 'Guard H')]);
    const E = { id: e.id, name: 'Guard H' };
    const before = await t.prisma.gameStatusEvent.count();
    await expect(
      t.prisma.$transaction(async (tx) => {
        await t.app.get(AuditService).record(
          { actorType: 'admin', actorId: E.id, actorLabel: E.name, action: 'games.status.applied', targetType: 'game_status', targetId: 'pool-dice', reason: 'fx16 forged', metadata: {} },
          tx,
        );
        // no SET CONSTRAINTS: the INSERT itself succeeds, the COMMIT is what refuses it
        await tx.$executeRawUnsafe(
          `INSERT INTO game_status_events (id, game_slug, state, starts_at, reason, requested_by_admin_id, requested_by_name, approved_by_admin_id, approved_by_name, approval_id)
           VALUES (gen_random_uuid(), 'pool-dice', 'paused', now(), 'forged', $1::uuid, 'R', $1::uuid, 'Guard H', gen_random_uuid())`,
          E.id,
        );
      }),
    ).rejects.toThrow(/without an approved four-eyes request/);
    expect(await t.prisma.gameStatusEvent.count()).toBe(before);
  });

  it('feature_flags: a change needs an audit row of an admin, in the same transaction, for THIS value (power#4)', async () => {
    const [a] = await Promise.all([createAdmin(t, 'super_admin', 'Guard G')]);
    const G = { id: a.id, name: 'Guard G' };
    const key = `fx16.guard.${uid()}`;
    const refusedWith = (fn: (tx: Tx) => Promise<void>) => expect(inTx(fn)).rejects.toThrow(/feature_flags ".*" changed without a matching audit row/);
    const flag = (tx: Tx) => tx.$executeRawUnsafe(`INSERT INTO feature_flags (id, key, enabled, updated_at) VALUES (gen_random_uuid(), $1, true, now())`, key);
    // an INSERT of an ENABLED flag (the default of every flag, what the seed writes) changes nothing and needs no audit row
    await accepted(async (tx) => void (await flag(tx)));
    // an INSERT that switches something OFF does
    await refusedWith(async (tx) => void (await tx.$executeRawUnsafe(`INSERT INTO feature_flags (id, key, enabled, updated_at) VALUES (gen_random_uuid(), $1, false, now())`, key)));
    // the informational, locked-off real_money flag is the one OFF row the seed writes
    await accepted(async (tx) => {
      await tx.$executeRawUnsafe(
        `INSERT INTO feature_flags (id, key, enabled, updated_at) VALUES (gen_random_uuid(), 'real_money.enabled', false, now()) ON CONFLICT (key) DO NOTHING`,
      );
    });
    // an UPDATE — even one that changes nothing (the verifier's probe) — needs one
    await refusedWith(async (tx) => {
      await flag(tx);
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = enabled WHERE key = $1`, key);
    });
    // …and so does a DELETE
    await refusedWith(async (tx) => {
      await flag(tx);
      await tx.$executeRawUnsafe(`DELETE FROM feature_flags WHERE key = $1`, key);
    });
    // an audit row of a NON-admin, of ANOTHER key, of ANOTHER action or for ANOTHER value does not count
    await refusedWith(async (tx) => {
      const ghost = { id: randomUUID(), name: 'Ghost' };
      await flag(tx);
      await audit(tx, ghost, 'system.flag.changed', 'system_flag', key, { to: false });
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
    await refusedWith(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'system.flag.changed', 'system_flag', `${key}.other`, { to: false });
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
    await refusedWith(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'system.setting.updated', 'system_flag', key, { to: false });
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
    await refusedWith(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'system.flag.changed', 'system_flag', key, { to: true }); // the audit row says ON, the row goes OFF
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
    // the S6 flag request: system.flag.changed with the new value; the entries breaker: pool.circuit_breaker.applied with its action
    await accepted(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'system.flag.changed', 'system_flag', key, { to: false });
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
    await accepted(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'pool.circuit_breaker.applied', 'feature_flag', key, { action: 'pause_new_entries' });
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
      await audit(tx, G, 'system.flag.changed', 'system_flag', key, { to: true });
      await tx.$executeRawUnsafe(`DELETE FROM feature_flags WHERE key = $1`, key);
    });
    await refusedWith(async (tx) => {
      await flag(tx);
      await audit(tx, G, 'pool.circuit_breaker.applied', 'feature_flag', key, { action: 'resume_new_entries' }); // says ON
      await tx.$executeRawUnsafe(`UPDATE feature_flags SET enabled = false WHERE key = $1`, key);
    });
  });
});

describe('admin_approvals: the four-eyes decision record is guarded in the database (power#7)', () => {
  /** A pending request of admin A as a real row, inside the rolled-back scratch transaction. */
  async function pending(tx: Tx, requester: string, payload: Record<string, unknown> = { expiresAt: '2030-01-01T00:00:00.000Z', ref: 'GC-0001' }) {
    return tx.adminApproval.create({
      data: { action: 'games.config.change', targetType: 'game_config', targetId: `g-${uid()}`, requestedByAdminId: requester, requestReason: 'fx12 guard test', payload: payload as Prisma.InputJsonObject },
    });
  }

  it('DELETE and TRUNCATE are refused; identity columns and existing payload keys can never change; keys may be added', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'super_admin', 'Guard A'), createAdmin(t, 'compliance', 'Guard B')]);
    await scratch(async (tx) => {
      const row = await pending(tx, a.id);
      expect(await fails(tx, 'DELETE FROM admin_approvals WHERE id = $1::uuid', row.id)).toMatch(/GP_APPEND_ONLY/);
      expect(await fails(tx, 'TRUNCATE admin_approvals CASCADE')).toMatch(/truncate|GP_APPEND_ONLY|not allowed/i);
      for (const [column, value] of [
        ['action', `'x.y'`],
        ['target_type', `'x'`],
        ['target_id', `'other'`],
        ['request_reason', `'rewritten reason'`],
        ['created_at', `now() - interval '30 hours'`],
        ['requested_by_admin_id', `'${b.id}'::uuid`],
      ] as const)
        expect(await fails(tx, `UPDATE admin_approvals SET ${column} = ${value} WHERE id = $1::uuid`, row.id), column).toMatch(/GP_APPEND_ONLY/);
      // a payload key keeps its value and cannot be dropped …
      expect(await fails(tx, `UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', '"2099-01-01T00:00:00.000Z"') WHERE id = $1::uuid`, row.id)).toMatch(/payload/);
      expect(await fails(tx, `UPDATE admin_approvals SET payload = payload - 'ref' WHERE id = $1::uuid`, row.id)).toMatch(/payload/);
      // … but it can grow (the services append `ref` and `execution`)
      await tx.$executeRawUnsafe(`UPDATE admin_approvals SET payload = payload || '{"execution":{"ok":true}}'::jsonb WHERE id = $1::uuid`, row.id);
      // a pending request carries no decision columns
      expect(await fails(tx, `UPDATE admin_approvals SET decision_reason = 'sneaky' WHERE id = $1::uuid`, row.id)).toMatch(/decision/);
    });
  });

  it('only pending → decided; an approval needs a decider who is not the requester; a decided row is final', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'super_admin', 'Guard A2'), createAdmin(t, 'compliance', 'Guard B2')]);
    await scratch(async (tx) => {
      const row = await pending(tx, a.id);
      // no decider, or the requester as decider: not an approval
      expect(await fails(tx, `UPDATE admin_approvals SET status = 'approved' WHERE id = $1::uuid`, row.id)).toMatch(/decider/);
      expect(await fails(tx, `UPDATE admin_approvals SET status = 'approved', decided_by_admin_id = $2::uuid, decided_at = now() WHERE id = $1::uuid`, row.id, a.id)).toMatch(/decider/);
      // a different admin approves (what every module does)
      await tx.$executeRawUnsafe(`UPDATE admin_approvals SET status = 'approved', decided_by_admin_id = $2::uuid, decision_reason = 'ok', decided_at = now() WHERE id = $1::uuid`, row.id, b.id);
      // final: no way back, no change of decider / reason / time, no other terminal state
      for (const set of [`status = 'pending'`, `status = 'rejected'`, `status = 'cancelled'`, `status = 'expired'`, `decided_by_admin_id = '${a.id}'::uuid`, `decision_reason = 'rewritten'`, `decided_at = now() + interval '1 day'`])
        expect(await fails(tx, `UPDATE admin_approvals SET ${set} WHERE id = $1::uuid`, row.id), set).toMatch(/final/);
      // expiry and withdrawal need no decider (system / requester)
      const lapsed = await pending(tx, a.id);
      await tx.$executeRawUnsafe(`UPDATE admin_approvals SET status = 'expired', updated_at = now() WHERE id = $1::uuid`, lapsed.id);
      const withdrawn = await pending(tx, a.id);
      await tx.$executeRawUnsafe(`UPDATE admin_approvals SET status = 'cancelled', decided_by_admin_id = $2::uuid, decision_reason = 'withdrawn', decided_at = now() WHERE id = $1::uuid`, withdrawn.id, a.id);
      expect(await fails(tx, `UPDATE admin_approvals SET status = 'approved', decided_by_admin_id = $2::uuid WHERE id = $1::uuid`, withdrawn.id, b.id)).toMatch(/final/);
    });
  });
});

describe('referral_payout_requests: `paid` needs an explicit opt-in nothing in this build sets (power#7)', () => {
  it('approved → paid is refused unless the transaction sets gp.real_money_payouts = on; every other move is unchanged', async () => {
    const owner = await newPlayer(t);
    await scratch(async (tx) => {
      const req = await tx.referralPayoutRequest.create({
        data: { reference: `PO-G${uid()}`, userId: owner.userId, amount: '10', kycLevelAtRequest: 'basic', twoFactorMethod: 'totp', termsVersion: 'guard', idempotencyKey: `guard-${uid()}`, isDemo: true },
      });
      await tx.$executeRawUnsafe(`UPDATE referral_payout_requests SET status = 'approved' WHERE id = $1::uuid`, req.id);
      expect(await fails(tx, `UPDATE referral_payout_requests SET status = 'paid' WHERE id = $1::uuid`, req.id)).toMatch(/real-money opt-in/);
    });
    await scratch(async (tx) => {
      const req = await tx.referralPayoutRequest.create({
        data: { reference: `PO-G${uid()}`, userId: owner.userId, amount: '10', kycLevelAtRequest: 'basic', twoFactorMethod: 'totp', termsVersion: 'guard', idempotencyKey: `guard-${uid()}`, isDemo: true },
      });
      await tx.$executeRawUnsafe(`UPDATE referral_payout_requests SET status = 'approved' WHERE id = $1::uuid`, req.id);
      // the explicit opt-in (nothing in the API, the seeds or the jobs sets it; REAL_MONEY_ENABLED=false stays the platform switch)
      await tx.$executeRawUnsafe(`SET LOCAL gp.real_money_payouts = 'on'`);
      await tx.$executeRawUnsafe(`UPDATE referral_payout_requests SET status = 'paid' WHERE id = $1::uuid`, req.id);
    });
    // the services only ever move requested → approved | rejected | cancelled; no source file mentions the setting
    const { execSync } = await import('node:child_process');
    const hits = execSync(`grep -rnE "(SET|set_config).*real_money_payouts" src prisma/seed*.ts || true`, { cwd: `${__dirname}/..`, encoding: 'utf8' });
    expect(hits.trim()).toBe('');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
// fx14 (wave-3 verification pass 3, runner#9): migration 20261203180000_approval_insert_guard
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('admin_approvals: a four-eyes request can only be CREATED pending, with no decision (runner#9)', () => {
  const INSERT = `INSERT INTO admin_approvals (id, action, target_type, target_id, requested_by_admin_id, request_reason, status, decided_by_admin_id, decision_reason, decided_at, payload, created_at, updated_at)
    VALUES (gen_random_uuid(), 'games.config.change', 'game_config', $1, $2::uuid, 'fx14 insert guard', $3::"ApprovalStatus", $4::uuid, $5, $6::timestamptz, '{}'::jsonb, now(), now())`;

  it('an INSERT that is already decided, names a decider, or makes the requester their own approver is refused; a pending INSERT is fine', async () => {
    const [a, b] = await Promise.all([createAdmin(t, 'super_admin', 'Guard I-A'), createAdmin(t, 'compliance', 'Guard I-B')]);
    await scratch(async (tx) => {
      const target = `g-${uid()}`;
      // the decision-by-the-requester row the finding described: approved, decided_by = requested_by
      expect(await fails(tx, INSERT, target, a.id, 'approved', a.id, 'self approved', new Date().toISOString())).toMatch(/GP_APPEND_ONLY/);
      // approved by somebody else is still not a way to create a row: a decision is an UPDATE of a pending row
      expect(await fails(tx, INSERT, target, a.id, 'approved', b.id, 'forged decision', new Date().toISOString())).toMatch(/GP_APPEND_ONLY/);
      // every other terminal status, and decision columns on a pending row
      for (const status of ['rejected', 'cancelled', 'expired'])
        expect(await fails(tx, INSERT, target, a.id, status, null, null, null), status).toMatch(/GP_APPEND_ONLY/);
      expect(await fails(tx, INSERT, target, a.id, 'pending', b.id, null, null)).toMatch(/GP_APPEND_ONLY/);
      expect(await fails(tx, INSERT, target, a.id, 'pending', null, 'sneaky', null)).toMatch(/GP_APPEND_ONLY/);
      expect(await fails(tx, INSERT, target, a.id, 'pending', null, null, new Date().toISOString())).toMatch(/GP_APPEND_ONLY/);
      // the normal path: a pending row with no decision, then the UPDATE rules of 20261203170000 apply to it
      await tx.$executeRawUnsafe(INSERT, target, a.id, 'pending', null, null, null);
      const row = await tx.adminApproval.findFirstOrThrow({ where: { targetId: target } });
      expect(row.status).toBe('pending');
      await tx.$executeRawUnsafe(`UPDATE admin_approvals SET status = 'approved', decided_by_admin_id = $2::uuid, decision_reason = 'ok', decided_at = now() WHERE id = $1::uuid`, row.id, b.id);
    });
  });

  it('every service path still creates pending rows (the prisma create used everywhere is accepted)', async () => {
    const a = await createAdmin(t, 'super_admin', 'Guard I-C');
    await scratch(async (tx) => {
      const row = await tx.adminApproval.create({
        data: { action: 'games.config.change', targetType: 'game_config', targetId: `g-${uid()}`, requestedByAdminId: a.id, requestReason: 'fx14 insert guard', payload: { expiresAt: '2030-01-01T00:00:00.000Z' } },
      });
      expect(row.status).toBe('pending');
      expect(row.decidedByAdminId).toBeNull();
    });
  });
});
