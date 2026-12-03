/**
 * fx26 — two honesty pins on the QA tooling.
 *
 *  runner#11  scripts/qa-crawler.mjs resolves the five dynamic routes it used to list as "unresolved": /games/[slug], /games/[slug]/details,
 *             /legal/[doc], /r/[code], /admin/marketing/items/[id] (ids from the running API / the sources of truth, never typed in).
 *  webSkeptic#18 + runner#10  the fx20 spec no longer SKIPS its device-clock test when the database has no open round: it makes one
 *             enterable (ensureOpenRound) and fails when there is still none.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WEB = path.join(import.meta.dirname, '..');
const crawler = readFileSync(path.join(WEB, 'scripts', 'qa-crawler.mjs'), 'utf8');
const fx20 = readFileSync(path.join(WEB, 'e2e', 'fx20-public-wave4.spec.ts'), 'utf8');

describe('qa-crawler resolves the dynamic routes it could not (runner#11)', () => {
  const instances = crawler.slice(crawler.indexOf('function instancesFor'), crawler.indexOf('// ── Identities'));

  it('each of the five routes has a resolver branch in instancesFor', () => {
    for (const route of ['/games/[slug]', '/games/[slug]/details', '/legal/[doc]', '/r/[code]', '/admin/marketing/items/[id]']) {
      expect(instances, route).toContain(`'${route}'`);
    }
  });

  it('the ids come from the running API and the sources of truth, not from literals', () => {
    expect(crawler).toContain("api('/games')");
    expect(crawler).toMatch(/LEGAL_DOC_KEYS = \\\[/); // the keys of the legal pages, read from legal-docs.tsx
    expect(crawler).toContain("api('/referrals/me', { token: novaToken })");
    expect(crawler).toMatch(/MARKETING_KINDS = \\\[/);
    expect(crawler).toMatch(/api\(`\/admin\/marketing\/items\?kind=\$\{kind\}`, \{ token: sa\.accessToken \}\)/);
    // resolved BEFORE the super-admin session is closed
    expect(crawler.indexOf('/admin/marketing/items?kind=')).toBeLessThan(crawler.indexOf("fetch(`${API}/admin/auth/logout`"));
  });

  it('titles with a page of their own are not crawled twice, and the number of titles per dynamic route is a knob (default 3)', () => {
    expect(instances).toMatch(/!r\.dynamic && \/\^\\\/games\\\/\[\^\/\]\+\$\/\.test\(r\.pattern\)/);
    expect(crawler).toContain('GAME_SLUGS_PER_ROUTE');
    expect(crawler).toContain("process.env.GAME_SLUGS_PER_ROUTE ?? 3");
    expect(crawler).toContain("ALL_GAME_SLUGS === '1'");
  });

  it('a referral code is URL-encoded into the path and the unresolved ones are still reported, not dropped silently', () => {
    expect(instances).toContain('/r/${encodeURIComponent(ids.referralCode)}');
    expect(crawler).toContain("if (unresolved.length) console.warn('unresolved dynamic routes:', unresolved);");
  });
});

describe('the fx20 spec does not skip itself on a missing open round (webSkeptic#18, runner#10)', () => {
  it('no test.skip(...) is left on the round state; the describe makes a round enterable and cleans up', () => {
    expect(fx20).not.toMatch(/test\.skip\(\s*current\.status/);
    expect(fx20).not.toContain('no open round to count down to');
    expect(fx20).toContain("import { ensureOpenRound, releaseEnsuredRounds } from './helpers/open-round';");
    expect(fx20).toMatch(/test\.beforeAll\(async \(\) => \{\s*await ensureOpenRound\(\);\s*\}\);/);
    expect(fx20).toContain('test.afterAll(() => releaseEnsuredRounds());');
    expect(fx20).toContain("expect(current.status, 'ensureOpenRound() left no open round");
  });

  it('the spec still contains no unconditional skip of its other tests', () => {
    expect(fx20.match(/test\.skip\(/g) ?? []).toHaveLength(0);
    expect(fx20.match(/test\.fixme\(/g) ?? []).toHaveLength(0);
  });
});
