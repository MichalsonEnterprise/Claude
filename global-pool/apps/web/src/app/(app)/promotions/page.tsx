import type { Metadata } from 'next';

import { PromotionsHubPage } from '@/components/promotions/hub';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Promotions (DEMO credits)',
  description:
    'Daily rewards, missions, rakeback, cashback, the weekly tournament and the welcome offer — DEMO credits, each with its key terms.',
};

export default function Page() {
  // Guests keep the static offers (published terms); a member's live status needs the API (default build: honest state).
  return (
    <ApiOnly title="Promotions" guests="static">
      <PromotionsHubPage />
    </ApiOnly>
  );
}
