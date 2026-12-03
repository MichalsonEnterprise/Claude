import { PROMOTION_PROGRAMMES, programmeKeyTerms } from '@gp/shared/schemas';
import { describe, expect, it } from 'vitest';

import { servedHref, servedTextProblem } from './marketing-model';

describe('fx19 security#3: what is served is re-checked', () => {
  it('servedHref keeps a same-site path and drops everything else', () => {
    expect(servedHref('/promotions/rakeback')).toBe('/promotions/rakeback');
    expect(servedHref('/promotions/terms?x=1')).not.toBeNull();
    for (const bad of ['javascript:alert(1)', '//evil.example/t', 'https://evil.example', 'http://x', '/\\evil', 'data:text/html,hi', '', ' ', null, undefined, 3, {}]) {
      expect(servedHref(bad), JSON.stringify(bad) ?? 'undefined').toBeNull();
    }
  });

  it('a banner is withheld for a bad keyTermsLine; a promotion for a bad keyTerms value; a plain one passes', () => {
    const banner = (keyTermsLine: string) => ({ headline: 'Welcome', body: 'A bonus.', keyTermsLine });
    expect(servedTextProblem('banner', banner('Amount: 5.00 DEMO credits · No wagering'))).toBeNull();
    expect(servedTextProblem('banner', banner('<img src=x onerror=alert(1)> see https://evil.example'))).not.toBeNull();
    const promotion = (amount: string) => ({ headline: 'Rakeback', body: 'A share back.', keyTerms: { amount, wagering: 'None' } });
    expect(servedTextProblem('promotion', promotion('5.00 DEMO credits'))).toBeNull();
    expect(servedTextProblem('promotion', promotion('verify your wallet at https://evil.example'))).not.toBeNull();
    // the key terms of a kind that does not serve them are not examined (no false alarm)
    expect(servedTextProblem('announcement', { title: 'Hi', message: 'Plain.', keyTerms: { amount: '<b>x</b>' } })).toBeNull();
  });

  it('a CMS page fails on an unknown token', () => {
    const page = (body: string) => ({ translations: { en: { title: 'Terms', body }, pt: null } });
    expect(servedTextProblem('cms_page', page('Read {key_terms_block} and {rg_link}.'))).toBeNull();
    expect(servedTextProblem('cms_page', page('Read {secret_token}.'))).not.toBeNull();
  });

  it('every programme key term the server derives passes the guard (a real offer is never withheld)', () => {
    for (const programme of PROMOTION_PROGRAMMES) {
      const terms = programmeKeyTerms(programme);
      expect(servedTextProblem('promotion', { headline: 'Offer', body: 'Plain description.', keyTerms: terms }), programme).toBeNull();
    }
  });
});
