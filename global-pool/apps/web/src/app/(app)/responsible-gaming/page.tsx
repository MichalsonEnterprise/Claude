import type { Metadata } from 'next';

import { RgLanding } from '@/components/info/rg-public';

export const metadata: Metadata = { title: 'Responsible gaming · GLOBAL POOL' };

/** USR-RG1 — Responsible gaming hub for members; PUB-18 — the public responsible-gaming page for guests. */
export default function ResponsibleGamingPage() {
  return <RgLanding />;
}
