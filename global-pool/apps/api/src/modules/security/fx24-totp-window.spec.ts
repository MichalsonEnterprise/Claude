/**
 * fx24 (wave-4 re-verification, runner#3): the margin of the e2e TOTP helper. A code generated with offset −1 (the previous step) is
 * valid on the server only until the END of the current 30 s step; the old guard left 1 s, which the argon2 verify and the DB round
 * trips of an admin sign-in can eat. `totp()` now waits for the next step when fewer than 5 s remain for a negative offset.
 *
 * The check is made against the SERVER'S OWN rule (otplib `verify` with `epochTolerance: 30`, as in `TotpService`), not against the
 * helper's arithmetic alone.
 */
import fs from 'node:fs';
import path from 'node:path';

import { generate, generateSecret, verify } from 'otplib';
import { describe, expect, it } from 'vitest';

import { TOTP_STEP_MS, totpValidForMs, totpWaitMs } from '../../../test/totp-window';

/** `TotpService.EPOCH_TOLERANCE_SECONDS`. */
const TOLERANCE = 30;
const secret = generateSecret();
const T0 = 1_900_000_020_000; // a multiple of 30 000 ms: the start of a step
const sec = (ms: number) => Math.floor(ms / 1000);

/** Would the server, at `serverMs`, accept the code that was generated at `genMs` with `offset`? */
async function accepted(genMs: number, offset: number, serverMs: number): Promise<boolean> {
  const token = await generate({ secret, epoch: sec(genMs) + offset * 30 });
  const res = await verify({ secret, token, epoch: sec(serverMs), epochTolerance: TOLERANCE });
  return res.valid;
}

describe('totpWaitMs (the guard of test/helpers.ts → totp)', () => {
  const at = (intoStepMs: number) => T0 + intoStepMs;

  it('a code of the previous step (−1) waits for the next step when under 5 s of the step remain', () => {
    expect(totpWaitMs(at(0), -1)).toBe(0);
    expect(totpWaitMs(at(10_000), -1)).toBe(0);
    expect(totpWaitMs(at(25_000), -1)).toBe(0); // exactly 5 s left: enough
    expect(totpWaitMs(at(25_001), -1)).toBe(4_999 + 50);
    expect(totpWaitMs(at(29_000), -1)).toBe(1_000 + 50); // the old guard (> 29 s into the step) started here
    expect(totpWaitMs(at(29_999), -1)).toBe(1 + 50);
  });

  it('a current (0) or next (+1) code keeps the old 1 s guard', () => {
    for (const offset of [0, 1]) {
      expect(totpWaitMs(at(0), offset)).toBe(0);
      expect(totpWaitMs(at(25_001), offset)).toBe(0);
      expect(totpWaitMs(at(29_000), offset)).toBe(0); // exactly 1 s left
      expect(totpWaitMs(at(29_001), offset)).toBe(999 + 50);
      expect(totpWaitMs(at(29_999), offset)).toBe(1 + 50);
    }
  });

  it('never waits longer than 5.05 s and always lands inside the next step', () => {
    for (let into = 0; into < TOTP_STEP_MS; into += 137) {
      for (const offset of [-1, 0, 1]) {
        const w = totpWaitMs(at(into), offset);
        expect(w).toBeLessThanOrEqual(5_050);
        if (w > 0) expect((at(into) + w) % TOTP_STEP_MS).toBe(50);
      }
    }
  });
});

describe('the margin is real: checked against the server rule (otplib verify, epochTolerance 30)', () => {
  it('totpValidForMs says exactly how long a code of each offset is accepted', async () => {
    for (const into of [0, 7_500, 15_000, 24_999, 29_000, 29_950]) {
      const gen = T0 + into;
      for (const offset of [-1, 0, 1]) {
        const valid = totpValidForMs(gen, offset);
        expect(await accepted(gen, offset, gen + valid - 1_000)).toBe(true); // 1 s before the end
        expect(await accepted(gen, offset, gen + valid + 1_000)).toBe(false); // 1 s after
      }
      // two steps back is never valid (the offset the helper never takes)
      expect(totpValidForMs(gen, -2)).toBeLessThanOrEqual(0);
      expect(await accepted(gen, -2, gen)).toBe(false);
    }
  });

  it('red: the OLD guard (wait only when > 29 s into the step) leaves a code that a 1.2 s sign-in no longer gets through', async () => {
    const gen = T0 + 29_000; // 1 s left in the step: the old guard did NOT wait here
    expect(await accepted(gen, -1, gen + 100)).toBe(true); // a fast request is fine
    expect(await accepted(gen, -1, gen + 1_200)).toBe(false); // argon2 + DB under load: refused
  });

  it('green: with the new guard a −1 code is accepted for at least 5 s after it was generated, at every point of the step', async () => {
    for (let into = 0; into < TOTP_STEP_MS; into += 250) {
      const now = T0 + into;
      const gen = now + totpWaitMs(now, -1);
      expect(await accepted(gen, -1, gen + 4_900), `generated after ${into} ms`).toBe(true);
    }
  });

  it('a current (0) code has 30 s and the next-step (+1) code 60 s of grace even in the last second of a step', async () => {
    const gen = T0 + 29_500;
    expect(await accepted(gen, 0, gen + 29_000)).toBe(true);
    expect(await accepted(gen, 1, gen + 59_000)).toBe(true);
    // and a +1 code is valid at once (the server tolerates one step ahead): a spec may use it for its second action
    expect(await accepted(T0, 1, T0)).toBe(true);
  });
});

describe('call sites', () => {
  const dir = path.resolve(__dirname, '../../../test');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));

  it('no test asks for a code two steps back or more (it is never valid)', () => {
    const offenders: string[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of text.matchAll(/\b(?:totp|adminLogin)\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)) {
        const args = m[1]!.split(',').map((a) => a.trim());
        const off = args.length >= 2 ? args[args.length - 1]! : '';
        if (/^-\s*\d+$/.test(off)) seen.add(off);
        if (/^-\s*[2-9]\d*$/.test(off)) offenders.push(`${f}: ${m[0]}`);
      }
    }
    expect([...seen]).toContain('-1'); // the scan does find the negative offsets that exist (admin-console.e2e-spec.ts)
    expect(offenders).toEqual([]);
  });

  it('the sign-in at closeout-pass2-api-b:250 uses the current step and the next step for the second code', () => {
    const text = fs.readFileSync(path.join(dir, 'closeout-pass2-api-b.e2e-spec.ts'), 'utf8');
    expect(text).toContain('adminLogin(t, s1), adminLogin(t, finance)');
    expect(text).toContain('mfaCode: await totp(s1.secret, 1)');
    expect(text).not.toContain('adminLogin(t, s1, -1)');
  });
});
