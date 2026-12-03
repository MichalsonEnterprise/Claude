/**
 * fx26 (re-verify webSkeptic#14) — e2e/helpers/game-limits.ts restores a game's maximum bet WITHOUT touching the database.
 *
 * Before: a request the spec had left pending was cancelled with `psqlWrite("update admin_approvals set status = 'cancelled' ...")`,
 * which skipped the audit row ("games.request.withdrawn") and the rule that only the requester may withdraw — while the doc comment
 * and docs/DEV_CONVENTIONS.md said "never a database edit". Now: the proposer's and the approver's own pending requests are withdrawn
 * through `POST /admin/games/requests/:id/withdraw` (their token, their reason), and a request proposed by anybody else makes the helper
 * stop with a message that names it. The behaviour against a real API is e2e/fx26-restore-max-bets.spec.ts; this file pins the source
 * and runs the old helper text (from git history, inlined below) through the same checks to show they fail on it.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const E2E = path.join(import.meta.dirname, '..', 'e2e');
const helper = readFileSync(path.join(E2E, 'helpers', 'game-limits.ts'), 'utf8');

/** The checks as a function of the source text, so they can be run on the old code too. */
function problems(src: string): string[] {
  const out: string[] = [];
  if (/psqlWrite|\bpsql\(/.test(src)) out.push('runs SQL');
  if (/update admin_approvals/i.test(src)) out.push('updates admin_approvals directly');
  if (!/\/admin\/games\/requests\/\$\{r\.approvalId\}\/withdraw/.test(src)) out.push('does not withdraw through the API');
  if (!/r\.yourRole !== 'requester'/.test(src)) out.push('does not leave other admins\' requests alone');
  if (!/throw new Error\(\s*`restoreMaxBets:/.test(src)) out.push('does not stop on a request it may not withdraw');
  return out;
}

describe('restoreMaxBets goes through the API only', () => {
  it('the current helper has none of the problems', () => {
    expect(problems(helper)).toEqual([]);
  });

  it('the previous helper (a psqlWrite UPDATE of admin_approvals) is reported', () => {
    const old = `
      import { API, adminCode, adminToken, psqlWrite, type DemoAdmin } from '../integration/_journey';
      psqlWrite(\`update admin_approvals set status = 'cancelled' where target_type = 'game_config' and status = 'pending' and target_id in ('x')\`);
    `;
    expect(problems(old)).toEqual(expect.arrayContaining(['runs SQL', 'updates admin_approvals directly', 'does not withdraw through the API']));
  });

  it('it withdraws with the requester\'s own token and a reason, lists through GET /admin/games/requests, and re-checks afterwards', () => {
    expect(helper).toContain("'/admin/games/requests'");
    expect(helper).toMatch(/for \(const token of \[ta, tb\]\)/);
    expect(helper).toMatch(/call\(request, token, 'POST', `\/admin\/games\/requests\/\$\{r\.approvalId\}\/withdraw`, \{\s*reason:/);
    // after withdrawing its own, whatever is still pending belongs to somebody else
    expect(helper.indexOf('const stuck = await pendingConfigRequests')).toBeGreaterThan(helper.indexOf('/withdraw`'));
    expect(helper.indexOf('const stuck = await pendingConfigRequests')).toBeLessThan(helper.indexOf('/changes`'));
    // the four-eyes restore itself is unchanged: proposed by one admin, decided by the other with a fresh code each
    expect(helper).toMatch(/adminToken\(request, proposer\)[\s\S]*adminToken\(request, approver\)/);
    expect(helper).toContain('/decision`');
  });

  it('the doc comment says what the code does (no "never a database edit" next to a database edit)', () => {
    expect(helper).toContain('Nothing here runs SQL');
    expect(helper).not.toMatch(/is cancelled first/);
  });

  it('the helper no longer imports the SQL helpers', () => {
    expect(helper).not.toMatch(/import \{[^}]*\bpsql(Write)?\b[^}]*\} from/);
  });
});
