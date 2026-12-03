/**
 * A spec that changes a game's maximum bet puts it BACK (fx22, verify5 runner#2). The approved change is a new, permanent
 * configuration version: `admin-games.spec` used to leave Pool Dice at 500.00 (the seeded default is higher), so every later spec that
 * staked more than that — vip.spec (600.00), games-pass4 "Max stake" — answered 400 BET_ABOVE_MAX on the same database. Nothing is
 * edited in the database: the restore is a NEW version through the audited API, a change request proposed by one admin and approved by a
 * DIFFERENT admin with their own reason and fresh code — the same four-eyes flow the console uses (an admin cannot choose a limit alone).
 * Nothing here runs SQL (fx26, re-verify webSkeptic#14: a pending request used to be cancelled with an UPDATE of `admin_approvals`, which
 * skipped the audit row and the rule that only the requester may withdraw). A pending request of the proposer or the approver is
 * WITHDRAWN through `POST /admin/games/requests/:id/withdraw` (their own reason, audited); one proposed by anybody else cannot be
 * withdrawn by these two admins, so the restore stops with a message that names it instead of reaching around the rule.
 *
 * `rememberMaxBet(slug)` before the spec changes anything; `restoreMaxBets(...)` in `afterAll` / `finally`. It does nothing — and spends
 * no TOTP step — when the title is already at the remembered limit, and it never throws away a failure of the spec itself.
 */
import { expect, type APIRequestContext } from '@playwright/test';

import { API, adminCode, adminToken, type DemoAdmin } from '../integration/_journey';

/** The public maximum bet of a title right now (what a player is held to). */
export async function publicMaxBet(request: APIRequestContext, slug: string): Promise<string> {
  const res = await request.get(`${API}/games/${slug}`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { play: { maxBet: string } }).play.maxBet;
}

async function call(request: APIRequestContext, token: string, method: 'GET' | 'POST', path: string, data?: unknown) {
  const res = await request.fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { data }),
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

interface PendingRequest {
  approvalId: string;
  approvalRef: string;
  kind: 'config' | 'status';
  status: string;
  game: { slug: string };
  requestedBy: { name: string };
  /** requester | can_decide | not_eligible | decided — as the admin whose token asked sees it */
  yourRole: string;
}

/** Pending configuration requests on the given titles, among the 50 newest requests the Games console lists (`GET /admin/games/requests`). */
async function pendingConfigRequests(request: APIRequestContext, token: string, slugs: string[]): Promise<PendingRequest[]> {
  const listed = await call(request, token, 'GET', '/admin/games/requests');
  expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  return (listed.body as unknown as PendingRequest[]).filter((r) => r.kind === 'config' && r.status === 'pending' && slugs.includes(r.game.slug));
}

/** The limits a spec started from: `{ slug: maxBet }`, read from the public game endpoint. */
export async function rememberMaxBets(request: APIRequestContext, slugs: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const slug of slugs) out[slug] = await publicMaxBet(request, slug);
  return out;
}

/**
 * Puts every title in `originals` back at its remembered maximum bet. Returns what it did per title. A request left pending by the
 * spec is withdrawn first, through the API by its requester (it would hold the title's single open slot); it throws, naming the
 * request, when the pending one belongs to some other admin.
 */
export async function restoreMaxBets(
  request: APIRequestContext,
  originals: Record<string, string>,
  proposer: DemoAdmin,
  approver: DemoAdmin,
  tag: string,
): Promise<Record<string, 'unchanged' | 'restored'>> {
  const done: Record<string, 'unchanged' | 'restored'> = {};
  const pending = Object.entries(originals).filter(([slug]) => slug);
  const current: Record<string, string> = {};
  for (const [slug] of pending) current[slug] = await publicMaxBet(request, slug);
  const todo = pending.filter(([slug, max]) => current[slug] !== max);
  for (const [slug] of pending) if (!todo.some(([s]) => s === slug)) done[slug] = 'unchanged';
  if (todo.length === 0) return done;
  const ta = await adminToken(request, proposer);
  const tb = await adminToken(request, approver);
  const slugs = todo.map(([slug]) => slug);
  for (const token of [ta, tb]) {
    for (const r of await pendingConfigRequests(request, token, slugs)) {
      if (r.yourRole !== 'requester') continue; // somebody else's: it is reported below, never touched
      const withdrawn = await call(request, token, 'POST', `/admin/games/requests/${r.approvalId}/withdraw`, {
        reason: `E2E ${tag}: withdrawn so the maximum bet of ${r.game.slug} can be put back`,
      });
      expect(withdrawn.status, `withdraw of ${r.approvalRef}: ${JSON.stringify(withdrawn.body)}`).toBe(200);
    }
  }
  const stuck = await pendingConfigRequests(request, ta, slugs);
  if (stuck.length > 0) {
    throw new Error(
      `restoreMaxBets: ${stuck.map((r) => `${r.approvalRef} on ${r.game.slug} (proposed by ${r.requestedBy.name})`).join(', ')} is still pending and was ` +
        `proposed by an admin other than the two this spec uses. Only its requester can withdraw it (and this helper never edits the database): ` +
        `withdraw or decide it in the admin console (Games > requests), then run the spec again.`,
    );
  }
  for (const [slug, max] of todo) {
    const cfg = await call(request, ta, 'GET', `/admin/games/config/${slug}`);
    expect(cfg.status, JSON.stringify(cfg.body)).toBe(200);
    const inForce = cfg.body.inForce as { settings: Record<string, unknown>; version: number };
    const proposed = await call(request, ta, 'POST', `/admin/games/config/${slug}/changes`, {
      settings: { ...inForce.settings, maxBet: max },
      baseVersion: inForce.version,
      reason: `E2E ${tag}: put the maximum bet of ${slug} back to ${max}`,
      mfaCode: await adminCode(proposer),
    });
    expect(proposed.status, `restore proposal for ${slug}: ${JSON.stringify(proposed.body)}`).toBe(201);
    const decided = await call(request, tb, 'POST', `/admin/games/requests/${String(proposed.body.approvalId)}/decision`, {
      decision: 'approve',
      reason: `E2E ${tag}: second approver of the restore`,
      mfaCode: await adminCode(approver),
    });
    expect(decided.status, `restore decision for ${slug}: ${JSON.stringify(decided.body)}`).toBe(200);
    expect(await publicMaxBet(request, slug), `${slug} is back at its limit`).toBe(max);
    done[slug] = 'restored';
  }
  return done;
}
