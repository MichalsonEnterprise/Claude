/**
 * Leaves no game paused behind (verify3 runner#3). A spec that pauses a title must put it back even when it fails half-way:
 * a paused Pool Dice made every later spec that bets on it fail ("games-kit failed in the same run"). The restore goes through
 * the same audited API as the console — a resume proposed by one admin and approved by a DIFFERENT admin with their own reason
 * and fresh code — never through the database.
 */
import { expect, type APIRequestContext } from '@playwright/test';

import { API, adminCode, adminToken, psqlWrite, type DemoAdmin } from '../integration/_journey';

async function call(
  request: APIRequestContext,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  data?: unknown,
) {
  const res = await request.fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { data }),
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

/** The availability the public game page reports ("live" | "paused" | "maintenance" …). */
export async function gameState(request: APIRequestContext, slug: string): Promise<string> {
  const res = await request.get(`${API}/games/${slug}`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { play: { availability: { state: string } } }).play.availability.state;
}

/** A status request proposed by `a` and decided (approved) by `b` — two different admins, both with `games.configure`. */
export async function decideGameStatus(
  request: APIRequestContext,
  a: DemoAdmin,
  b: DemoAdmin,
  slug: string,
  action: 'pause' | 'resume',
  tag: string,
): Promise<void> {
  const ta = await adminToken(request, a);
  const proposed = await call(request, ta, 'POST', `/admin/games/status/${slug}/requests`, {
    action,
    reason: `E2E ${tag}: ${action} ${slug}`,
    mfaCode: await adminCode(a),
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const tb = await adminToken(request, b);
  const decided = await call(
    request,
    tb,
    'POST',
    `/admin/games/requests/${String(proposed.body.approvalId)}/decision`,
    { decision: 'approve', reason: `E2E ${tag}: second approver`, mfaCode: await adminCode(b) },
  );
  expect(decided.status, JSON.stringify(decided.body)).toBe(200);
}

/**
 * Makes sure `slug` accepts new bets again: a request left pending by the failed run is cancelled (it would block the next
 * proposal for the same title), then — only when the title is not live — a resume is proposed and approved through the API.
 * Returns what it had to do. Never throws away a failure of the spec itself: call it from `finally` / `afterAll`.
 */
export async function ensureGameLive(
  request: APIRequestContext,
  slug: string,
  proposer: DemoAdmin,
  approver: DemoAdmin,
  tag: string,
): Promise<'already-live' | 'resumed'> {
  // scratch / dev database only (the specs already do the same in their beforeAll): free the title of a half-finished request
  psqlWrite(
    `update admin_approvals set status = 'cancelled' where target_type = 'game_status' and target_id = '${slug}' and status = 'pending'`,
  );
  if ((await gameState(request, slug)) === 'live') return 'already-live';
  await decideGameStatus(request, proposer, approver, slug, 'resume', `${tag} (restore)`);
  return 'resumed';
}
