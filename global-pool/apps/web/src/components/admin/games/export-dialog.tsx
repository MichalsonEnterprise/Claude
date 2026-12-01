'use client';

import type { GameExport } from '@gp/shared/schemas';
import { Download } from 'lucide-react';
import * as React from 'react';

import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useGameExport, type ExportResult } from '@/lib/api/admin-games';

/** Browser download of an export (Blob + anchor). Exposed for tests. */
export function downloadExport(res: Pick<ExportResult, 'content' | 'filename' | 'format'>): void {
  const blob = new Blob([res.content], {
    type: res.format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = res.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * Export button + reason dialog. Every export needs a written reason (min. 5 characters) and `reports.export`; it is
 * written to the audit log with the admin, the dataset, the filters and the time. Player handles are masked; unrevealed
 * server seeds are never part of an export.
 */
export function ExportButton({
  dataset,
  filters,
  label,
  noun,
  disabled,
  json,
}: {
  dataset: GameExport['dataset'];
  filters?: Omit<GameExport, 'dataset' | 'reason'>;
  label: string;
  noun: string;
  disabled?: boolean;
  json?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const exp = useGameExport();
  return (
    <>
      <Button variant="secondary" size="m" disabled={disabled} onClick={() => setOpen(true)}>
        <Download aria-hidden />
        {label}
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Export ${noun}`}
        description={`${json ? 'JSON' : 'CSV'} file · handles are masked · only hashes and revealed seeds · the export is logged with your name, the filters and the time.`}
        mfa={false}
        confirmLabel={`Export ${json ? 'JSON' : 'CSV'}`}
        reasonPlaceholder="Why do you need this export? (for example: quarterly fairness review)"
        onSubmit={async (v) => {
          const res = await exp.mutateAsync({ dataset, ...filters, reason: v.reason });
          downloadExport(res);
          toast({
            type: 'success',
            title: `${res.filename} downloaded`,
            description: `${res.rows.toLocaleString('en-US')} rows · SHA-256 ${res.sha256.slice(0, 12)}… · audit #${res.auditSeq}`,
          });
        }}
      />
    </>
  );
}
