/**
 * Fixtures that only a SCRATCH database may hold, and that remove themselves again (fx22, runner#2).
 *
 * `community.spec.ts` needs one huge settled DEMO win so the privacy tests can find "their" row at the top of "games, highest win
 * first". Wins cannot be forced by playing, so the row is written the way the engine writes it, for a FRESH player — and it used to
 * stay forever: the append-only guard on `game_results` refuses a DELETE, so the 6,796,215,088.00 payout of one run sat in the
 * database and turned the admin statistics page into "GGR -6,796,228,247.40" for every spec that ran after it.
 *
 * Removing it goes through ONE transaction that switches the guard off, deletes exactly the rows this fixture wrote (they are
 * recognisable by the session's client seed) and switches the guard on again before the commit — the shape of the `tamper*`
 * helpers of the API tests (apps/api/test/helpers.ts). A failure rolls the DDL back with everything else: the guard stays on.
 * Production code never does this, and a database that is not the caller's own scratch copy refuses it
 * (`requireScratchDatabase`: explicit E2E_DATABASE_URL, `globalpool_<key>`, never the shared databases).
 */
import { execFileSync } from 'node:child_process';

import { requireScratchDatabase } from './db-guard';

/** The client seed of every game session this fixture writes: how its rows are found again. */
export const COMMUNITY_FIXTURE_CLIENT_SEED = 'community-e2e';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT = /^\d{1,15}(?:\.\d{1,2})?$/;

function run(sql: string): string {
  const url = process.env.E2E_DATABASE_URL;
  requireScratchDatabase(url);
  return execFileSync('psql', [url!, '-At', '-X', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    encoding: 'utf8',
    input: sql,
  }).trim();
}

/** A settled DEMO-credit Pool Dice win for `userId`, in the shape the engine writes it (timestamps are UTC `timestamp(3)`). */
export function seedSettledDemoWin(userId: string, stake: string, payout: string): void {
  if (!UUID.test(userId)) throw new Error('seedSettledDemoWin: userId is not a uuid');
  if (!AMOUNT.test(stake) || !AMOUNT.test(payout)) throw new Error('seedSettledDemoWin: stake / payout are not plain decimals');
  run(`
    WITH g AS (SELECT id FROM games WHERE slug = 'pool-dice'),
    s AS (
      INSERT INTO game_sessions (id, user_id, game_id, status, server_seed_hash, client_seed, nonce, is_simulation, started_at, created_at, updated_at)
      SELECT gen_random_uuid(), '${userId}', g.id, 'finished', repeat('b', 64), '${COMMUNITY_FIXTURE_CLIENT_SEED}', 0, true,
             (now() at time zone 'utc'), (now() at time zone 'utc'), (now() at time zone 'utc') FROM g RETURNING id)
    INSERT INTO game_results (id, session_id, nonce, outcome, stake, payout, user_id, game_id, status, currency, settled_at, created_at, updated_at)
    SELECT gen_random_uuid(), s.id, 0, '{}'::jsonb, ${stake}, ${payout}, '${userId}', g.id, 'settled', 'DEMO',
           (now() at time zone 'utc'), (now() at time zone 'utc'), (now() at time zone 'utc') FROM s, g;`);
}

/**
 * Deletes every result and session this fixture wrote, in this run or an earlier one that crashed before its cleanup. Returns the
 * number of results removed. Safe to call when there is nothing to remove.
 */
export function removeSeededDemoWins(): number {
  const out = run(`
    begin;
    alter table game_results disable trigger game_results_guard;
    with gone as (
      delete from game_results
       where session_id in (select id from game_sessions where client_seed = '${COMMUNITY_FIXTURE_CLIENT_SEED}')
      returning 1)
    select 'REMOVED|' || count(*) from gone;
    alter table game_results enable trigger game_results_guard;
    delete from game_sessions where client_seed = '${COMMUNITY_FIXTURE_CLIENT_SEED}';
    commit;`);
  const line = out.split('\n').find((l) => l.startsWith('REMOVED|'));
  return line ? Number(line.split('|')[1]) : 0;
}

/** True while the guard on `game_results` is switched ON (a fixture must never leave it off). */
export function gameResultsGuardEnabled(): boolean {
  return run(`select tgenabled <> 'D' from pg_trigger where tgrelid = 'game_results'::regclass and tgname = 'game_results_guard'`) === 't';
}

