import type { Metadata } from 'next';

import { ApiOnly } from '@/components/states/api-only';
import { MaintenancePage } from '@/components/status/maintenance-page';

export const metadata: Metadata = {
  title: 'Maintenance (DEMO)',
  description: 'What is paused during planned work, what keeps working and until when — from real, server-defined times.',
};

/** PUB-26 — maintenance state from `GET /public/status`. */
export default function MaintenanceRoute() {
  return (
    <ApiOnly title="Maintenance">
      <MaintenancePage />
    </ApiOnly>
  );
}
