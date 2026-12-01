import type { Metadata } from 'next';

import { WelcomePage } from '@/components/promotions/welcome';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Welcome offer (DEMO credits)',
  description:
    'The welcome offer with its full key terms, bonus balance and live wagering progress — DEMO credits, no cash value.',
};

export default function Page() {
  return (
    <ApiOnly title="Welcome offer" guests="static">
      <WelcomePage />
    </ApiOnly>
  );
}
