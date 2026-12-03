'use client';

/**
 * Export button + reason dialog of the Blockchain section (fx8 / fx11, runner#12). The address book and the recorded events
 * are exported by the SERVER (`POST /admin/blockchain/exports`): a written reason, a watermark line, a SHA-256, the
 * spreadsheet-formula guard and ONE hash-chained audit row. Nothing is generated in the browser any more; the browser only
 * saves the file the API returned. Needs chain read access + `reports.export`.
 */
import type { ChainExportDataset, ChainExportResult } from '@gp/shared/schemas-lite';
import { Download, Lock } from 'lucide-react';
import * as React from 'react';

import { useAdminSession } from '@/components/admin-a/session';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { useChainExport } from '@/lib/api/admin-chain';

/** Days offered for the events export (the API accepts 1–90; 7 is its default). */
export const EVENT_EXPORT_DAYS = [1, 7, 30, 90] as const;

/** What the dialog says the file contains — per dataset, true to what the server writes. */
export const EXPORT_COPY: Record<
  ChainExportDataset,
  { title: string; description: string; filename: string }
> = {
  addresses: {
    title: 'Export the address book',
    description:
      'CSV file of the configured PUBLIC addresses and the names of their configuration slots. Never a key or a secret. Needs a written reason; the export is watermarked, checksummed and written to the audit log with your name.',
    filename: 'address book',
  },
  events: {
    title: 'Export recorded chain events',
    description:
      'CSV file of the events the platform recorded (names, status, round numbers, transaction hashes, DP-/WD- references), newest first, up to 10,000 rows. The filters on this page are not applied. Needs a written reason; the export is watermarked, checksummed and written to the audit log with your name.',
    filename: 'chain events',
  },
};

/** Browser download of the file the API returned (Blob + anchor). Exposed for tests. */
export function downloadChainExport(
  res: Pick<ChainExportResult, 'csv' | 'fileName' | 'contentType'>,
): void {
  const blob = new Blob([res.csv], { type: res.contentType || 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = res.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ChainExportButton({
  dataset,
  label,
  disabled,
}: {
  dataset: ChainExportDataset;
  label: string;
  disabled?: boolean;
}) {
  const { can } = useAdminSession();
  const allowed = can('reports.export');
  const hintId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [days, setDays] = React.useState<string>('7');
  const exp = useChainExport();
  const copy = EXPORT_COPY[dataset];
  return (
    <>
      <span className="inline-flex flex-col items-start gap-1">
        <Button
          variant="secondary"
          size="s"
          className="max-tablet:min-h-11"
          leadingIcon={<Download aria-hidden />}
          disabled={disabled || !allowed}
          aria-describedby={allowed ? undefined : hintId}
          onClick={() => setOpen(true)}
        >
          {label}
        </Button>
        {allowed ? null : (
          <span id={hintId} className="inline-flex items-center gap-1 text-caption text-text-tertiary">
            <Lock aria-hidden className="size-3 shrink-0" />
            Needs the “Export reports” permission.
          </span>
        )}
      </span>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={copy.title}
        description={copy.description}
        mfa={false}
        confirmLabel="Export CSV"
        reasonPlaceholder="Why do you need this export? (for example: monthly address review)"
        onSubmit={async (v) => {
          const res = await exp.mutateAsync({
            dataset,
            reason: v.reason,
            ...(dataset === 'events' ? { days: Number(days) } : {}),
          });
          downloadChainExport(res);
          toast({
            type: 'success',
            title: `${res.fileName} downloaded`,
            description: `${res.rows.toLocaleString('en-US')} rows · SHA-256 ${res.sha256.slice(0, 12)}… · audit #${res.auditSeq}`,
          });
        }}
      >
        {dataset === 'events' ? (
          <Field label="Period" helper="Events recorded in the last N days.">
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger aria-label="Period of the export">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVENT_EXPORT_DAYS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d === 1 ? 'Last 24 hours' : `Last ${d} days`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
      </ReasonDialog>
    </>
  );
}
