'use client';

/**
 * Building blocks of the Blockchain admin section (ADM-B1…B8). Token classes only. Everything chain-derived says where
 * it was read from (RPC block + age) or that it is MIRRORED from the platform's own records.
 */
import type { ChainRpcState } from '@gp/shared/schemas';
import {
  Activity,
  AlertTriangle,
  CircleCheck,
  Database,
  ExternalLink,
  Plug,
  Radio,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';

import { AdminPageHeader } from '@/components/admin-a/primitives';
import { Pill, SubNav, type Tone } from '@/components/admin-b/primitives';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import { RPC_LABEL, RPC_TONE, ageLabel, blockLabel, groupDigits } from './format';
import { BLOCKCHAIN_NAV } from './nav';

/**
 * Screen-reader-only column header. `.sr-only` is absolutely positioned: inside a horizontally scrolling table it would
 * escape the scroll container (its containing block is outside it) and widen the page — so it gets a positioned wrapper.
 */
export function SrHeader({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative inline-block size-px overflow-hidden">
      <span className="sr-only">{children}</span>
    </span>
  );
}

/** A ticking "now" so "12 s ago" labels stay honest between refetches (client only). */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Page header in the admin shell style + the Blockchain sub-navigation. */
export function ChainHeader({
  title,
  crumb,
  description,
  actions,
  badges,
}: {
  title: string;
  crumb?: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  badges?: React.ReactNode;
}) {
  return (
    <>
      <AdminPageHeader
        crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Blockchain', href: '/admin/blockchain/networks' },
          { label: crumb ?? title },
        ]}
        title={
          badges ? (
            <span className="inline-flex flex-wrap items-center gap-3">
              {title}
              {badges}
            </span>
          ) : (
            title
          )
        }
        description={description}
        actions={actions}
      />
      <SubNav items={BLOCKCHAIN_NAV} label="Blockchain sections" />
    </>
  );
}

/** Where a value comes from — printed next to chain-derived numbers. */
export function SourceNote({
  icon: Icon = Database,
  children,
  className,
}: {
  icon?: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p className={cn('flex items-start gap-1.5 text-caption text-text-tertiary', className)}>
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function RpcPill({ status }: { status: ChainRpcState['status'] | 'not_enabled' }) {
  const Icon =
    status === 'operational'
      ? CircleCheck
      : status === 'not_enabled' || status === 'not_configured'
        ? Plug
        : AlertTriangle;
  return (
    <Pill tone={RPC_TONE[status]} icon={Icon}>
      {RPC_LABEL[status]}
    </Pill>
  );
}

/** One line: "Read from the RPC · block #274,121,406 · 12 s ago" / the honest reason there is no RPC read. */
export function RpcLine({ rpc, now }: { rpc: ChainRpcState; now: number }) {
  if (!rpc.configured)
    return (
      <SourceNote icon={Plug}>
        No RPC is configured in this environment — nothing is read from a chain here. Values below
        come from the deployment configuration and the platform’s own records.
      </SourceNote>
    );
  if (!rpc.reachable)
    return (
      <SourceNote icon={AlertTriangle}>
        The RPC did not answer when it was last probed ({ageLabel(rpc.checkedAt, now)}).
        Chain-derived values may be stale; the platform’s records are unchanged.
      </SourceNote>
    );
  return (
    <SourceNote icon={Radio}>
      Read from the RPC · head block {blockLabel(rpc.headBlock)} · probed{' '}
      {ageLabel(rpc.checkedAt, now)}
      {rpc.localDevnet ? ' · local devnet (Anvil), not a public testnet' : ''}
    </SourceNote>
  );
}

/** Block explorer link (external) — or the honest reason there is none. */
export function ExplorerLink({
  href,
  label = 'Open in explorer',
  none = 'No public explorer',
  className,
}: {
  href: string | null | undefined;
  label?: string;
  none?: string;
  className?: string;
}) {
  if (!href)
    return <span className={cn('text-caption text-text-tertiary', className)}>{none}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'inline-flex min-h-11 items-center gap-1 rounded-xs text-label-s text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring tablet:min-h-0',
        className,
      )}
    >
      {label}
      <ExternalLink aria-hidden className="size-3.5" />
      <span className="sr-only"> (opens the block explorer in a new tab)</span>
    </a>
  );
}

/** Right drawer on ≥ 768, bottom sheet on phones. */
export function DetailSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  const isTablet = useMediaQuery(MQ.tablet, true);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isTablet ? 'right' : 'bottom'}
        className="max-h-[92dvh] tablet:max-h-none"
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {description ? <SheetDescription>{description}</SheetDescription> : null}
        </SheetHeader>
        <SheetBody>{children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function LiveToggle({
  on,
  onChange,
  label = 'Auto-refresh',
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex h-11 items-center gap-2 rounded-md px-3 text-label-m outline-none focus-visible:shadow-focus-ring tablet:h-8',
        on ? 'text-text-brand' : 'text-text-secondary hover:text-text-primary',
      )}
    >
      <Activity aria-hidden className="size-4" />
      {on ? `${label} · on` : `${label} · paused`}
    </button>
  );
}

export function ToneDot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        tone === 'success' && 'bg-status-success',
        tone === 'warning' && 'bg-status-warning',
        tone === 'danger' && 'bg-status-danger',
        tone === 'info' && 'bg-status-info',
        (tone === 'neutral' || tone === 'brand' || tone === 'gold') && 'bg-ink-400',
      )}
    />
  );
}

/** Mono text of a long value that wraps instead of overflowing (hashes, addresses in detail lists). */
export function MonoWrap({ value }: { value: string }) {
  return <span className="font-mono text-mono-s break-all text-text-primary">{value}</span>;
}

/** Hands a text file to the browser (client only). */
export function downloadText(
  filename: string,
  text: string,
  type = 'text/csv;charset=utf-8',
): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export { groupDigits };
