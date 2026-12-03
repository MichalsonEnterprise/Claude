/**
 * fx26 (re-verify webSkeptic#14) — `restoreMaxBets` (e2e/helpers/game-limits.ts) puts a game's maximum bet back through the audited
 * four-eyes API only: a request the spec left pending is WITHDRAWN by its requester (`POST /admin/games/requests/:id/withdraw`, their
 * own reason, an audit row "games.request.withdrawn"), never cancelled with SQL, and a pending request of ANY OTHER admin stops the
 * restore with a message that names it.
 *
 * Needs the caller's own scratch database (E2E_DATABASE_URL, E2E_ADMINS_FILE of that database): it changes Pool Dice's configuration
 * for good (a new version) and puts it back. DEMO credits only. Every sensitive step takes a fresh TOTP code, so the run waits for
 * the next 30 s step where needed (about four minutes).
 *
 *   E2E_BASE_URL=http://localhost:3426 E2E_API_URL=http://localhost:4426 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_f26 E2E_ADMINS_FILE=/tmp/gp-fx26/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx26-restore-max-bets.spec.ts
 */
import { restoreMaxBets, publicMaxBet, rememberMaxBets } from './helpers/game-limits';
import { API, admin, adminCode, adminToken, ownScratchDatabase } from './integration/_journey';
import { expect, test } from './helpers/test';

const SLUG = 'pool-dice';
const iyer = admin('s.iyer');
const osei = admin('k.osei');

interface Listed {
  approvalId: string;
  approvalRef: string;
  status: string;
  kind: string;
  game: { slug: string };
  decisionReason: string | null;
  yourRole: string;
}

test.describe('restoreMaxBets without SQL', () => {
  test.describe.configure({ timeout: 900_000 });
  test.beforeAll(() => {
    ownScratchDatabase();
  });

  test('a pending request of the proposer is withdrawn through the API (audited); one of another admin stops the restore, naming it', async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const call = async (token: string, method: 'GET' | 'POST', path: string, data?: unknown) => {
      const res = await request.fetch(`${API}${path}`, {
        method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        ...(data === undefined ? {} : { data }),
      });
      const text = await res.text();
      return { status: res.status(), body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
    };
    let restoredOk = false;
    const limits = await rememberMaxBets(request, [SLUG]);
    try {
      const original = limits[SLUG]!;
      const ta = await adminToken(request, iyer);
      const cfg = await call(ta, 'GET', `/admin/games/config/${SLUG}`);
      expect(cfg.status, JSON.stringify(cfg.body)).toBe(200);
      const inForce = cfg.body.inForce as { settings: Record<string, unknown>; version: number };
      const bounds = cfg.body.bounds as { maxBet: { min: string; max: string } };
      const inBounds = (v: string) => Number(v) >= Number(bounds.maxBet.min) && Number(v) <= Number(bounds.maxBet.max);
      const [first, second] = ['500.00', '400.00', '300.00'].filter((v) => v !== original && inBounds(v));
      expect(first && second, `two in-bounds limits different from ${original}`).toBeTruthy();

      // 1. a real, approved change (S. Iyer proposes, K. Osei approves): the title now has a limit that is not the original
      const propose = async (token: string, a: typeof iyer, maxBet: string, base: { settings: Record<string, unknown>; version: number }) =>
        call(token, 'POST', `/admin/games/config/${SLUG}/changes`, {
          settings: { ...base.settings, maxBet },
          baseVersion: base.version,
          reason: `fx26 restore test: maximum bet ${maxBet} (a test change that the restore puts back)`,
          mfaCode: await adminCode(a),
        });
      const p1 = await propose(ta, iyer, first!, inForce);
      expect(p1.status, JSON.stringify(p1.body)).toBe(201);
      const tb = await adminToken(request, osei);
      const d1 = await call(tb, 'POST', `/admin/games/requests/${String(p1.body.approvalId)}/decision`, {
        decision: 'approve',
        reason: 'fx26 restore test: second approver of the test change',
        mfaCode: await adminCode(osei),
      });
      expect(d1.status, JSON.stringify(d1.body)).toBe(200);
      expect(await publicMaxBet(request, SLUG)).toBe(first);

      // 2. S. Iyer leaves another proposal PENDING (what a failed spec would leave behind)
      const cfg2 = await call(ta, 'GET', `/admin/games/config/${SLUG}`);
      const p2 = await propose(ta, iyer, second!, cfg2.body.inForce as { settings: Record<string, unknown>; version: number });
      expect(p2.status, JSON.stringify(p2.body)).toBe(201);
      const pendingId = String(p2.body.approvalId);

      // 3. a restore run by two OTHER admins (K. Osei twice: neither is the requester) must stop and name the request; nothing is touched
      let message = '';
      try {
        await restoreMaxBets(request, limits, osei, osei, 'fx26');
      } catch (e) {
        message = String((e as Error).message);
      }
      expect(message, 'the restore refuses to reach around the requester').toMatch(/restoreMaxBets: .* is still pending and was proposed by an admin other than the two/);
      expect(message).toContain(SLUG);
      expect(message).toContain('S. Iyer');
      expect(message).toMatch(/never edits the database/);
      const stillPending = (await call(tb, 'GET', '/admin/games/requests')).body as unknown as Listed[];
      expect(stillPending.find((r) => r.approvalId === pendingId)?.status, 'the other admin\'s request is untouched').toBe('pending');
      expect(await publicMaxBet(request, SLUG), 'nothing was changed by the refused restore').toBe(first);

      // 4. the restore by the requester and the approver: the pending request is withdrawn through the API, then the original limit is restored
      const done = await restoreMaxBets(request, limits, iyer, osei, 'fx26');
      expect(done).toEqual({ [SLUG]: 'restored' });
      expect(await publicMaxBet(request, SLUG)).toBe(original);
      restoredOk = true;
      const tc = await adminToken(request, iyer);
      const after = (await call(tc, 'GET', '/admin/games/requests')).body as unknown as Listed[];
      const withdrawn = after.find((r) => r.approvalId === pendingId);
      expect(withdrawn?.status).toBe('cancelled');
      expect(withdrawn?.decisionReason ?? '').toContain('withdrawn so the maximum bet of pool-dice can be put back');
      // the withdrawal wrote its audit row (an UPDATE in SQL would not have)
      const detail = await call(tc, 'GET', `/admin/games/requests/${pendingId}`);
      expect(detail.status, JSON.stringify(detail.body)).toBe(200);
      expect(JSON.stringify(detail.body)).toContain('games.request.withdrawn');
    } finally {
      // never leave the title at a test limit: the restore is idempotent ('unchanged' when it is already back)
      if (!restoredOk) await restoreMaxBets(request, limits, iyer, osei, 'fx26-cleanup').catch(() => undefined);
      await request.dispose();
    }
  });
});
