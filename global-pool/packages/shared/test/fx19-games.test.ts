import { describe, expect, it } from 'vitest';

import { dice, FAIR_GAMES, FairError, hilo, keno, mines, plinko, publishedEdge, sha256Hex } from '../src/fair';
import { money } from '../src/money';

/**
 * fx19 (verify wave 4): games#0 (a High Card run can always end: the card limit refuses SKIPS only) and games#3 (the published edge
 * is the exact range, rounded OUTWARD, wherever a multiplier is truncated). No paytable, multiplier or payout is changed by either.
 */

const seedOf = (n: number) => ({ serverSeed: sha256Hex(`fx19-hilo-${n}`), clientSeed: 'fx19', nonce: n });
const skips = (n: number) => Array<'skip'>(n).fill('skip');

describe('games#0: the High Card card limit refuses SKIPS only, so a run can always end', () => {
  it('199 skips draw 200 cards (the start card counts as the first); the next skip is refused, a call is not', () => {
    for (let n = 0; n < 12; n++) {
      const seed = seedOf(n);
      const s = hilo.replayHilo(seed, '5.00', skips(199), false);
      expect(s.cardsDrawn).toBe(hilo.HILO_RULES.maxCards);
      expect(s.status).toBe('active');
      expect(hilo.hiloSkipAllowed(s)).toBe(false);

      const deck = new hilo.HiloDeck(seed, s.cardsDrawn);
      expect(() => hilo.hiloPlay(structuredClone(s), deck, 'skip', '5.00')).toThrow(FairError);
      try {
        hilo.hiloPlay(structuredClone(s), new hilo.HiloDeck(seed, s.cardsDrawn), 'skip', '5.00');
      } catch (e) {
        expect((e as FairError).code).toBe('ACTION_NOT_ALLOWED');
        expect((e as Error).message).toMatch(/make a call or cash out/);
      }
      // a call always exists (an Ace offers only "lower or same", a King only "higher or same")
      const offer = hilo.hiloOffer(hilo.rankOf(hilo.hiloCurrent(s)));
      const call = offer.higher_or_same ? 'higher_or_same' : 'lower_or_same';
      expect(offer.higher_or_same ?? offer.lower_or_same).not.toBeNull();
      const after = hilo.hiloPlay(structuredClone(s), new hilo.HiloDeck(seed, s.cardsDrawn), call, '5.00');
      expect(after.cardsDrawn).toBe(201); // card 201 is derived from the same stream
      expect(['active', 'lost']).toContain(after.status);
      if (after.status === 'active') {
        expect(after.steps.at(-1)!.win).toBe(true);
        // a right call was made: the run can be cashed out even though skipping is closed
        expect(hilo.hiloCashOut(structuredClone(after), '5.00').status).toBe('cashed_out');
      }
    }
  });

  it('every run reaching the limit has an allowed action: never an active run with nothing to do', () => {
    for (let n = 100; n < 160; n++) {
      const seed = seedOf(n);
      const s = hilo.replayHilo(seed, '1.00', skips(199), false);
      const offer = hilo.hiloOffer(hilo.rankOf(hilo.hiloCurrent(s)));
      const allowed = [offer.higher_or_same, offer.lower_or_same].filter((o) => o !== null);
      expect(allowed.length, `nonce ${n}`).toBeGreaterThan(0);
      // and cash-out is refused only for the reason it always was: no right call yet
      expect(() => hilo.hiloCashOut(structuredClone(s), '1.00')).toThrow(/right call/);
    }
  });

  it('the verifier reproduces a run past the limit (the same stream, the same actions)', () => {
    const seed = seedOf(3);
    const s = hilo.replayHilo(seed, '5.00', skips(199), false);
    const offer = hilo.hiloOffer(hilo.rankOf(hilo.hiloCurrent(s)));
    const call = offer.higher_or_same ? 'higher_or_same' : 'lower_or_same';
    const manual = hilo.hiloPlay(structuredClone(s), new hilo.HiloDeck(seed, s.cardsDrawn), call, '5.00');
    const replayed = hilo.replayHilo(seed, '5.00', [...skips(199), call], false);
    expect(replayed).toEqual(manual);
    // …and a replay that tries a 200th skip fails the same way the server refused it
    expect(() => hilo.replayHilo(seed, '5.00', skips(200), false)).toThrow(/Card limit reached/);
  });

  it('a run that never reaches the limit is untouched: 198 skips still allow a 199th, a call at card 199 plays as before', () => {
    const seed = seedOf(5);
    const s = hilo.replayHilo(seed, '5.00', skips(198), false);
    expect(hilo.hiloSkipAllowed(s)).toBe(true);
    const next = hilo.hiloPlay(structuredClone(s), new hilo.HiloDeck(seed, s.cardsDrawn), 'skip', '5.00');
    expect(next.cardsDrawn).toBe(200);
    expect(hilo.HILO_RULES.maxCards).toBe(200);
    expect(hilo.HILO_RULES.houseEdgePercentPerCall).toBe('1.00');
  });
});

