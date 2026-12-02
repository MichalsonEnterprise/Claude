/**
 * e2e helper: guarantee that the pool's CURRENT round accepts entries right now (P4-E2E).
 *
 * Proving specs (R38b, Q16, R41, R41b, R42, R42b, Q26, "a new player buys 3 entries") used to self-skip — or fail — when
 * the shared dev database's current round was stale (status `open` past its close time because the API runs with
 * JOBS_ENABLED=false, or no open round at all). A fix guarded only by a skipped test is not guarded.
 *
 * `ensureOpenRound()` makes the round the API serves as `current` (`RoundsService.current()`: the open round that
 * closes first) accept entries (`EntriesService.enter`: status = open AND opensAt ≤ now < closesAt) with at least
 * 20 minutes to spare, using the same `rounds` rows the DEMO lifecycle uses and nothing else:
 *   1. an open round that is stale / about to close / not started → its window is extended (close time = now + 12 h);
 *   2. no open round, a scheduled one → it is opened (what the lifecycle's open step does);
 *   3. neither → a new DEMO round is opened with the rules copied from the latest round (same price, fee, thresholds
 *      and prize split — rules are immutable per round).
 * It never creates results, winners, entries, randomness or ledger rows (the round's POOL ledger account is created
 * lazily by the first purchase, as for every round), and there is NO HTTP endpoint for it.
 *
 * Safety: it writes only through `E2E_DATABASE_URL`, which MUST be set (there is no default for a write, fx22 ds#11), and only
 * after `requireExplicitDatabase()` — a local `globalpool` / `globalpool_test` / `globalpool_<key>` database and
 * REAL_MONEY_ENABLED not "true". Rounds it created are removed again by `releaseEnsuredRounds()` when nobody entered
 * them (call it in `test.afterAll`); the shared seed round is only ever extended, never removed.
 *
 * Usage:
 *   test.beforeAll(async () => { await ensureOpenRound(); });
 *   test.afterAll(() => releaseEnsuredRounds());
 *   // then `currentRound(request)` (integration/_journey) is the round that was made enterable.
 */
import { execFileSync } from 'node:child_process';

import { requireExplicitDatabase } from './db-guard';

/** Same advisory lock RoundsService.open() takes for round numbering. */
const ROUND_LOCK = 7262201;
/** `timestamp(3) without time zone` columns hold UTC. */
const NOW = `(now() at time zone 'utc')`;
const MARGIN = `interval '20 minutes'`;
const WINDOW = `interval '12 hours'`;

/** Round numbers inserted by this process (removed again by releaseEnsuredRounds when nobody entered them). */
const created = new Set<number>();

/** Runs a script through psql on stdin (several statements, one transaction when it says so). */
function run(sql: string): string {
  // a helper that WRITES never falls back to a default database (fx22, verify5 ds#11): E2E_DATABASE_URL names the database of the API
  // under test, and it must be a local DEMO one
  const url = process.env.E2E_DATABASE_URL;
  requireExplicitDatabase(url);
  return execFileSync('psql', [url!, '-At', '-X', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    encoding: 'utf8',
    input: sql,
  }).trim();
}

interface CurrentRow {
  number: number;
  started: boolean;
  roomy: boolean;
}

/** What `GET /pool/rounds/current` serves while an open round exists: the open round that closes first. */
function currentOpen(): CurrentRow | null {
  const out = run(`
    select 'ROW|' || number || '|' || (opens_at <= ${NOW})::text || '|' || (closes_at > ${NOW} + ${MARGIN})::text
    from rounds where status = 'open' order by closes_at asc limit 1;`);
  const line = out.split('\n').find((l) => l.startsWith('ROW|'));
  if (!line) return null;
  const [, number, started, roomy] = line.split('|');
  return { number: Number(number), started: started === 't' || started === 'true', roomy: roomy === 't' || roomy === 'true' };
}

