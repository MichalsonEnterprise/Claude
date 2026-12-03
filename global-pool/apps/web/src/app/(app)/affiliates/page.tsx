import type { Metadata } from 'next';

import { AffiliateProgramPage } from '@/components/referrals/affiliate-program';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Affiliate program (DEMO credits)',
  description:
    'Earn 20% of the 0.05 platform fee on qualifying Global Pool entries of players you refer, for 12 months — DEMO credits, with the terms and a calculator up front.',
};

/** PUB-11 Affiliate Program (public): the published terms, a calculator and the payout rules. */
export default function Page() {
  return (
    <ApiOnly title="Affiliate program" guests="static">
      <AffiliateProgramPage />
    </ApiOnly>
  );
}
