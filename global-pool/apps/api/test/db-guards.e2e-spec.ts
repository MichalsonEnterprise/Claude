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

import { createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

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
