/**
 * The S6 global games switch (`games.simulation.enabled`) through the audited API, as the console does it: a four-eyes request
 * from one admin and an approval by a DIFFERENT admin with their own reason and a fresh code — never through the database.
 * `ensureGamesOn` is for `finally` / `afterAll`: a spec that switches games off must put them back even when it fails.
 */
import { expect, type APIRequestContext } from '@playwright/test';

import { API, adminCode, adminToken, psqlWrite, type DemoAdmin } from '../integration/_journey';

async function call(request: APIRequestContext, token: string, path: string, data: unknown) {
  const res = await request.post(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    data,
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

/** "operational" while games accept stakes, "paused" while the global switch refuses them (the public status page). */
export async function gamesComponentStatus(request: APIRequestContext): Promise<string> {
  const res = await request.get(`${API}/public/status`);
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as { components: { key: string; status: string }[] };
  return body.components.find((c) => c.key === 'games')?.status ?? 'unknown';
}

export async function setGamesSwitch(
  request: APIRequestContext,
  proposer: DemoAdmin,
  approver: DemoAdmin,
  enabled: boolean,
  tag: string,
): Promise<void> {
  const ta = await adminToken(request, proposer);
  const proposed = await call(request, ta, '/admin/system/config/flag-requests', {
    key: 'games.simulation.enabled',
    enabled,
    reason: `E2E ${tag}: switch games ${enabled ? 'on' : 'off'}`,
    mfaCode: await adminCode(proposer),
    idempotencyKey: `fx15-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBeLessThan(300);
  const id = String((proposed.body.request as { id: string }).id);
  const tb = await adminToken(request, approver);
  const decided = await call(request, tb, `/admin/system/requests/${id}/decision`, {
    decision: 'approve',
    reason: `E2E ${tag}: second approver`,
    mfaCode: await adminCode(approver),
  });
  expect(decided.status, JSON.stringify(decided.body)).toBeLessThan(300);
}

/** Puts the global switch back ON when a failed run left it off (a request left pending by the run is cancelled first). */
export async function ensureGamesOn(
  request: APIRequestContext,
  proposer: DemoAdmin,
  approver: DemoAdmin,
  tag: string,
): Promise<'already-on' | 'switched-on'> {
  psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and action like 'system.%'`);
  if ((await gamesComponentStatus(request)) !== 'paused') return 'already-on';
  await setGamesSwitch(request, proposer, approver, true, `${tag} (restore)`);
  return 'switched-on';
}