// ── what the admin-role specs need about ONE fresh player (fx22, verify5 security#0 / #5) ──────────────────────────────────────

/** Marks every row this fixture writes, so a crashed run's leftovers are found (and removed) by the next one. */
export const ROLE_FIXTURE_TAG = 'fx22-role-fixture';

const slug = (s: string) => {
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(s)) throw new Error('fixture value is not a plain token');
  return s;
};
const adminEmail = (s: string) => {
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(s)) throw new Error('fixture admin e-mail is not plain');
  return s;
};

/**
 * One ACTIVE and one LIFTED restriction (with free-text reasons that a role without `users.restrict` / `aml.read` / `rg.read` must never
 * see) and one OPEN AML alert for a fresh DEMO player, written straight into the scratch database: the restrict flow itself needs a second
 * admin and two codes per row, and this fixture is about what a reader may SEE, not about how a restriction is made. No ledger row, no
 * balance, no outcome is touched. `user_restrictions` and `aml_alerts` carry no append-only guard.
 */
export function insertRoleFixtures(opts: { userId: string; appliedByEmail: string; secretTag: string; amlRule: string }): void {
  if (!UUID.test(opts.userId)) throw new Error('insertRoleFixtures: userId is not a uuid');
  const tag = slug(opts.secretTag);
  const rule = slug(opts.amlRule);
  run(`
    insert into user_restrictions (id, user_id, type, reason, applied_by_admin_id, applied_at, created_at, updated_at)
    select gen_random_uuid(), '${opts.userId}', 'gaming_blocked', 'SECRETREASON-${tag} player lost chasing losses, family contact', a.id, now() - interval '2 days', now(), now()
      from admin_users a where a.email = '${adminEmail(opts.appliedByEmail)}';
    insert into user_restrictions (id, user_id, type, reason, applied_by_admin_id, applied_at, lifted_at, lifted_by_admin_id, lift_reason, created_at, updated_at)
    select gen_random_uuid(), '${opts.userId}', 'withdrawals_frozen', 'SECRETOLD-${tag} earlier review note', a.id, now() - interval '9 days', now() - interval '8 days', a.id, 'SECRETLIFT-${tag} cleared after review', now(), now()
      from admin_users a where a.email = '${adminEmail(opts.appliedByEmail)}';
    insert into aml_alerts (id, user_id, risk_level, rule, status, details, is_demo, created_at, updated_at)
    values (gen_random_uuid(), '${opts.userId}', 'medium', '${rule}', 'open', '{"fixture":"${ROLE_FIXTURE_TAG}"}'::jsonb, true, now(), now());`);
}

/** Removes what `insertRoleFixtures` wrote for that player (their audit rows and the player stay: both are append-only records). */
export function removeRoleFixtures(userId: string): void {
  if (!UUID.test(userId)) throw new Error('removeRoleFixtures: userId is not a uuid');
  run(`
    delete from user_restrictions where user_id = '${userId}';
    delete from aml_alerts where user_id = '${userId}' and details->>'fixture' = '${ROLE_FIXTURE_TAG}';`);
}

/**
 * Rewrites the public text of ONE pending maintenance request — what a request created before the public-text guard was hardened looks
 * like (it lives 24 h; the guard of the request body ran only when it was created). The four-eyes guard refuses an edit of a stored
 * approval, so the statement runs in a transaction with `session_replication_role = replica` (superuser, scratch database only; the
 * application role never does this).
 */
export function rewritePendingMaintenanceText(approvalId: string, field: 'title' | 'message', text: string): void {
  if (!UUID.test(approvalId)) throw new Error('rewritePendingMaintenanceText: not a uuid');
  if (!/^[\x20-\x7e]{1,200}$/.test(text) || text.includes("'")) throw new Error('rewritePendingMaintenanceText: text must be plain ASCII without quotes');
  const n = run(`
    begin;
    set local session_replication_role = replica;
    with u as (
      update admin_approvals
         set payload = jsonb_set(payload, '{value,${field}}', to_jsonb('${text}'::text))
       where id = '${approvalId}' and status = 'pending' and action like 'system.%'
      returning 1)
    select 'ROWS|' || count(*) from u;
    commit;`);
  if (!/ROWS\|1/.test(n)) throw new Error(`rewritePendingMaintenanceText: ${n || 'no row'} — expected exactly one pending system request`);
}
