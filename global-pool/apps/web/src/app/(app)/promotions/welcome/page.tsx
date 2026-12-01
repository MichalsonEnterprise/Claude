import type { Metadata } from 'next';

import { WelcomePage } from '@/components/promotions/welcome';

export const metadata: Metadata = {
  title: 'Welcome offer (DEMO credits)',
  description:
    'The welcome offer with its full key terms, bonus balance and live wagering progress — DEMO credits, no cash value.',
};

export default function Page() {
  return <WelcomePage />;
}
