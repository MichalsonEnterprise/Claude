import { DEMO } from '@gp/shared';
import { money } from '@gp/shared/money';
import { describe, expect, it } from 'vitest';

import { MockVrfProvider } from '../randomness/mock-vrf.provider';
import { DEFAULT_PRIZE_SPLIT_BPS, SelectionError, selectWinners } from '../randomness/selection';
import { planSnapshotDraw, snapshotRequestId } from './demo-snapshot-draw';

/** The DEMO history snapshots exactly as the seed loads them (rounds.ts → seedHistoryRounds). */
const SETTLED = DEMO.previousRounds.filter((r) => r.status === 'settled');

function planFor(round: (typeof SETTLED)[number]) {
  const winnerUserIds = round.winners.map((w) => `winner:${w.handle}`);
  const otherUserIds = Array.from({ length: 3411 }, (_, i) => `crowd:${i}`);
  const plan = planSnapshotDraw({
    roundNumber: round.number,
    onchainRoundId: BigInt(round.number),
    entriesCount: round.entries ?? 0,
    participantsCount: round.participants ?? 0,
    winnerUserIds,
    otherUserIds,
  });
  return { plan, winnerUserIds };
}

describe('planSnapshotDraw — the seeded DEMO history snapshots become verifiable (P4-J63)', () => {
  it('covers three settled snapshots with a real draw, including the latest (#1,247)', () => {
    expect(SETTLED.map((r) => r.number)).toEqual([1247, 1246, 1244]);
  });

  for (const round of SETTLED) {
    describe(`round #${round.number}`, () => {
      it('lays out one purchase block per participant that tiles seq 1…N exactly', () => {
        const { plan } = planFor(round);
        expect(plan.blocks).toHaveLength(round.participants!);
        let seq = 1;
        for (const b of plan.blocks) {
          expect(b.firstSeq).toBe(seq);
          expect(b.entries).toBeGreaterThanOrEqual(5);
          expect(b.entries).toBeLessThanOrEqual(6);
          seq += b.entries;
        }
        expect(seq - 1).toBe(round.entries);
        // every participant is a different player
        expect(new Set(plan.blocks.map((b) => b.userId)).size).toBe(plan.blocks.length);
      });

      it('uses the fixed, labelled DEV mock VRF word (recomputable from the request id)', () => {
        const { plan } = planFor(round);
        expect(plan.requestId).toBe(snapshotRequestId(round.number));
        expect(plan.requestId).toMatch(/^mock-demo-snapshot-\d+$/);
        expect(plan.randomWord).toBe(MockVrfProvider.wordFor(plan.requestId));
      });

      it('the draw function — not a typed-in list — yields the snapshot winners, amounts unchanged', () => {
        const { plan, winnerUserIds } = planFor(round);
        const entries = plan.blocks.flatMap((b) =>
          Array.from({ length: b.entries }, (_, i) => ({
            seq: b.firstSeq + i,
            entryId: `e${b.firstSeq + i}`,
            userId: b.userId,
          })),
        );
        const drawn = selectWinners({
          roundId: BigInt(round.number),
          randomWord: plan.randomWord,
          entries,
          pool: round.poolBalance!,
          prizeSplitBps: DEFAULT_PRIZE_SPLIT_BPS,
        });
        expect(drawn.map((w) => w.entrySeq)).toEqual(plan.winnerSeqs);
        expect(drawn).toHaveLength(round.winners.length);
        drawn.forEach((w, i) => {
          const published = round.winners[i]!;
          expect(w.rank).toBe(published.place);
          expect(w.tier).toBe(published.tier);
          // identical prize: not a cent moves
          expect(money(w.amount).eq(money(published.amount))).toBe(true);
          // the published player owns the winning entry
          expect(w.userId).toBe(winnerUserIds[i]);
        });
        // prizes still add up to the pool
        expect(
          drawn.reduce((a, w) => a.plus(money(w.amount)), money(0)).eq(money(round.poolBalance!)),
        ).toBe(true);
      });

      it('is deterministic', () => {
        expect(planFor(round).plan).toEqual(planFor(round).plan);
      });
    });
  }

  it('refuses a layout it cannot honour instead of guessing', () => {
    const base = {
      roundNumber: 1247,
      onchainRoundId: 1247n,
      entriesCount: 100,
      participantsCount: 10,
      winnerUserIds: ['a', 'b'],
      otherUserIds: Array.from({ length: 8 }, (_, i) => `o${i}`),
    };
    expect(() => planSnapshotDraw({ ...base, winnerUserIds: ['a', 'a'] })).toThrow(SelectionError);
    expect(() => planSnapshotDraw({ ...base, otherUserIds: ['o'] })).toThrow(SelectionError);
    expect(() => planSnapshotDraw({ ...base, participantsCount: 0 })).toThrow(SelectionError);
    expect(() => planSnapshotDraw({ ...base, participantsCount: 101 })).toThrow(SelectionError);
  });
});