describe('games#3: the published edge is the exact range, rounded outward', () => {
  const pct = (m: ReturnType<typeof money>) => m.times(100);

  it('Pool Dice: exact RTP 98.99–99.00 % (the lowest, 98.9903 %, is at a 97.24 % win chance); tight, not padded', () => {
    let lo = money(1);
    let hi = money(0);
    for (let chance = 1; chance <= 9800; chance++) {
      const rtp = money(chance).div(10_000).times(dice.diceMultiplier({ target: dice.hundredths(chance), condition: 'under' }));
      if (rtp.lt(lo)) lo = rtp;
      if (rtp.gt(hi)) hi = rtp;
    }
    const e = publishedEdge(FAIR_GAMES['pool-dice']);
    expect(pct(lo).toFixed(4)).toBe('98.9903');
    expect(pct(lo).gte(e.minRtpPercent)).toBe(true);
    expect(pct(lo).minus(e.minRtpPercent).lt('0.01')).toBe(true); // rounded outward to the cent, never padded (re-verification games#3)
    expect(pct(hi).lte(e.maxRtpPercent)).toBe(true);
    expect(e.maxRtpPercent).toBe('99.00');
    expect([e.minHouseEdgePercent, e.maxHouseEdgePercent]).toEqual(['1.00', '1.01']);
  });

  it('Vault Sweeper: exact RTP 98.28–99.00 % (the lowest is 1 mine after 4 gems)', () => {
    let lo = money(1);
    let hi = money(0);
    let at = '';
    for (let m = 1; m <= 24; m++) {
      for (let k = 1; k <= 25 - m; k++) {
        let num = 1n;
        let den = 1n;
        for (let i = 0; i < k; i++) {
          num *= BigInt(25 - m - i);
          den *= BigInt(25 - i);
        }
        const rtp = money(num).times(mines.minesMultiplier(m, k)).div(money(den));
        if (rtp.lt(lo)) {
          lo = rtp;
          at = `${m} mines ${k} gems`;
        }
        if (rtp.gt(hi)) hi = rtp;
      }
    }
    const e = publishedEdge(FAIR_GAMES['vault-sweeper']);
    expect(at).toBe('1 mines 4 gems');
    expect(pct(lo).gte(e.minRtpPercent)).toBe(true);
    expect(pct(lo).minus(e.minRtpPercent).lt('0.01')).toBe(true); // tight: rounded to the cent, not padded
    expect(pct(hi).lte(e.maxRtpPercent)).toBe(true);
    expect([e.minHouseEdgePercent, e.maxHouseEdgePercent]).toEqual(['1.00', '1.72']);
    // pinned exactly (re-verification api#12: an upper-bound-only check stayed green when the published maximum was widened to 99.50)
    expect(money(e.maxRtpPercent).toFixed(2)).toBe('99.00');
    expect(money(e.minRtpPercent).toFixed(2)).toBe('98.28');
    expect(e.display).toBe('1.00–1.72%');
    expect(e.label).toBe('1.00–1.72% house edge');
  });

  it('High Card: one call returns 98.46–99.00 %; a run of k calls returns at most 0.99^k (two calls: as little as 97.37 %)', () => {
    let lo1 = money(1);
    for (let c = 1; c <= 12; c++) {
      const trunc = money(99).times(13).div(money(c).times(100)).toDecimalPlaces(2, 1);
      const rtp = trunc.times(c).div(13);
      expect(rtp.lte('0.99')).toBe(true);
      if (rtp.lt(lo1)) lo1 = rtp;
    }
    const e = publishedEdge(FAIR_GAMES['high-card']);
    expect(pct(lo1).gte(e.minRtpPercent)).toBe(true);
    expect(pct(lo1).minus(e.minRtpPercent).lt('0.01')).toBe(true);
    expect(e.maxHouseEdgePercent).toBe('1.54');
    expect(e.label).toBe('1.00–1.54% house edge per call');
    expect(e.detail).toMatch(/at most 0\.99\^k/);
    expect(e.detail).toMatch(/97\.37/);
    // the two-call figure quoted in the text is the exact minimum
    let lo2 = money(1);
    for (let c1 = 1; c1 <= 12; c1++)
      for (let c2 = 1; c2 <= 12; c2++) {
        const step = (c: number) => money(99).times(13).div(money(c).times(100));
        const trunc = step(c1).times(step(c2)).toDecimalPlaces(2, 1);
        const rtp = trunc.times(c1).times(c2).div(169);
        if (rtp.lt(lo2)) lo2 = rtp;
      }
    expect(pct(lo2).toFixed(2)).toBe('97.37');
  });

  it('Pool Keno: every table 98.65–99.00 %, the edge up to 1.35 %', () => {
    const e = publishedEdge(FAIR_GAMES['pool-keno']);
    for (const risk of keno.KENO_RISKS)
      for (let p = 1; p <= 10; p++) {
        const r = pct(keno.kenoRtp(risk, p));
        expect(r.gte(e.minRtpPercent)).toBe(true);
        expect(r.lte(e.maxRtpPercent)).toBe(true);
      }
    expect(e.display).toBe('1.00–1.35%');
  });

  it('Pinfall: every board 98.98–99.02 %; the 16-row Medium board returns 99.016 % (edge 0.984 %), inside the range', () => {
    const e = publishedEdge(FAIR_GAMES.pinfall);
    for (const risk of plinko.PLINKO_RISKS)
      for (let rows = 8; rows <= 16; rows++) {
        const r = pct(plinko.plinkoRtp({ rows, risk }));
        expect(r.gte(e.minRtpPercent)).toBe(true);
        expect(r.lte(e.maxRtpPercent)).toBe(true);
      }
    expect(pct(plinko.plinkoRtp({ rows: 16, risk: 'medium' })).toFixed(3)).toBe('99.016');
    expect(e.display).toBe('0.98–1.02%');
    expect(e.detail).toMatch(/98\.98–99\.02 %/);
    expect(e.detail).not.toMatch(/98\.98–99\.00/);
  });

  it('titles whose multiplier is not truncated keep their flat figure; Twenty-One stays an approximation', () => {
    for (const slug of ['skyline', 'fortune-ring', 'orbit-rush']) {
      const e = publishedEdge(FAIR_GAMES[slug as 'skyline']);
      expect(e).toMatchObject({ kind: 'edge', display: '1.00%', label: '1.00% house edge', detail: null });
    }
    expect(publishedEdge(FAIR_GAMES['twenty-one'])).toMatchObject({ kind: 'approx', display: '≈0.50%' });
    // the nominal pair is still there (no response shape changes)
    expect(publishedEdge(FAIR_GAMES['vault-sweeper'])).toMatchObject({ nominalHouseEdgePercent: '1.00', nominalRtpPercent: '99.00' });
  });

  it('the rules text the API serves carries the range and never contradicts itself', () => {
    const rules = (slug: keyof typeof FAIR_GAMES) => FAIR_GAMES[slug].rules.join(' ');
    expect(rules('vault-sweeper')).toMatch(/98\.28–99\.00 %.*up to 1\.72 %/);
    expect(rules('high-card')).toMatch(/98\.46–99\.00 %.*up to 1\.54 %.*0\.99\^k/);
    expect(rules('high-card')).toMatch(/200 cards/);
    expect(rules('pool-keno')).toMatch(/up to 1\.35 %/);
    expect(rules('pinfall')).toMatch(/98\.98–99\.02 %.*99\.016 %/);
  });
});
