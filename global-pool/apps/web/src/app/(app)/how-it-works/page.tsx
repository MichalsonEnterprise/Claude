import type { Metadata } from 'next';

import { HowItWorksPage } from '@/components/info/how-it-works';

export const metadata: Metadata = {
  title: 'How it works (DEMO)',
  description: 'From deposit to draw in five steps: every fee on its own line, the prize split, thresholds and what makes the draw fair.',
};

/** PUB-08 */
export default function HowItWorksRoute() {
  return <HowItWorksPage />;
}
