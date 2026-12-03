/**
 * fx25 (wave-4 re-verification, web truthfulness and copy) — SOURCE SCANS. Only `node:fs` and `node:path` here (no import of
 * anything fx25 added), so this file can be copied into an older tree and fail there: that is the red half of red-then-green.
 *
 *  - web#1 / web#0 / runner#1: no string in apps/web/src says a cancelled round refunds the platform FEE (the ledger keeps it);
 *  - web#5: no unhedged "we e-mail you" / "genuine e-mails show your anti-phishing code" claim (the DEMO build sends no e-mail);
 *  - web#6: no "our licence …", "licensed verification partner" or "Licensed operator, permitted jurisdictions only" on a DEMO site,
 *    and "reconciled" is not stated as a present-tense fact (no scheduled reconciliation job);
 *  - web#8: the cookie banner is the compact bar up to `lg` and caps its own height;
 *  - web#16 / runner#13: the lobby / admin wording.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../src');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');
const read = (r: string) => fs.readFileSync(path.join(SRC, r), 'utf8');
/** One line of text: JSX / template wrapping and indentation collapsed. */
const flat = (s: string) => s.replace(/\s+/g, ' ');

/** Every source file except the shared copy modules (their comments describe the rules the scans enforce). */
const FILES = walk(SRC).filter((f) => !rel(f).startsWith('lib/copy/'));

