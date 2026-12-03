/**
 * DEMO seed helper (P4-J63): make the latest settled DEMO history round VERIFIABLE end to end.
 *
 * The DEMO history rounds #1,244 … #1,247 are seeded as SNAPSHOTS: settled, 13 prizes each, a DEMO participant count —
 * but no entry list and no randomness record, so `GET /pool/rounds/:n/verify` has nothing to recompute. This module
 * materialises the draw of ONE of them (the latest) through the same inputs and the same function the real lifecycle
 * uses:
 *
 *   - a fulfilled `RandomnessRequest` with provider `mock` (the DEV mock VRF, labelled as such everywhere) and a FIXED
 *     request id, so its word = keccak256("GP_MOCK_VRF:" + requestId) is recomputable by anyone (the web verifier does);
 *   - the canonical entry list (`entries`, seq 1 … N, N = the round's recorded `entries_count`, held by exactly the
 *     recorded `participants_count` DEMO players);
 *   - the winner rows' `entry_id` / `entry_seq`, taken from `selectWinners(word, entries)` — the shared draw function
 *     (a bit-for-bit mirror of DrawMath.sol), never typed in.
 *
 * What it deliberately does NOT do: it writes no ledger posting, no pool / fee sub-ledger row, no transaction, no prize
 * claim and no balance change, and it never edits an amount — the seeded prizes already sit in the DEMO players'
 * aggregated opening balances. If the draw function's amount for a rank differs from the stored one it refuses to run.
 *
 * Who owns which entry: which entries win is decided by `selectWinners(word, N)` alone (it depends on the word, the
 * round id and N — never on an entry's owner). The snapshot's published winners (handles, amounts) pre-date this
 * materialisation, so the entry list is laid out the other way round: the purchase block that holds each winning seq
 * belongs to the DEMO player the snapshot already names for that rank, every other block to another DEMO player. This is
 * DEMO fiction labelled `is_demo` and `mock`; no admin path exists (or is added) to choose a winner.
 */
