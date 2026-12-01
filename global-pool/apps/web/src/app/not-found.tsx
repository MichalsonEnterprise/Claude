import type { Metadata } from 'next';

import { NotFoundContent } from '@/components/status/error-pages';
import { AppShell } from '@/components/shell/app-shell';

export const metadata: Metadata = { title: 'Page not found' };

/** PUB-24 — 404, inside the casino shell so navigation, the DEMO bar and the footer stay available. */
export default function NotFound() {
  return (
    <AppShell>
      <NotFoundContent />
    </AppShell>
  );
}