/** Make the earliest-closing open round enterable (extend its window) — or open the next scheduled / a new one. */
function makeEnterable(open: CurrentRow | null): void {
  run(`
    begin;
    select pg_advisory_xact_lock(${ROUND_LOCK});
    ${
      open
        ? `update rounds set
             opens_at = least(opens_at, ${NOW} - interval '1 minute'),
             opened_at = coalesce(opened_at, ${NOW}),
             closes_at = greatest(closes_at, ${NOW} + ${WINDOW}),
             updated_at = ${NOW}
           where number = ${open.number} and status = 'open';`
        : `update rounds set
             status = 'open',
             opens_at = least(opens_at, ${NOW} - interval '1 minute'),
             opened_at = ${NOW},
             closes_at = greatest(closes_at, ${NOW} + ${WINDOW}),
             updated_at = ${NOW}
           where number = (select number from rounds where status = 'scheduled' order by opens_at asc limit 1);
           insert into rounds (id, number, status, opens_at, closes_at, opened_at, entry_price, platform_fee_per_entry,
                               min_participants, min_pool, prize_split_bps, entries_count, participants_count,
                               pool_amount, platform_fees, onchain_round_id, is_demo, created_at, updated_at)
           select gen_random_uuid(), r.number + 1, 'open', ${NOW} - interval '1 minute', ${NOW} + ${WINDOW}, ${NOW},
                  r.entry_price, r.platform_fee_per_entry, r.min_participants, r.min_pool, r.prize_split_bps,
                  0, 0, 0, 0, r.number + 1, true, ${NOW}, ${NOW}
           from rounds r
           where r.number = (select max(number) from rounds)
             and not exists (select 1 from rounds where status in ('open', 'scheduled'));`
    }
    commit;`);
}

/**
 * Guarantees an open, entry-accepting current round (see the file header). Returns the round NUMBER as `roundId`
 * (what `/pool/rounds/:number` takes); the API's own id comes from `currentRound(request)` in `_journey`.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- psql is driven synchronously (like _journey.psql); async by the shared helper contract
export async function ensureOpenRound(): Promise<{ roundId: number }> {
  requireExplicitDatabase(process.env.E2E_DATABASE_URL);
  for (let attempt = 0; attempt < 5; attempt++) {
    const open = currentOpen();
    if (open && open.started && open.roomy) return { roundId: open.number };
    const before = maxRoundNumber();
    makeEnterable(open);
    const after = maxRoundNumber();
    if (after > before) created.add(after);
  }
  const open = currentOpen();
  if (open && open.started && open.roomy) return { roundId: open.number };
  throw new Error(
    'ensureOpenRound: no round could be made enterable — is the database seeded (pnpm --filter @gp/api db:seed)?',
  );
}

function maxRoundNumber(): number {
  const out = run(`select 'MAX|' || coalesce(max(number), 0) from rounds;`);
  return Number(out.split('\n').find((l) => l.startsWith('MAX|'))?.split('|')[1] ?? 0);
}

/**
 * Removes the rounds this process created through `ensureOpenRound()` when nobody entered them (no entries, pool
 * ledger lines, postings or ledger accounts reference them); a round somebody already entered stays (ledger rows are
 * append-only). The shared seed round is never removed. Safe to call repeatedly.
 */
export function releaseEnsuredRounds(): void {
  for (const number of [...created]) {
    run(`
      delete from rounds r where r.number = ${number} and r.entries_count = 0 and r.status = 'open'
        and not exists (select 1 from entries e where e.round_id = r.id)
        and not exists (select 1 from pool_ledger p where p.round_id = r.id)
        and not exists (select 1 from ledger_postings l where l.round_id = r.id)
        and not exists (select 1 from ledger_accounts a where a.round_id = r.id)
        and not exists (select 1 from transactions t where t.round_id = r.id)
        and not exists (select 1 from winners w where w.round_id = r.id)
        and not exists (select 1 from randomness_requests q where q.round_id = r.id);`);
    created.delete(number);
  }
}
