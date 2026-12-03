/**
 * Close-out pass 4 (api-a):
 *   P4-Q19a  a `withdrawals_frozen` hold must not hide the player's OWN withdrawal history (read-only routes stay 200),
 *            while everything that quotes / pre-checks / requests / cancels a withdrawal is still refused with the hold
 *            payload. Reads stay scoped to the caller.
 *   P4-J63   the DEMO seed's latest settled history snapshot (#1,247 in the seed) becomes verifiable end to end:
 *            /pool/rounds/:n/verify recomputes its stored winners from a fixed, labelled DEV-mock randomness word and
 *            its entry list — with no ledger row, balance or prize amount touched.
 */
import { DEMO } from '@gp/shared';
import { deriveWinners } from '@gp/contracts/verify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '../src/common/errors';
import { MockVrfProvider } from '../src/modules/randomness/mock-vrf.provider';
import {
  DEFAULT_PRIZE_SPLIT_BPS,
  SelectionError,
  splitPool,
} from '../src/modules/randomness/selection';
import { materialiseSnapshotDraw, planSnapshotDraw } from '../src/modules/pool/demo-snapshot-draw';
import { AuditService } from '../src/modules/audit/audit.service';
import { toBaseUnits, fromBaseUnits, toUSDTString } from '@gp/shared/money';
import {
  bearer,
  createAdmin,
  createTestApp,
  demoDeposit,
  enrol2fa,
  newPlayer,
  totp,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

const randomAddress = () => `0x${uid().padEnd(40, '7')}`;

describe('P4-Q19a — a withdrawals hold keeps the withdrawal history readable', () => {
  /** A KYC-L2 player with 2FA and a funded balance who has already requested one withdrawal. */
  async function playerWithWithdrawal(amount = '100.00') {
    const p = await newPlayer(t);
    await demoDeposit(t, p, '500.00');
    await t
      .http()
      .post('/dev/kyc/approve')
      .set(bearer(p.token))
      .send({ level: 'level_2' })
      .expect(200);
    const secret = await enrol2fa(t, p);
    const wd = await t
      .http()
      .post('/withdrawals')
      .set(bearer(p.token))
      .send({
        network: 'arbitrum',
        address: randomAddress(),
        amount,
        idempotencyKey: `wd-${uid()}`,
        totpCode: await totp(secret, 1),
      })
      .expect(201);
    return { p, secret, wd: wd.body as { id: string; reference: string; status: string } };
  }

  async function freeze(p: TestPlayer) {
    const admin = await createAdmin(t, 'compliance');
    return t.prisma.userRestriction.create({
      data: {
        userId: p.userId,
        type: 'withdrawals_frozen',
        reason: 'e2e P4-Q19a hold',
        appliedByAdminId: admin.id,
      },
    });
  }

  const available = async (p: TestPlayer) =>
    (await t.http().get('/wallet/balances').set(bearer(p.token)).expect(200)).body
      .available as string;

  it('a frozen player lists, reads by id and reads by reference their earlier withdrawal (200, scoped to them)', async () => {
    const { p, wd } = await playerWithWithdrawal();
    const other = await playerWithWithdrawal('50.00');
    await freeze(p);

    // The hold is really on: the account gate says so.
    const gate = await t.http().get('/auth/account-status').set(bearer(p.token)).expect(200);
    expect(gate.body).toMatchObject({ gate: 'under_review', paused: { withdrawals: true } });

    const list = await t.http().get('/withdrawals').set(bearer(p.token)).expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: wd.id, reference: wd.reference, amount: '100.00' }),
    ]);

    const byId = await t.http().get(`/withdrawals/${wd.id}`).set(bearer(p.token)).expect(200);
    expect(byId.body).toMatchObject({ id: wd.id, reference: wd.reference });

    const byRef = await t
      .http()
      .get(`/withdrawals/ref/${wd.reference}`)
      .set(bearer(p.token))
      .expect(200);
    expect(byRef.body).toMatchObject({ id: wd.id, reference: wd.reference });
    expect(byRef.body).toHaveProperty('screening');

    // Reads stay scoped to the caller: another player's withdrawal is a 404 even for a frozen player.
    await t.http().get(`/withdrawals/${other.wd.id}`).set(bearer(p.token)).expect(404);
    await t.http().get(`/withdrawals/ref/${other.wd.reference}`).set(bearer(p.token)).expect(404);
  });

  it('quote, pre-check, a new request and a cancel are still refused with the hold payload (nothing moves)', async () => {
    const { p, secret, wd } = await playerWithWithdrawal();
    const before = await available(p);
    await freeze(p);

    const refused = (res: {
      status: number;
      body: { error?: { code?: string; details?: unknown } };
    }) => {
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { restriction: 'withdrawals_frozen' },
      });
    };
    refused(
      await t
        .http()
        .get('/withdrawals/quote')
        .query({ amount: '10.00', network: 'arbitrum' })
        .set(bearer(p.token)),
    );
    refused(
      await t
        .http()
        .get('/withdrawals/precheck')
        .query({ amount: '10.00', network: 'arbitrum', address: randomAddress() })
        .set(bearer(p.token)),
    );
    refused(
      await t
        .http()
        .post('/withdrawals')
        .set(bearer(p.token))
        .send({
          network: 'arbitrum',
          address: randomAddress(),
          amount: '10.00',
          idempotencyKey: `wd-${uid()}`,
          totpCode: await totp(secret, 2),
        }),
    );
    refused(await t.http().post(`/withdrawals/${wd.id}/cancel`).set(bearer(p.token)));

    // Nothing was requested, cancelled or moved by the refused calls.
    expect(await available(p)).toBe(before);
    const row = await t.prisma.withdrawal.findUniqueOrThrow({ where: { id: wd.id } });
    expect(row.status).toBe(wd.status);
    expect(await t.prisma.withdrawal.count({ where: { userId: p.userId } })).toBe(1);
  });

  it('without a hold the same routes work, and an unauthenticated read is still a 401', async () => {
    const { p, wd } = await playerWithWithdrawal();
    await t
      .http()
      .get('/withdrawals/quote')
      .query({ amount: '10.00', network: 'arbitrum' })
      .set(bearer(p.token))
      .expect(200);
    await t.http().get('/withdrawals').set(bearer(p.token)).expect(200);
    await t.http().get(`/withdrawals/ref/${wd.reference}`).set(bearer(p.token)).expect(200);
    await t.http().get('/withdrawals').expect(401);
    await t.http().get(`/withdrawals/${wd.id}`).expect(401);
  });

  it('onboarding is still required to read the history', async () => {
    const fresh = await newPlayer(t, { onboard: false });
    const res = await t.http().get('/withdrawals').set(bearer(fresh.token)).expect(403);
    expect(res.body.error.code).toBe('ONBOARDING_REQUIRED');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// P4-J63 — the seeded latest settled DEMO history round is verifiable end to end
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('P4-J63 — a seeded settled DEMO snapshot round becomes verifiable (no ledger rows touched)', () => {
  const tierOf = (rank: number) =>
    rank === 1 ? 'first' : rank === 2 ? 'second' : rank === 3 ? 'third' : 'runner_up';

  /** Rows this block creates (the DB is shared across runs): removed again afterwards — no ledger row is ever created. */
  const created = { roundIds: [] as string[], userIds: [] as string[] };
  afterAll(async () => {
    const roundId = { in: created.roundIds };
    await t.prisma.winner.deleteMany({ where: { roundId } });
    await t.prisma.entry.deleteMany({ where: { roundId } });
    await t.prisma.randomnessRequest.deleteMany({ where: { roundId } });
    await t.prisma.round.deleteMany({ where: { id: roundId } });
    await t.prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }, 120_000);

  interface Snapshot {
    number: number;
    roundId: string;
    crowd: { id: string; handle: string }[];
    handles: string[];
    amounts: string[];
    entries: number;
    participants: number;
    pool: string;
  }

  /**
   * A settled DEMO history snapshot exactly like the seed's: round counters, ranked winner rows with a handle snapshot and
   * an amount, NO entries and NO randomness — plus the DEMO crowd (the 13 named winners and the other players).
   * The round number is the first free one whose purchase layout can hold the winners (the plan is pure and deterministic).
   */
  async function createSnapshot(spec: {
    entries: number;
    participants: number;
    pool: string;
    handles: string[];
    amounts: string[];
    tamperRank2?: boolean;
  }): Promise<Snapshot> {
    const sfx = uid();
    const winners = spec.handles.map((h, i) => ({
      id: randomUUID(),
      handle: `${h}_${sfx}`,
      publicId: `GP-DT${sfx}W${i}`,
    }));
    const others = Array.from({ length: spec.participants - winners.length }, (_, i) => ({
      id: randomUUID(),
      handle: `pl_${sfx}_${i}`,
      publicId: `GP-DT${sfx}P${i}`,
    }));
    let number = 7_000_000 + Math.floor(Math.random() * 1_000_000);
    for (; ; number++) {
      if (await t.prisma.round.findUnique({ where: { number }, select: { id: true } })) continue;
      try {
        planSnapshotDraw({
          roundNumber: number,
          onchainRoundId: BigInt(number),
          entriesCount: spec.entries,
          participantsCount: spec.participants,
          winnerUserIds: winners.map((w) => w.id),
          otherUserIds: others.map((o) => o.id),
        });
        break;
      } catch (err) {
        if (!(err instanceof SelectionError)) throw err;
      }
    }
    const crowd = [...winners, ...others];
    created.userIds.push(...crowd.map((u) => u.id));
    await t.prisma.user.createMany({
      data: crowd.map((u) => ({
        id: u.id,
        publicId: u.publicId,
        handle: u.handle,
        onboardedAt: new Date(),
        isDemo: true,
      })),
    });
    const close = new Date(Date.now() - 2 * 86_400_000);
    const open = new Date(close.getTime() - 12 * 3_600_000);
    const round = await t.prisma.round.create({
      data: {
        number,
        status: 'settled',
        opensAt: open,
        openedAt: open,
        closesAt: close,
        closedAt: close,
        entryPrice: '10.00',
        platformFeePerEntry: '0.05',
        minParticipants: 500,
        minPool: '5000.00',
        prizeSplitBps: [...DEFAULT_PRIZE_SPLIT_BPS],
        entriesCount: spec.entries,
        participantsCount: spec.participants,
        poolAmount: spec.pool,
        platformFees: '0.00',
        thresholdsMet: true,
        settledAt: new Date(close.getTime() + 130_000),
        onchainRoundId: BigInt(number),
        isDemo: true,
      },
    });
    created.roundIds.push(round.id);
    await t.prisma.winner.createMany({
      data: winners.map((w, i) => ({
        roundId: round.id,
        rank: i + 1,
        tier: tierOf(i + 1),
        userId: null,
        handleSnapshot: w.handle,
        amount: spec.tamperRank2 && i === 1 ? '0.01' : spec.amounts[i]!,
        isDemo: true,
      })),
    });
    return {
      number,
      roundId: round.id,
      crowd,
      handles: winners.map((w) => w.handle),
      amounts: spec.amounts,
      entries: spec.entries,
      participants: spec.participants,
      pool: spec.pool,
    };
  }

  /** Everything the seed must NOT touch: ledger / sub-ledger / transaction / claim rows tied to the round or its players. */
  async function footprint(s: Snapshot) {
    const userIds = s.crowd.map((c) => c.id);
    const [postings, transactions, poolLedger, feeLedger, accounts, claims, winners, round] =
      await Promise.all([
        t.prisma.ledgerPosting.count({ where: { roundId: s.roundId } }),
        t.prisma.transaction.count({
          where: { OR: [{ roundId: s.roundId }, { userId: { in: userIds } }] },
        }),
        t.prisma.poolLedger.count({ where: { roundId: s.roundId } }),
        t.prisma.feeLedger.count({ where: { roundId: s.roundId } }),
        t.prisma.ledgerAccount.count({ where: { userId: { in: userIds } } }),
        t.prisma.prizeClaim.count({ where: { winner: { roundId: s.roundId } } }),
        t.prisma.winner.findMany({
          where: { roundId: s.roundId },
          orderBy: { rank: 'asc' },
          select: { rank: true, amount: true, handleSnapshot: true, userId: true },
        }),
        t.prisma.round.findUniqueOrThrow({ where: { id: s.roundId } }),
      ]);
    return {
      postings,
      transactions,
      poolLedger,
      feeLedger,
      accounts,
      claims,
      winners: winners.map((w) => ({ ...w, amount: w.amount.toFixed(2) })),
      round: {
        entriesCount: round.entriesCount,
        participantsCount: round.participantsCount,
        poolAmount: round.poolAmount.toFixed(2),
        status: round.status,
        settledAt: round.settledAt?.toISOString(),
      },
    };
  }

  const verify = async (n: number) =>
    (await t.http().get(`/pool/rounds/${n}/verify`).expect(200)).body;

  // The seed's real shape: round #1,247 of the DEMO data (17,295 entries, 3,166 participants, 13 published prizes).
  const REAL = DEMO.previousRounds.find((r) => r.status === 'settled')!;

  it('the seed shape (#1,247: 17,295 entries / 3,166 players): /verify recomputes the stored winners, nothing else moves', async () => {
    const snap = await createSnapshot({
      entries: REAL.entries!,
      participants: REAL.participants!,
      pool: REAL.poolBalance!,
      handles: REAL.winners.map((w) => w.handle),
      amounts: REAL.winners.map((w) => w.amount),
    });
    const before = await footprint(snap);
    const bundleBefore = await verify(snap.number);
    expect(bundleBefore.randomness).toBeNull(); // the known seed gap this item closes
    expect(bundleBefore.recomputed).toBeNull();

    const res = await t.prisma.$transaction(
      (tx) =>
        materialiseSnapshotDraw(tx, {
          roundNumber: snap.number,
          crowd: snap.crowd,
          audit: t.app.get(AuditService),
        }),
      { timeout: 120_000, maxWait: 30_000 },
    );
    expect(res).toEqual({
      status: 'materialised',
      roundNumber: snap.number,
      entries: REAL.entries,
      participants: REAL.participants,
    });

    // /verify: a fulfilled, clearly labelled DEV-mock randomness record and a draw that matches the stored winners.
    const bundle = await verify(snap.number);
    const requestId = `mock-demo-snapshot-${snap.number}`;
    expect(bundle.randomness).toMatchObject({
      provider: 'mock',
      requestId,
      randomWord: MockVrfProvider.wordFor(requestId),
      fulfillTxHash: null,
    });
    expect(bundle.randomness.fulfilledAt).not.toBeNull();
    expect(bundle.recomputed).toEqual({ matchesStoredWinners: true });
    expect(bundle.round).toMatchObject({ totalEntries: REAL.entries, pool: REAL.poolBalance });

    // The winners are the published ones — same ranks, same amounts — now with their winning entry. The page names a
    // winner only when that player opted in to the public boards (verify2 privacy#0): nobody here did, so nobody is named
    // and the proof (entry codes, sequence numbers, amounts) is unaffected.
    expect(bundle.winners).toHaveLength(13);
    bundle.winners.forEach(
      (
        w: {
          place: number;
          handle: string | null;
          hidden: boolean;
          amount: string;
          entryId: string;
          entrySeq: number;
        },
        i: number,
      ) => {
        expect(w).toMatchObject({
          place: i + 1,
          handle: null,
          hidden: true,
          amount: REAL.winners[i]!.amount,
        });
        expect(w.entryId).toBe(`E-${snap.number}-${String(w.entrySeq).padStart(5, '0')}`);
      },
    );
    for (const h of snap.handles) expect(JSON.stringify(bundle)).not.toContain(h);
    // …and a DEMO persona who opted in is named on the same page (their chosen style), the others stay hidden
    const persona = snap.crowd.find((u) => u.handle === snap.handles[0])!;
    await t.prisma.communityPreference.create({
      data: { userId: persona.id, showOnPublicBoards: true, nameStyle: 'handle' },
    });
    const named = await verify(snap.number);
    expect(
      named.winners.map((w: { handle: string | null; hidden: boolean }) => [w.handle, w.hidden]),
    ).toEqual([[snap.handles[0], false], ...Array.from({ length: 12 }, () => [null, true])]);

    // Independent recomputation with the contract-mirroring verifier (the code the browser uses), not the API's own.
    const indices = deriveWinners(
      BigInt(snap.number),
      BigInt(bundle.randomness.randomWord),
      BigInt(REAL.entries!),
      13n,
    );
    expect(bundle.winners.map((w: { entrySeq: number }) => w.entrySeq)).toEqual(
      indices.map((i) => Number(i) + 1),
    );
    const prizes = splitPool(toBaseUnits(REAL.poolBalance!), DEFAULT_PRIZE_SPLIT_BPS).map((a) =>
      toUSDTString(fromBaseUnits(a)),
    );
    expect(bundle.winners.map((w: { amount: string }) => w.amount)).toEqual(prizes);

    // The entry list: N entries, exactly P holders, each winning entry owned by the player the snapshot names.
    expect(await t.prisma.entry.count({ where: { roundId: snap.roundId } })).toBe(REAL.entries);
    expect(
      (await t.prisma.entry.groupBy({ by: ['userId'], where: { roundId: snap.roundId } })).length,
    ).toBe(REAL.participants);
    expect(await t.prisma.entry.count({ where: { roundId: snap.roundId, status: 'won' } })).toBe(
      13,
    );
    const won = await t.prisma.entry.findMany({
      where: { roundId: snap.roundId, status: 'won' },
      include: { user: { select: { handle: true } }, winner: { select: { rank: true } } },
    });
    for (const e of won) expect(e.user.handle).toBe(snap.handles[e.winner!.rank - 1]);

    // Public view of the round: counters unchanged, the draw is labelled mock.
    const view = (await t.http().get(`/pool/rounds/${snap.number}`).expect(200)).body;
    expect(view).toMatchObject({
      status: 'settled',
      entries: REAL.entries,
      participants: REAL.participants,
      poolBalance: REAL.poolBalance,
      draw: { provider: 'mock', requestId },
    });

    // Nothing money-shaped moved: no posting, transaction, sub-ledger row, account, claim, amount or counter.
    expect(await footprint(snap)).toEqual(before);

    // Audited, and idempotent (a round that already has a draw record is left alone).
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'system.demo_snapshot_draw.loaded', targetId: snap.roundId },
      }),
    ).toBe(1);
    const again = await t.prisma.$transaction((tx) =>
      materialiseSnapshotDraw(tx, { roundNumber: snap.number, crowd: snap.crowd }),
    );
    expect(again.status).toBe('skipped');
    expect(await t.prisma.entry.count({ where: { roundId: snap.roundId } })).toBe(REAL.entries);
    expect(await t.prisma.randomnessRequest.count({ where: { roundId: snap.roundId } })).toBe(1);
  }, 120_000);

  it('refuses to change a seeded prize: when the draw function disagrees with a stored amount, nothing is written', async () => {
    const entries = 400;
    const participants = 80;
    const pool = '4000.00';
    const amounts = splitPool(toBaseUnits(pool), DEFAULT_PRIZE_SPLIT_BPS).map((a) =>
      toUSDTString(fromBaseUnits(a)),
    );
    const snap = await createSnapshot({
      entries,
      participants,
      pool,
      handles: Array.from({ length: 13 }, (_, i) => `w${i + 1}`),
      amounts,
      tamperRank2: true,
    });
    const before = await footprint(snap);
    const failure = await t.prisma
      .$transaction((tx) =>
        materialiseSnapshotDraw(tx, { roundNumber: snap.number, crowd: snap.crowd }),
      )
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).code).toBe('CONFLICT');
    expect(JSON.stringify((failure as AppError).getResponse())).toContain(
      'refusing to change a seeded prize',
    );
    // The whole transaction rolled back: no entries, no randomness record, the snapshot is exactly as before.
    expect(await t.prisma.entry.count({ where: { roundId: snap.roundId } })).toBe(0);
    expect(await t.prisma.randomnessRequest.count({ where: { roundId: snap.roundId } })).toBe(0);
    expect(await footprint(snap)).toEqual(before);
    const bundle = await verify(snap.number);
    expect(bundle.randomness).toBeNull();
    expect(bundle.recomputed).toBeNull();
  });

  it('only a settled DEMO snapshot is materialised: an open round, a missing round and a mirrored round are left alone', async () => {
    const open = await t.prisma.round.create({
      data: {
        number: 7_900_000 + Math.floor(Math.random() * 90_000),
        status: 'open',
        opensAt: new Date(Date.now() - 60_000),
        closesAt: new Date(Date.now() + 3_600_000),
        entryPrice: '10.00',
        platformFeePerEntry: '0.05',
        minParticipants: 500,
        minPool: '5000.00',
        prizeSplitBps: [...DEFAULT_PRIZE_SPLIT_BPS],
        entriesCount: 10,
        participantsCount: 2,
        isDemo: true,
      },
    });
    created.roundIds.push(open.id);
    const run = (roundNumber: number) =>
      t.prisma.$transaction((tx) => materialiseSnapshotDraw(tx, { roundNumber, crowd: [] }));
    expect((await run(open.number)).status).toBe('skipped');
    expect((await run(1_999_999_999)).status).toBe('skipped');
    expect(await t.prisma.entry.count({ where: { roundId: open.id } })).toBe(0);
    expect(await t.prisma.randomnessRequest.count({ where: { roundId: open.id } })).toBe(0);
  });
});
