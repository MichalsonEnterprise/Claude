/**
 * Static guard of the public-name contract (verify3 privacy#4). The PUBLIC round surfaces must resolve every winner name
 * through `publicView` / `publicHistory` / `recentWinners` / `verification` / `poolSummary`; the STAFF view (`staffView`,
 * `staffHistory`, and their deprecated aliases `view` / `history`) prints the account handle and may only be called from
 * the admin consoles. A new public caller that reaches for the staff view fails this test.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const MODULES = join(__dirname, '..');
/** Modules that may read the staff view (admin consoles; the aliases go when they call `staffView` / `staffHistory`). */
const STAFF_MODULES = ['admin', 'admin-ops'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });
}

describe('rounds: the staff view never leaves the admin consoles', () => {
  const STAFF_CALL = /\b(?:rounds|roundsService)\s*\.\s*(?:view|history|staffView|staffHistory)\s*\(/;

  it('no public module calls RoundsService.view / history / staffView / staffHistory', () => {
    const offenders: string[] = [];
    for (const file of files(MODULES)) {
      if (file.endsWith('.spec.ts')) continue;
      const rel = relative(MODULES, file).split(sep);
      if (rel[0] && STAFF_MODULES.includes(rel[0])) continue;
      if (rel.join('/') === 'pool/rounds.service.ts') continue;
      if (STAFF_CALL.test(readFileSync(file, 'utf8'))) offenders.push(rel.join('/'));
    }
    expect(offenders).toEqual([]);
  });

  it('the public methods take a REQUIRED viewer / names (no optional parameter, no `undefined` viewer type)', () => {
    const src = readFileSync(join(MODULES, 'pool', 'rounds.service.ts'), 'utf8');
    expect(src).toMatch(/export type RoundViewer = \{ id: string \} \| null;/);
    expect(src).not.toMatch(/viewer\?: RoundViewer/);
    expect(src).not.toMatch(/publicFor\?/);
    expect(src).not.toMatch(/names\?: WinnerNames/);
    expect(src).toMatch(/async publicHistory\(/);
    expect(src).toMatch(/staffView\(round: RoundWith\)/);
  });
});
