import type { Metadata } from 'next';

import { HighCardGame } from '@/components/games/high-card/hilo-game';

export const metadata: Metadata = {
  title: 'High Card — DEMO credits · GLOBAL POOL',
  description:
    'High Card: call higher or lower on a fresh deck, build a run and cash out any time. Provably fair, house edge 1.00 % on every call. DEMO credits only — no cash value.',
};

/** GM-08 — High Card (DEMO credits only; the run lives on the server and every card is drawn and settled there). */
export default function HighCardPage() {
  return <HighCardGame />;
}
