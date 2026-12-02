/**
 * A spec that changes a game's maximum bet puts it BACK (fx22, verify5 runner#2). The approved change is a new, permanent
 * configuration version: `admin-games.spec` used to leave Pool Dice at 500.00 (the seeded default is higher), so every later spec that
 * staked more than that — vip.spec (600.00), games-pass4 "Max stake" — answered 400 BET_ABOVE_MAX on the same database. Nothing is
 * edited in the database: the restore is a NEW version through the audited API, a change request proposed by one admin and approved by a
 * DIFFERENT admin with their own reason and fresh code — the same four-eyes flow the console uses (an admin cannot choose a limit alone).
 *
 * `rememberMaxBet(slug)` before the spec changes anything; `restoreMaxBets(...)` in `afterAll` / `finally`. It does nothing — and spends
 * no TOTP step — when the title is already at the remembered limit, and it never throws away a failure of the spec itself.
 */
import { expect, type APIRequestContext } from '@playwright/test';

import { API, adminCode, adminToken, psqlWrite, type DemoAdmin } from '../integration/_journey';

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

/** The limits a spec started from: `{ slug: maxBet }`, read from the public game endpoint. */
export async function rememberMaxBets(request: APIRequestContext, slugs: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const slug of slugs) out[slug] = await publicMaxBet(request, slug);
  return out;
}

/**
 * Puts every title in `originals` back at its remembered maximum bet. Returns what it did per title. A request left pending by the
 * spec is cancelled first (it would hold the title's single open slot).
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
  psqlWrite(`update admin_approvals set status = 'cancelled' where target_type = 'game_config' and status = 'pending' and target_id in (${todo.map(([s]) => `'${s.replace(/[^a-z0-9-]/g, '')}'`).join(',')})`);
  const ta = await adminToken(request, proposer);
  const tb = await adminToken(request, approver);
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
