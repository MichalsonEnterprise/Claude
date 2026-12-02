import type { Metadata } from 'next';

import { ApiOnly } from '@/components/states/api-only';
import { ShellOverride } from '@/components/shell/shell-overrides';
import { StatusPage } from '@/components/status/status-page';

export const metadata: Metadata = {
  title: 'Platform status (DEMO)',
  description:
    'Live status of the GLOBAL POOL API, blockchain connection, draw randomness and the operator switches for entries, deposits, withdrawals and games.',
};

/** PUB-26 / ERR-06 — live component table from `GET /public/status`. */
export default function StatusRoute() {
  // The whole page is the live component table of `GET /public/status` (nothing static to keep).
  return (
    <>
      {/* web#10: every row here is measured live — the global "DEMO DATA, every figure is illustrative" bar would contradict
          the page; the page's own DEMO chip (environment) is the label. */}
      <ShellOverride hideDemoBar />
      <ApiOnly title="Platform status">
        <StatusPage />
      </ApiOnly>
    </>
  );
}
