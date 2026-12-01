import type { Metadata } from 'next';

import { VipProgrammePage } from '@/components/vip/programme';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'VIP Club — tiers, levels and rewards (DEMO credits)',
  description:
    'Five tiers and 29 levels. Earn status points from settled DEMO bets and unlock weekly, monthly and level-up rewards in DEMO credits — the same table for everyone, never changing odds or outcomes.',
};

export default function Page() {
  // The published tiers are static for guests; a member's own level needs the API.
  return (
    <ApiOnly title="VIP Club" guests="static">
      <VipProgrammePage />
    </ApiOnly>
  );
}