/** Sentence-ish chunks of a file: split at sentence ends and at string / expression boundaries. */
function chunks(text: string): string[] {
  return flat(text)
    .split(/(?<=[.!?])\s+(?=[A-Z“"‘'])|[<>{}]|['"`]\s*[,;:)\]]\s*['"`]?|\s[+?:]\s['"`]/)
    .map((c) => c.trim())
    // a chunk this long is code, not one sentence of copy
    .filter((c) => c.length > 0 && c.length <= 400);
}

const KEPT = /\b(kept|keep|keeps|retained|not refunded|isn[’']t refunded|non-refundable|never refunded|no refund|fees? (are|is) not)\b/i;

describe('web#1 web#0 runner#1 — no source string says a cancelled round refunds the fee', () => {
  it('every sentence that mixes "cancel", "refund" and "fee" also says the fee is kept / not refunded', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      for (const c of chunks(fs.readFileSync(f, 'utf8'))) {
        if (!/cancel/i.test(c) || !/refund/i.test(c) || !/\bfees?\b/i.test(c)) continue;
        if (!KEPT.test(c)) offenders.push(`${rel(f)}: ${c.slice(0, 140)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no "cancelled rounds refund their fees", "fees refunded", "refunds the fee" or "stakes and fees refunded" anywhere', () => {
    const BAD = [
      /cancelled rounds? refunds? (their|the|its|all) (platform )?fees?/i,
      /refund(s|ed)? (the |their |its |all )?(platform )?fees?\b(?![^.;]{0,40}\b(kept|keep|not)\b)/i,
      /\b(stakes?|entries|entry) (and|\+|&|plus) (the |their )?(platform )?fees? (are |were |is |get |will be )?(all )?(refunded|returned)/i,
      /\bfees? (are |were |is |was )?refunded(?![^.;]{0,40}\b(kept|keep|not)\b)/i,
    ];
    const offenders: string[] = [];
    for (const f of FILES) {
      for (const c of chunks(fs.readFileSync(f, 'utf8'))) {
        if (KEPT.test(c)) continue;
        for (const re of BAD) if (re.test(c)) offenders.push(`${rel(f)}: ${c.slice(0, 140)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('"every entry refunded" about a cancelled round names the fee that is kept', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      for (const c of chunks(fs.readFileSync(f, 'utf8'))) {
        if (/cancel/i.test(c) && /every entry (is |was )?refunded/i.test(c) && !/\bfees?\b/i.test(c)) offenders.push(`${rel(f)}: ${c.slice(0, 140)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the referral pages say cancelled rounds earn no commission because the fee is kept (not "because fees are refunded")', () => {
    for (const r of ['components/referrals/overview.tsx', 'components/referrals/earnings.tsx']) {
      const t = flat(read(r));
      expect(t, r).toContain('CANCELLED_NO_COMMISSION');
      expect(t, r).not.toMatch(/refund their fees/i);
    }
  });

  it('the chart, feed, winners strip and design-system annotation all use ONE label constant', () => {
    for (const r of [
      'components/home/pool-chart.tsx',
      'components/community/winners.tsx',
      'app/design-system/_sections/dataviz-section.tsx',
      'lib/data/mock-home.ts',
      'lib/data/activity-feed.ts',
    ]) {
      expect(read(r), r).toMatch(/CANCELLED_ROUND_LABEL/);
    }
    // and nobody re-types the label
    const retyped = FILES.filter((f) => /cancelled · stakes refunded, fee kept/i.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(retyped).toEqual([]);
  });
});

describe('web#5 — e-mail alerts and the anti-phishing code are never claimed as sent (the DEMO build sends none)', () => {
  const CLAIMS: RegExp[] = [
    /Real emails (from us )?(always )?show/i,
    /Genuine GLOBAL POOL emails always show/i,
    /every genuine (GLOBAL POOL )?email/i,
    /in every genuine email/i,
    /(Shown|shown) in every email/i,
    /(in|appear in|header of) every email we send/i,
    /Our emails always show/i,
    /Always sent by email/i,
    /(?<!code )\bWe (also )?email (you(?! a (6-digit )?code)|\$\{)/i, // the sign-in code line ("the code we email you") is the sign-in dialog's, covered by its DEV MOCK note
    /We will email you/i,
    /We confirm by email/i,
    /Confirmation sent to your email/i,
    /By email and in-app notification/i,
    /and by email, with the reason/i,
    /(and|then) email you\b/i,
    /Always on — includes your anti-phishing code/i,
  ];

  it('no file carries an unhedged e-mail claim', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      const t = flat(fs.readFileSync(f, 'utf8'));
      for (const re of CLAIMS) if (re.test(t)) offenders.push(`${rel(f)}: ${re}`);
    }
    expect(offenders).toEqual([]);
  });

  it('every page that talks about e-mail alerts / the anti-phishing code uses the ONE hedge from lib/copy/email', () => {
    const SITES = [
      'components/auth/restricted.tsx',
      'components/auth/new-device-dialog.tsx',
      'components/auth/step-up.tsx',
      'components/account/notification-prefs.tsx',
      'components/account/security-overview.tsx',
      'components/account/devices-sessions.tsx',
      'components/account/two-factor.tsx',
      'components/account/anti-phishing.tsx',
      'components/account/login-history.tsx',
      'components/account/kyc-flow/flow.tsx',
      'components/account/notifications-center.tsx',
      'components/account/documents.tsx',
      'components/wallet/withdrawal-status.tsx',
      'components/ui/security-warning.tsx',
      'components/info/security-center.tsx',
      'components/rg-history/rg-breaks.tsx',
      'components/rg-history/rg-common.tsx',
      'components/rg-history/rg-limits.tsx',
    ];
    for (const r of SITES) {
      const t = read(r);
      expect(t, r).toMatch(/from '@\/lib\/copy\/email'/);
      expect(t, r).toMatch(/\b(ANTI_PHISHING_EMAIL_NOTE|EMAIL_DEMO_NOTE)\b/);
    }
  });

  it('the hedge itself says the DEMO build sends none', () => {
    const t = fs.readFileSync(path.join(SRC, 'lib/copy/email.ts'), 'utf8');
    expect(t).toContain("EMAIL_DEMO_NOTE = 'In production we e-mail you; this DEMO build sends none yet.'");
    expect(t).toContain('this DEMO build sends none yet.');
  });
});

describe('web#6 — licence and reconciliation wording is true for a DEMO build with no licence and no reconciliation job', () => {
  it('nothing says "our licence …", names a "licensed verification partner" as ours or calls the operator licensed', () => {
    const BAD = [/\bour licen[cs]e\b/i, /\bours doesn[’']t cover/i, /through our licensed/i, /\bLicensed operator, permitted/];
    const offenders: string[] = [];
    for (const f of FILES) {
      const t = flat(fs.readFileSync(f, 'utf8'));
      for (const re of BAD) if (re.test(t)) offenders.push(`${rel(f)}: ${re}`);
    }
    expect(offenders).toEqual([]);
  });

  it('"reconciled" is not a present-tense claim about balances or chain state', () => {
    const BAD = [/Reconciled with the ledger/i, /read from the RPC and reconciled/i, /reconciled against the ledger every hour/i];
    const offenders: string[] = [];
    for (const f of FILES) {
      const t = flat(fs.readFileSync(f, 'utf8'));
      for (const re of BAD) if (re.test(t)) offenders.push(`${rel(f)}: ${re}`);
    }
    expect(offenders).toEqual([]);
    expect(flat(read('components/account/dashboard/balances.tsx'))).toContain('Computed from the ledger');
    for (const r of ['components/status/status-page.tsx', 'components/info/security-center.tsx']) {
      expect(flat(read(r)), r).toContain('no scheduled reconciliation job runs in this DEMO build');
    }
  });
});

describe('web#8 — the cookie banner is the compact bar up to lg and caps its height', () => {
  const src = read('components/legal/cookie-consent.tsx');

  it('no 640 px special case is left: compact below lg, full only from lg', () => {
    expect(src).not.toContain('max-[640px]');
    expect(src).toContain('max-lg:flex-1');
    expect(src).toContain('max-lg:min-h-11');
    expect(src).toContain('hidden lg:inline'); // the long text is for lg and up
    expect(src).toContain('lg:hidden'); // the one-line text is for everything below
    expect(src).toContain('sr-only text-label-l text-text-primary lg:not-sr-only');
  });

  it('caps its own height with an internal scroll', () => {
    const cls = /data-testid="cookie-banner"\s*className="([^"]+)"/.exec(src)?.[1] ?? '';
    expect(cls).toContain('max-h-[40vh]');
    expect(cls).toContain('overflow-y-auto');
  });

  it('keeps Reject and Accept equal and nothing pre-ticked', () => {
    expect(src.match(/<Button variant="secondary" size="l" className=\{CHOICE_COMPACT\}/g)).toHaveLength(3);
    expect(src).not.toMatch(/defaultChecked|checked=\{true\}|useState\(true\)/);
    expect(src).toContain('Accept all');
    expect(src).toContain('Reject non-essential');
  });
});

describe('web#16 runner#13 — lobby wording', () => {
  const lobby = flat(read('components/games/lobby/games-lobby.tsx'));

  it('does not say player counts are illustrative (no count on a tile is a sample); the sample sort says so while it is in use', () => {
    expect(lobby).not.toContain('Player counts are illustrative');
    expect(lobby).toContain("f.sort === 'popular'");
    expect(lobby).toContain('The “Popular (DEMO)” order uses a sample figure, not measured play.');
  });

  it('the lobby banner says what its count includes; the admin page says what ITS count covers', () => {
    expect(lobby).toContain('playable now (incl. Global Pool)');
    expect(flat(read('components/admin/games/status-page.tsx'))).toContain(
      'playable on the game engine (the public lobby also counts the Global Pool, which has its own console)',
    );
  });
});