import type { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';

import { AppError } from '../../common/errors';
import type { Tx } from '../../infra/prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import { MockVrfProvider } from '../randomness/mock-vrf.provider';
import { SelectionError, deriveWinnerIndices, selectWinners } from '../randomness/selection';

/** Request id of the seeded DEMO draw. Fixed on purpose: the word is a public function of it (see MockVrfProvider). */
export const snapshotRequestId = (roundNumber: number) => `mock-demo-snapshot-${roundNumber}`;

/** Seconds after the round's close at which the seeded randomness was requested / fulfilled. */
const REQUESTED_AFTER_CLOSE_S = 4;
const FULFILLED_AFTER_REQUEST_S = 37;
const ENTRY_BATCH = 5_000;

export interface SnapshotBlock {
  /** Owner of this purchase block (one purchase = consecutive seqs). */
  userId: string;
  /** 1-based seq of the block's first entry. */
  firstSeq: number;
  entries: number;
}

export interface SnapshotDrawPlan {
  requestId: string;
  randomWord: `0x${string}`;
  /** Purchase blocks in seq order; Σ entries = N, one block per participant. */
  blocks: SnapshotBlock[];
  /** 1-based winning seq by rank (index 0 = 1st prize), from the draw function. */
  winnerSeqs: number[];
}

/** Block sizes spread evenly (e.g. 17,295 entries over 3,166 players → 5 or 6 each, never all the 6s first). */
function blockStart(j: number, entries: number, participants: number): number {
  return Math.floor((j * entries) / participants);
}

/**
 * Pure plan: the word, the purchase blocks and which block each winner owns. Throws when the layout cannot hold the
 * winners (two winning seqs in one block, fewer players than winners) — deterministic for fixed inputs, so the unit
 * test covers the real snapshot numbers.
 */
export function planSnapshotDraw(input: {
  roundNumber: number;
  onchainRoundId: bigint;
  entriesCount: number;
  participantsCount: number;
  /** Players named for ranks 1…k by the snapshot (distinct), k = min(prize count, entries). */
  winnerUserIds: readonly string[];
  /** Other DEMO players, in a stable order; at least participants − k of them. */
  otherUserIds: readonly string[];
}): SnapshotDrawPlan {
  const n = input.entriesCount;
  const p = input.participantsCount;
  const k = input.winnerUserIds.length;
  if (!Number.isInteger(n) || !Number.isInteger(p) || n <= 0 || p <= 0 || p > n)
    throw new SelectionError(`invalid snapshot counts: ${n} entries, ${p} participants`);
  if (k === 0 || k > p || k > n) throw new SelectionError(`invalid winner count ${k}`);
  if (new Set(input.winnerUserIds).size !== k)
    throw new SelectionError('the snapshot names the same player for two ranks');
  if (input.otherUserIds.length < p - k)
    throw new SelectionError(
      `need ${p - k} other DEMO players for ${p} participants, found ${input.otherUserIds.length}`,
    );

  const requestId = snapshotRequestId(input.roundNumber);
  const randomWord = MockVrfProvider.wordFor(requestId);
  const indices = deriveWinnerIndices(
    input.onchainRoundId,
    BigInt(randomWord),
    BigInt(n),
    BigInt(k),
  );
  const winnerSeqs = indices.map((i) => Number(i) + 1);

  const blockOf = (seq: number) => {
    let j = 0;
    while (blockStart(j + 1, n, p) < seq) j++;
    return j;
  };
  const winnerBlocks = new Map<number, string>();
  winnerSeqs.forEach((seq, rank) => {
    const b = blockOf(seq);
    if (winnerBlocks.has(b))
      throw new SelectionError(`two winning entries fall in one purchase block (block ${b})`);
    winnerBlocks.set(b, input.winnerUserIds[rank]!);
  });

  let next = 0;
  const blocks: SnapshotBlock[] = [];
  for (let j = 0; j < p; j++) {
    const start = blockStart(j, n, p);
    blocks.push({
      userId: winnerBlocks.get(j) ?? input.otherUserIds[next++]!,
      firstSeq: start + 1,
      entries: blockStart(j + 1, n, p) - start,
    });
  }
  return { requestId, randomWord, blocks, winnerSeqs };
}

export type SnapshotDrawResult =
  | { status: 'skipped'; reason: string }
  | { status: 'materialised'; roundNumber: number; entries: number; participants: number };

/** The published code of an entry, e.g. E-1247-08123 (same format as the live rounds). */
const entryCode = (roundNumber: number, seq: number) =>
  `E-${roundNumber}-${String(seq).padStart(5, '0')}`;

/**
 * Materialise the draw of the DEMO history snapshot round `roundNumber` inside `db` (idempotent: a round that already
 * has a randomness request or entries is left alone). Runs in the caller's transaction; touches no ledger table.
 */
export async function materialiseSnapshotDraw(
  db: Tx,
  options: {
    roundNumber: number;
    audit?: AuditService;
    /** DEMO players that may hold entries (default: the seeded crowd, publicId GP-D…). */
    crowd?: readonly { id: string; handle: string | null }[];
  },
): Promise<SnapshotDrawResult> {
  const round = await db.round.findUnique({
    where: { number: options.roundNumber },
    include: { winners: { orderBy: { rank: 'asc' } } },
  });
  if (!round) return { status: 'skipped', reason: `round ${options.roundNumber} does not exist` };
  if (round.status !== 'settled' || !round.isDemo || round.chainMirror)
    return { status: 'skipped', reason: `round ${round.number} is not a settled DEMO snapshot` };
  const [requests, entryCount] = await Promise.all([
    db.randomnessRequest.count({ where: { roundId: round.id } }),
    db.entry.count({ where: { roundId: round.id } }),
  ]);
  if (requests > 0 || entryCount > 0)
    return { status: 'skipped', reason: `round ${round.number} already has a draw record` };
  if (round.entriesCount <= 0 || round.participantsCount <= 0 || round.winners.length === 0)
    return {
      status: 'skipped',
      reason: `round ${round.number} has no snapshot data to materialise`,
    };

  const crowd =
    options.crowd ??
    (await db.user.findMany({
      where: { isDemo: true, publicId: { startsWith: 'GP-D' }, handle: { not: null } },
      orderBy: { publicId: 'asc' },
      select: { id: true, handle: true },
    }));
  const byHandle = new Map(crowd.filter((c) => c.handle).map((c) => [c.handle!, c.id]));
  const winnerUserIds = round.winners.map((w) => {
    const id = w.userId ?? (w.handleSnapshot ? byHandle.get(w.handleSnapshot) : undefined);
    if (!id)
      throw new AppError(
        'CONFLICT',
        `Winner #${w.rank} of round ${round.number} (${w.handleSnapshot ?? 'unknown'}) has no DEMO player to own the entry`,
      );
    return id;
  });
  const winnerSet = new Set(winnerUserIds);
  const otherUserIds = crowd.map((c) => c.id).filter((id) => !winnerSet.has(id));

  const plan = planSnapshotDraw({
    roundNumber: round.number,
    onchainRoundId: round.onchainRoundId ?? BigInt(round.number),
    entriesCount: round.entriesCount,
    participantsCount: round.participantsCount,
    winnerUserIds,
    otherUserIds,
  });

  // Purchase times: spread over the round's window, one block per player (never outside [opens, closes)).
  const opens = (round.openedAt ?? round.opensAt).getTime();
  const window = Math.max(1, round.closesAt.getTime() - opens - 1000);
  const winnerSeqSet = new Set(plan.winnerSeqs);
  const rows: Prisma.EntryCreateManyInput[] = [];
  plan.blocks.forEach((b, j) => {
    const at = new Date(opens + Math.floor(((j + 1) * window) / (plan.blocks.length + 1)));
    for (let seq = b.firstSeq; seq < b.firstSeq + b.entries; seq++) {
      rows.push({
        roundId: round.id,
        userId: b.userId,
        seq,
        code: entryCode(round.number, seq),
        status: winnerSeqSet.has(seq) ? 'won' : 'not_won',
        isDemo: true,
        createdAt: at,
      });
    }
  });
  for (let i = 0; i < rows.length; i += ENTRY_BATCH)
    await db.entry.createMany({ data: rows.slice(i, i + ENTRY_BATCH) });

  const requestedAt = new Date(
    (round.closedAt ?? round.closesAt).getTime() + REQUESTED_AFTER_CLOSE_S * 1000,
  );
  await db.randomnessRequest.create({
    data: {
      roundId: round.id,
      provider: 'mock',
      status: 'fulfilled',
      requestId: plan.requestId,
      attempt: 1,
      randomWord: plan.randomWord,
      requestedAt,
      fulfilledAt: new Date(requestedAt.getTime() + FULFILLED_AFTER_REQUEST_S * 1000),
      isDemo: true,
      metadata: {
        note: 'DEMO history snapshot — fixed DEV mock VRF request (word = keccak256("GP_MOCK_VRF:" + requestId)); not verifiable on-chain',
        seeded: true,
      },
    },
  });

  // The winners come from the draw function over the entries AS STORED — the exact inputs /verify recomputes from.
  const stored = await db.entry.findMany({
    where: { roundId: round.id },
    orderBy: { seq: 'asc' },
    select: { id: true, seq: true, userId: true },
  });
  const drawn = selectWinners({
    roundId: round.onchainRoundId ?? BigInt(round.number),
    randomWord: plan.randomWord,
    entries: stored.map((e) => ({ seq: e.seq, entryId: e.id, userId: e.userId })),
    pool: round.poolAmount.toFixed(),
    prizeSplitBps: round.prizeSplitBps,
  });
  if (drawn.length !== round.winners.length)
    throw new AppError(
      'CONFLICT',
      `Round ${round.number}: draw has ${drawn.length} winners, snapshot ${round.winners.length}`,
    );
  for (const [i, w] of drawn.entries()) {
    const row = round.winners[i]!;
    if (row.rank !== w.rank || !money(row.amount.toFixed()).eq(money(w.amount)))
      throw new AppError(
        'CONFLICT',
        `Round ${round.number} rank ${w.rank}: the draw function pays ${w.amount} but the snapshot has ${row.amount.toFixed()} — refusing to change a seeded prize`,
      );
    if (w.userId !== winnerUserIds[i])
      throw new AppError('CONFLICT', `Round ${round.number} rank ${w.rank}: entry owner mismatch`);
    await db.winner.update({
      where: { id: row.id },
      data: { entryId: w.entryId, entrySeq: w.entrySeq },
    });
  }

  await options.audit?.record(
    {
      actorType: 'system',
      actorLabel: 'seed',
      action: 'system.demo_snapshot_draw.loaded',
      targetType: 'round',
      targetId: round.id,
      reason: 'DEMO seed: make the latest settled history round verifiable (no ledger rows)',
      metadata: {
        roundNumber: round.number,
        provider: 'mock',
        requestId: plan.requestId,
        randomWord: plan.randomWord,
        entries: round.entriesCount,
        participants: round.participantsCount,
        winners: drawn.map((w) => ({ rank: w.rank, seq: w.entrySeq, amount: w.amount })),
      },
    },
    db,
  );
  return {
    status: 'materialised',
    roundNumber: round.number,
    entries: rows.length,
    participants: plan.blocks.length,
  };
}
