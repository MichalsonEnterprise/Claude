/**
 * fx24 (wave-4 re-verification, runner#1) — SOURCE SCAN. Only `node:fs` and `node:path` here, so this file can be copied into an older
 * tree and fail there (the red half of red-then-green): no string, comment or document in apps/api, packages/shared and docs/*.md may
 * say or imply that a CANCELLED round refunds its platform FEES.
 *
 * The ledger rule (docs/API.md, posting `round_refund`; owner question (b) in NEXT_TASKS.md, unchanged): a cancelled round refunds the
 * STAKES to the players' Owed balance and KEEPS the 0.05 USDT platform fee per entry. A referral commission is a share of the platform
 * fee of SETTLED rounds, so a cancelled round earns none. The web strings are scanned by apps/web/test/fx25-copy-scan.test.ts.
 *
 * Historical report files (docs/reports-*.json, docs/closeout-*.json …) are not scanned: they record what earlier agents wrote and what
 * the verifiers found, including the wrong sentence itself.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const GP = path.resolve(__dirname, '../../../..');
const SELF = path.resolve(__dirname, 'fx24-fee-wording.spec.ts');

function walk(dir: string, exts: RegExp, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.dev' || e.name.startsWith('.next')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.test(e.name)) out.push(p);
  }
  return out;
}

const SOURCES = [
  ...walk(path.join(GP, 'apps/api/src'), /\.(ts|mjs)$/),
  ...walk(path.join(GP, 'apps/api/test'), /\.(ts|mjs)$/),
  ...walk(path.join(GP, 'apps/api/prisma'), /\.(ts|sql)$/),
  ...walk(path.join(GP, 'apps/api/scripts'), /\.(ts|mjs)$/),
  ...walk(path.join(GP, 'packages/shared/src'), /\.ts$/),
  ...walk(path.join(GP, 'packages/shared/test'), /\.ts$/),
  ...fs
    .readdirSync(path.join(GP, 'docs'))
    .filter((n) => n.endsWith('.md'))
    .map((n) => path.join(GP, 'docs', n)),
  ...['NEXT_TASKS.md', 'PROJECT_STATUS.md']
    .map((n) => path.join(GP, '..', n))
    .filter((p) => fs.existsSync(p)),
].filter((f) => path.resolve(f) !== SELF);

const flat = (s: string) => s.replace(/\s+/g, ' ');

/** Sentence-ish chunks: split at sentence ends, table cells and string / expression boundaries (no length cut-off). */
function chunks(text: string): string[] {
  return flat(text)
    .split(/(?<=[.!?])\s+(?=[A-Z“"‘'])|[<>{}|]|['"`]\s*[,;:)\]]\s*['"`]?|\s[+?:]\s['"`]/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

/** A sentence that says the fee is KEPT / not refunded is the correct statement. */
const KEPT = /\b(kept|keep|keeps|retained|not refunded|isn[’']t refunded|non-refundable|never refunded|no refund|fees? (are|is) not|not implemented|do(es)? not refund|stay in the fees account|stays? in the fees account)\b/i;

/** The wrong claims. Each is checked per sentence; a KEPT sentence is skipped. */
export const BAD: readonly RegExp[] = [
  /cancell?ed rounds? refunds? (their|the|its|all) (platform )?fees?/i,
  /refund(s|ed)? (the |their |its |all )?(platform )?fees?\b(?![^.;]{0,40}\b(kept|keep|not)\b)/i,
  /\b(stakes?|entries|entry) (and|\+|&|plus) (the |their )?(platform )?fees? (are |were |is |get |will be )?(all )?(refunded|returned)/i,
  /\bfees? (are |were |is |was )?(refunded|returned|released|given back)(?![^.;]{0,40}\b(kept|keep|not)\b)/i,
  /\b(\d[\d.,]*|\$\{[^}]*\}) (platform )?fees (were|are|was|is) (refunded|returned)/i,
  /\brefunds? (the |all )?(stakes?|entries|entry) (and|\+|&|plus) (the |their )?(platform )?fees?\b/i,
];

function offenders(files: readonly string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    for (const c of chunks(fs.readFileSync(f, 'utf8'))) {
      if (KEPT.test(c)) continue;
      for (const re of BAD) {
        if (re.test(c)) out.push(`${path.relative(GP, f)}: ${c.slice(0, 160)}`);
      }
    }
  }
  return out;
}

describe('runner#1 — nothing in apps/api, packages/shared or docs says a cancelled round refunds its fees', () => {
  it('scans a real set of files (the scan is not empty)', () => {
    const rels = SOURCES.map((f) => path.relative(GP, f).split(path.sep).join('/'));
    expect(rels.length).toBeGreaterThan(150);
    expect(rels).toContain('apps/api/src/modules/referrals/referral-invited.service.ts');
    expect(rels).toContain('apps/api/src/modules/referrals/referral-overview.service.ts');
    expect(rels).toContain('docs/REFERRALS.md');
    expect(rels).toContain('docs/API.md');
    expect(rels).toContain('packages/shared/src/enums.ts');
  });

  it('no sentence claims the fee is refunded / returned / released', () => {
    expect(offenders(SOURCES)).toEqual([]);
  });

  it('the scan has teeth: the sentences of the old code and docs are caught, the correct ones are not', () => {
    const wrong = [
      'No commission — the round was cancelled and its ${fees} fees were refunded',
      'Round #${c.roundNumber} was cancelled — fees refunded, so no commission',
      'Cancelled rounds refund their fees, so they earn no commission',
      'Cancelled rounds (fees refunded) and open rounds earn nothing yet',
      'a cancelled round refunds stakes and fees to Owed',
      'the platform fee is returned to the player',
      'its 0.15 fees were refunded',
    ];
    for (const s of wrong) {
      const hit = chunks(s).some((c) => !KEPT.test(c) && BAD.some((re) => re.test(c)));
      expect(hit, s).toBe(true);
    }
    const right = [
      'No commission — the round was cancelled: stakes were refunded and its platform fees (0.15) were kept',
      'Round #5 was cancelled — stakes refunded, platform fee kept, so no commission',
      'platform fees are not refunded',
      'stakes to Owed (fees not refunded)',
      'Stakes of cancelled rounds are refunded in full; platform fees stay in the fees account.',
    ];
    for (const s of right) {
      const hit = chunks(s).some((c) => !KEPT.test(c) && BAD.some((re) => re.test(c)));
      expect(hit, s).toBe(false);
    }
  });

  it('the API says the platform fee is kept (it is pinned where the strings live)', () => {
    const read = (r: string) => flat(fs.readFileSync(path.join(GP, r), 'utf8'));
    const common = read('apps/api/src/modules/referrals/referrals-common.ts');
    expect(common).toContain('stakes were refunded and its platform fees (${fees}) were kept');
    expect(common).toContain('stakes refunded, platform fee kept, so no commission');
    expect(read('apps/api/src/modules/referrals/referral-invited.service.ts')).toContain('CANCELLED_ROUND_NO_COMMISSION_NOTE(fees)');
    expect(read('apps/api/src/modules/referrals/referral-overview.service.ts')).toContain('cancelledRoundStatsNote(c.roundNumber)');
    expect(read('docs/REFERRALS.md')).toMatch(/Cancelled rounds earn no commission \(their stakes are refunded and their platform fee is KEPT/);
  });
});
