import type { Metadata } from 'next';

import { AboutPage } from '@/components/info/about';

export const metadata: Metadata = {
  title: 'About GLOBAL POOL (DEMO)',
  description: 'A global jackpot anyone can check: verifiable draws, transparent fees, responsible by default — and what this DEMO build is.',
};

/** PUB-12 */
export default function AboutRoute() {
  return <AboutPage />;
}
